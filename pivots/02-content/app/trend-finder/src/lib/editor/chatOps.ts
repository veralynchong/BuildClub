// Applies the edit operations a chat message turned into (see backend POST .../edit/ai/chat) to the edit project. Pure:
// everything that needs the backend (first cut, keep ranges, speech captions) is fetched by the caller into `ctx`, and the
// timeline work itself is the existing timeline/aiEdit functions.
import { t } from '../i18n.ts'
import type { EditProject, SpeechCaption } from './types.ts'
import type { FirstCut, Speech } from './aiApi.ts'
import { applyFirstCut, replaceWithRanges, withSpeechCaptions } from './aiEdit.ts'
import { FPS, MIN_CLIP, clipLength, moveClip, removeClip, totalLength } from './timeline.ts'

export type ChatOp =
  | { op: 'first_cut' }
  | { op: 'remove_pauses' }
  | { op: 'add_captions' }
  | { op: 'remove_clip'; index: number } // 1-based
  | { op: 'move_clip'; from: number; to: number } // 1-based
  | { op: 'fit_length'; seconds: number }

export interface OpsCtx {
  firstCut?: Pick<FirstCut, 'clips' | 'primaries' | 'captions'> & Partial<Pick<FirstCut, 'log'>> // undefined = no takes yet
  keeps?: Record<string, number[][]> // clip id -> keep ranges
  captions?: { status: Speech; entries: SpeechCaption[] }
  newId: (used: Set<string>) => string
}

const MIN_F = Math.round(MIN_CLIP * FPS)
const frameCount = (sec: number): number => Math.floor(sec * FPS + 1e-6)
const sameClips = (a: EditProject, b: EditProject): boolean =>
  a.clips.length === b.clips.length && a.clips.every((c, i) => c.id === b.clips[i].id && c.in === b.clips[i].in && c.out === b.clips[i].out)
const round2 = (n: number): number => Math.round(n * 100) / 100

// Shorten the longest clips first: the biggest cap L (in frames) with sum(min(len, L)) <= budget; shorter clips stay.
function fitLength(p: EditProject, seconds: number): { project: EditProject; done?: string; skipped?: string } {
  if (totalLength(p) <= seconds) return { project: p, done: t('editor.chat.done.underLength', { sec: seconds }) }
  const budget = frameCount(seconds)
  const lens = p.clips.map((c) => frameCount(clipLength(c)))
  if (budget < p.clips.length * MIN_F) return { project: p, skipped: t('editor.chat.skip.tooShort', { n: p.clips.length }) }
  let cap = Math.max(...lens)
  while (cap > MIN_F && lens.reduce((s, l) => s + Math.min(l, cap), 0) > budget) cap--
  if (!lens.some((l) => l > cap)) return { project: p, done: t('editor.chat.done.fitLength', { sec: seconds }) }
  const clips = p.clips.map((c, i) => (lens[i] > cap ? { ...c, out: (Math.round(c.in * FPS) + cap) / FPS } : c))
  return { project: { ...p, clips }, done: t('editor.chat.done.fitLength', { sec: seconds }) }
}

// One sentence naming the shots the first cut left out and why ('' when it used them all).
export function leftOut(cut: NonNullable<OpsCtx['firstCut']>): string {
  const parts = (cut.log ?? [])
    .filter((e) => e.kind === 'skip' || e.kind === 'limit')
    .map((e) => t(`editor.chat.leftOut.${e.kind === 'limit' ? 'limit' : e.why === 'short' ? 'short' : e.why === 'empty' ? 'empty' : 'none'}`, { n: e.shot }))
  return parts.length ? t('editor.chat.leftOut', { list: parts.join(', ') }) : ''
}

export function applyOps(p: EditProject, ops: ChatOp[], ctx: OpsCtx): { project: EditProject; done: string[]; skipped: string[] } {
  let project = p
  const done: string[] = []
  const skipped: string[] = []
  const hasTakes = (q: EditProject): boolean => q.clips.some((c) => c.source.kind === 'take')
  for (const o of ops) {
    if (o.op === 'first_cut') {
      if (!ctx.firstCut || ctx.firstCut.clips.length === 0) skipped.push(t('editor.chat.skip.noTakes'))
      else {
        project = applyFirstCut(project, ctx.firstCut)
        done.push([t('editor.chat.done.firstCut'), leftOut(ctx.firstCut)].filter(Boolean).join(' '))
      }
    } else if (o.op === 'remove_pauses') {
      const keeps = ctx.keeps ?? {}
      const before = project
      for (const c of before.clips) {
        if (!keeps[c.id]) continue
        const cut = replaceWithRanges(project, c.id, keeps[c.id], ctx.newId)
        if (!sameClips(cut, project)) project = cut // keeps that are the whole clip change nothing
      }
      if (project !== before) done.push(t('editor.chat.done.removePauses'))
      else skipped.push(t(hasTakes(before) ? 'editor.chat.skip.noPauses' : 'editor.chat.skip.noTakes'))
    } else if (o.op === 'add_captions') {
      if (ctx.captions?.status === 'ok' && ctx.captions.entries.length > 0) {
        project = withSpeechCaptions(project, ctx.captions.entries)
        done.push(t('editor.chat.done.addCaptions'))
      } else skipped.push(t('editor.chat.skip.noSpeech'))
    } else if (o.op === 'remove_clip') {
      const c = project.clips[o.index - 1]
      if (!c) skipped.push(t('editor.chat.skip.noClip', { n: o.index }))
      else {
        project = removeClip(project, c.id)
        done.push(t('editor.chat.done.removeClip', { n: o.index }))
      }
    } else if (o.op === 'move_clip') {
      const moved = moveClip(project, o.from - 1, o.to - 1)
      if (moved === project) skipped.push(t('editor.chat.skip.cannotMove', { from: o.from, to: o.to }))
      else {
        project = moved
        done.push(t('editor.chat.done.moveClip', { from: o.from, to: o.to }))
      }
    } else if (o.op === 'fit_length') {
      const r = fitLength(project, o.seconds)
      project = r.project
      if (r.done) done.push(r.done)
      if (r.skipped) skipped.push(r.skipped)
    }
  }
  return { project, done, skipped }
}

// The chat's "✓" line for an op that changed the timeline. Clip numbers are the ones the person said.
export function stepLabel(o: ChatOp): string {
  if (o.op === 'first_cut') return t('editor.chat.step.firstCut')
  if (o.op === 'remove_pauses') return t('editor.chat.step.removePauses')
  if (o.op === 'add_captions') return t('editor.chat.step.addCaptions')
  if (o.op === 'remove_clip') return t('editor.chat.step.removeClip', { n: o.index })
  if (o.op === 'move_clip') return t('editor.chat.step.moveClip', { n: o.from })
  return t('editor.chat.step.fitLength', { sec: o.seconds })
}

// The request body's `project` for the backend chat endpoint.
export function projectSummary(p: EditProject): { clips: { index: number; shotId: string | null; seconds: number }[]; totalSeconds: number } {
  return {
    clips: p.clips.map((c, i) => ({ index: i + 1, shotId: c.source.shotId ?? null, seconds: round2(clipLength(c)) })),
    totalSeconds: round2(totalLength(p)),
  }
}

// Which backend data the caller has to fetch before applyOps.
export function needsOf(ops: ChatOp[]): { firstCut: boolean; keeps: boolean; captions: boolean } {
  return {
    firstCut: ops.some((o) => o.op === 'first_cut'),
    keeps: ops.some((o) => o.op === 'remove_pauses'),
    captions: ops.some((o) => o.op === 'add_captions'),
  }
}
