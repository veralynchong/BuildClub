// Runs one chat message: ask the backend which edits it means, then do them one at a time on the running project (what an
// op needs from the backend is fetched against the project as the earlier ops left it, so "first cut, then captions" captions
// the new clips). Nothing touches the timeline until every op worked; the caller's `apply` makes it one named undo step.
import { t } from '../i18n.ts'
import type { Clip, EditProject, SpeechCaption } from './types.ts'
import { NotReady, type AnswerSource, type ClipSuggestions, type FirstCut, type Speech } from './aiApi.ts'
import { applyOps, projectSummary, type ChatOp, type OpsCtx } from './chatOps.ts'
import { PAD_DEFAULT, nextClipId } from './aiEdit.ts'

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
      if (cut.clips.length > 0) ctx.firstCut = cut // none, or not analysed yet: applyOps says to upload takes first
    } catch {
      /* same as no takes */
    }
  } else if (op.op === 'remove_pauses') {
    const keeps: Record<string, number[][]> = {}
    for (const c of project.clips) {
      if (c.source.kind !== 'take') continue
      try {
        const s = await f.suggestions(c.source.id, c.in, c.out, PAD_DEFAULT)
        const removals = s.cleanup.filter((i) => i.type === 'silence' || i.type === 'filler').map((i): [number, number] => [i.start, i.end])
        if (removals.length > 0) keeps[c.id] = await f.keeps(c.in, c.out, removals, PAD_DEFAULT)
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

export function createChatRunner(deps: {
  getProject: () => EditProject | null
  apply: (next: EditProject, label: string) => void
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
      for (const op of answer.ops) {
        const r = applyOps(running, [op], await fetchCtx(op, running, deps.fetchers))
        running = r.project
        done.push(...r.done)
        skipped.push(...r.skipped)
      }
      if (deps.getProject() !== before) return { status: 'stale', source: answer.source, reply: t('editor.chat.stale'), done: [], skipped: [] }
      if (running === before) return { status: 'unchanged', source: answer.source, reply: answer.reply, done, skipped }
      const label = aiLabel(answer.reply, done)
      deps.apply(running, label)
      return { status: 'applied', source: answer.source, reply: answer.reply, done, skipped, label }
    } catch (e) {
      return { status: 'error', reply: text(e), done: [], skipped: [] }
    } finally {
      busy = false
    }
  }
  return { busy: () => busy, send }
}
