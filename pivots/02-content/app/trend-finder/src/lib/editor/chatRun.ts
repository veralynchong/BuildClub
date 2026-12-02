// Runs one chat message: ask the backend which edits it means, then do them one at a time on the running project (what an
// op needs from the backend is fetched against the project as the earlier ops left it, so "first cut, then captions" captions
// the new clips). Nothing touches the timeline until every op worked; the caller's `apply` makes it one named undo step.
import { t } from '../i18n.ts'
import type { Clip, EditProject, SpeechCaption } from './types.ts'
import { NotReady, type AnswerSource, type ClipSuggestions, type FirstCut, type Speech } from './aiApi.ts'
import { applyOps, leftOut, projectSummary, stepLabel, type ChatOp, type OpsCtx } from './chatOps.ts'
import { PAD_DEFAULT, nextClipId, speechKey, withSpeechCaptions } from './aiEdit.ts'

export interface ChatAnswer {
  source: AnswerSource
  reply: string
  ops: ChatOp[]
}

// The backend calls, injected so the node tests can fake them.
export interface ChatFetchers {
  chat: (message: string, project: ReturnType<typeof projectSummary>) => Promise<ChatAnswer>
  firstCut: (paddingFrames: number) => Promise<FirstCut>
  suggestions: (takeId: string, from: number, to: number, paddingFrames: number) => Promise<ClipSuggestions>
  keeps: (from: number, to: number, removals: [number, number][], paddingFrames: number) => Promise<number[][]>
  captions: (clips: Clip[]) => Promise<{ status: Speech; entries: SpeechCaption[] }>
}

export interface ChatResult {
  status: 'applied' | 'unchanged' | 'stale' | 'error'
  source?: AnswerSource
  reply: string // the AI's sentence, or the error text
  done: string[]
  skipped: string[]
  label?: string // the undo step's name, when the timeline changed
  project?: EditProject // and the timeline it made
  steps?: string[] // when applied: one "✓" line per op that changed the timeline, in the order they ran
  notes?: string[] // when applied: what the steps don't say (shots the first cut left out, an op that had nothing to do)
  ran?: ChatOp['op'][] // when applied: the ops that changed the timeline
}

export interface ChatRunner {
  busy: () => boolean
  // Null when a message is already being worked on (a second send is ignored).
  send: (message: string) => Promise<ChatResult | null>
}

export const aiLabel = (reply: string, done: string[]): string => `AI: ${(reply || done[0] || '').slice(0, 40)}`

const text = (e: unknown): string => (e instanceof Error ? e.message : String(e))

// What one op needs, fetched for `project` as it is now.
async function fetchCtx(op: ChatOp, project: EditProject, f: ChatFetchers): Promise<OpsCtx> {
  const ctx: OpsCtx = { newId: nextClipId }
  if (op.op === 'first_cut') {
    try {
      const cut = await f.firstCut(PAD_DEFAULT)
      if (cut.clips.length > 0) ctx.firstCut = cut // none: applyOps says to upload takes first
    } catch (e) {
      if (!(e instanceof NotReady)) throw e // takes still being analysed count as no takes; any other error is shown
    }
  } else if (op.op === 'remove_pauses') {
    const keeps: Record<string, number[][]> = {}
    for (const c of project.clips) {
      if (c.source.kind !== 'take') continue
      try {
        const s = await f.suggestions(c.source.id, c.in, c.out, PAD_DEFAULT)
        const removals = s.cleanup.filter((i) => i.type === 'silence' || i.type === 'filler').map((i): [number, number] => [i.start, i.end])
        if (removals.length === 0) continue
        // The same cut the transcript and the markers make: a short gap can be closed up by the usual air around a cut,
        // so it is tried again with one frame; a clip that still comes back whole is left alone.
        const whole = (k: number[][]) => k.length === 1 && Math.abs(k[0][0] - c.in) < 1e-3 && Math.abs(k[0][1] - c.out) < 1e-3
        let k = await f.keeps(c.in, c.out, removals, PAD_DEFAULT)
        if (whole(k)) k = await f.keeps(c.in, c.out, removals, 1)
        if (!whole(k)) keeps[c.id] = k
      } catch (e) {
        if (!(e instanceof NotReady)) throw e // a take still being analysed is left alone
      }
    }
    ctx.keeps = keeps
  } else if (op.op === 'add_captions') {
    try {
      ctx.captions = await f.captions(project.clips)
    } catch (e) {
      if (!(e instanceof NotReady)) throw e
    }
  }
  return ctx
}

// Clip numbers in a message mean the timeline the backend saw (`before`), not the one the earlier ops have left: they are turned
// into clip ids first and found again in the running project; a clip that is gone (say, after a first cut) is skipped.
function resolve(op: ChatOp, before: EditProject, running: EditProject): { op: ChatOp } | { skip: string } {
  const now = (n: number): number => {
    const id = before.clips[n - 1]?.id
    return id === undefined ? -1 : running.clips.findIndex((c) => c.id === id)
  }
  if (op.op === 'remove_clip') {
    const i = now(op.index)
    return i < 0 ? { skip: t('editor.chat.skip.noClip', { n: op.index }) } : { op: { op: 'remove_clip', index: i + 1 } }
  }
  if (op.op === 'move_clip') {
    const from = now(op.from)
    const to = now(op.to)
    return from < 0 || to < 0 ? { skip: t('editor.chat.skip.cannotMove', { from: op.from, to: op.to }) } : { op: { op: 'move_clip', from: from + 1, to: to + 1 } }
  }
  return { op }
}

export type Suggestion = 'firstCut' | 'pauses' | 'captions' | 'short'
export const SUGGEST_SECONDS = 15
const SUGGEST_OP: Record<Suggestion, ChatOp> = {
  firstCut: { op: 'first_cut' },
  pauses: { op: 'remove_pauses' },
  captions: { op: 'add_captions' },
  short: { op: 'fit_length', seconds: SUGGEST_SECONDS },
}

// The one sentence worth offering now: the first op (in this order) that would actually change the timeline. It is decided by
// running the op itself on `project` (fetch and apply, nothing kept), so the chip and the op never disagree. `skip` holds what
// just ran. Null when there is nothing useful left.
export async function suggestNext(project: EditProject, f: ChatFetchers, skip: readonly Suggestion[] = []): Promise<Suggestion | null> {
  if (project.clips.length === 0) return skip.includes('firstCut') ? null : 'firstCut'
  const order: Suggestion[] = ['pauses', 'captions', 'short']
  for (const k of order) {
    if (skip.includes(k)) continue
    // Captions already made for exactly these clips would only be made again.
    if (k === 'captions' && project.captions.source === 'speech' && project.captions.speechKey === speechKey(project)) continue
    const op = SUGGEST_OP[k]
    const out = applyOps(project, [op], await fetchCtx(op, project, f))
    if (out.project !== project) return k
  }
  return null
}

export const suggestionOf = (op: ChatOp['op']): Suggestion | null =>
  op === 'first_cut' ? 'firstCut' : op === 'remove_pauses' ? 'pauses' : op === 'add_captions' ? 'captions' : op === 'fit_length' ? 'short' : null

export function createChatRunner(deps: {
  getProject: () => EditProject | null
  apply: (next: EditProject, label: string) => boolean // false: the editor refused the change (it is saving or exporting)
  fetchers: ChatFetchers
}): ChatRunner {
  let busy = false // a flag, not React state: two clicks in the same tick must still be one request
  const send = async (message: string): Promise<ChatResult | null> => {
    if (busy) return null
    busy = true
    try {
      const before = deps.getProject()
      if (!before) return { status: 'error', reply: t('editor.loading'), done: [], skipped: [] }
      const answer = await deps.fetchers.chat(message, projectSummary(before))
      let running = before
      const done: string[] = []
      const skipped: string[] = []
      const steps: string[] = []
      const notes: string[] = []
      const ran: ChatOp['op'][] = []
      for (const asked of answer.ops) {
        const r = resolve(asked, before, running)
        if ('skip' in r) {
          skipped.push(r.skip)
          continue
        }
        const ctx = await fetchCtx(r.op, running, deps.fetchers)
        const out = applyOps(running, [r.op], ctx)
        if (out.project !== running) {
          steps.push(stepLabel(asked))
          ran.push(r.op.op)
          if (r.op.op === 'first_cut' && ctx.firstCut) notes.push(leftOut(ctx.firstCut))
        } else notes.push(...out.done)
        running = out.project
        done.push(...out.done)
        skipped.push(...out.skipped)
      }
      // Speech captions made for the old clips would now be off: make them again for the new ones, in the same step.
      if (running !== before && running.captions.source === 'speech' && running.captions.speechKey !== speechKey(running)) {
        try {
          const c = await deps.fetchers.captions(running.clips)
          if (c.status === 'ok' && c.entries.length > 0) {
            running = withSpeechCaptions(running, c.entries)
            steps.push(t('editor.chat.step.recaption'))
          } else skipped.push(t('editor.chat.skip.captionsStale'))
        } catch {
          skipped.push(t('editor.chat.skip.captionsStale'))
        }
      }
      if (deps.getProject() !== before) return { status: 'stale', source: answer.source, reply: t('editor.chat.stale'), done: [], skipped: [] }
      // Nothing changed and every op said why: show only that outcome, not the AI's "doing it now" sentence before it.
      if (running === before) return { status: 'unchanged', source: answer.source, reply: done.length + skipped.length > 0 ? '' : answer.reply, done, skipped }
      const label = aiLabel(answer.reply, done)
      if (!deps.apply(running, label)) return { status: 'error', reply: t('editor.chat.err.notApplied'), done: [], skipped: [] }
      return { status: 'applied', source: answer.source, reply: answer.reply, done, skipped, label, project: running, steps, notes: notes.filter(Boolean), ran }
    } catch (e) {
      return { status: 'error', reply: text(e), done: [], skipped: [] }
    } finally {
      busy = false
    }
  }
  return { busy: () => busy, send }
}
