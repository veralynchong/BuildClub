import type { Shot } from '../types.ts'

// Prompt to edit one storyboard shot (1 Dec 2026): the person types what they want ("closer on the hands")
// and gets back the shot's new action, line and camera. Nothing is saved by the request; the storyboard
// merges the fields into the plan's shots and saves them like any other shot edit.

export type ShotEditFields = Pick<Shot, 'shot' | 'line' | 'framing' | 'angle' | 'movement'>

// The free edit used by the guided demo, the same rules as demo_edit in backend/storyboard.py: camera words
// change the camera and lead the action ("Close-up: ..."), faster/shorter keeps the first sentence, text
// requests add on-screen text, and anything else is added to what we film. Same request, same result.
const CAMERA: [RegExp, Partial<ShotEditFields>, string][] = [
  [/\b(close|closer|zoom|detail)/, { framing: 'close_up' }, 'Close-up'],
  [/\b(wide|wider|whole|full)/, { framing: 'wide' }, 'Wide shot'],
  [/\b(above|overhead|top)/, { framing: 'overhead', angle: 'top_down' }, 'From above'],
  [/\b(low angle|from below)/, { angle: 'low' }, 'From below'],
  [/\b(handheld|shaky)/, { movement: 'handheld' }, 'Handheld'],
  [/\b(push|move in)/, { movement: 'push_in' }, 'Slow push in'],
  [/\b(still|steady|tripod)/, { movement: 'static' }, 'Steady on a tripod'],
]
const PREFIX = /^(?:(?:Close-up|Wide shot|From above|From below|Handheld|Slow push in|Steady on a tripod)(?:, |: ))+/i

export function demoShotEdit(shot: Shot, prompt: string): ShotEditFields {
  const p = prompt.trim().toLowerCase()
  const out: ShotEditFields = { shot: shot.shot, line: shot.line, framing: shot.framing, angle: shot.angle, movement: shot.movement }
  const kept = (shot.shot ?? '').trim().match(PREFIX)?.[0] ?? '' // an earlier camera label stays unless replaced
  let action = (shot.shot ?? '').trim().replace(PREFIX, '').replace(/\.$/, '')
  const labels: string[] = []
  for (const [pattern, patch, label] of CAMERA) {
    if (pattern.test(p)) { Object.assign(out, patch); labels.push(label) }
  }
  const short = /\b(fast|faster|short|shorter|quick)/.test(p)
  const text = /\b(text|caption|title)/.test(p)
  if (short) action = action.split('. ')[0]
  if (text) action = `${action}. On-screen text: "${action.split('. ')[0]}"`
  if (!labels.length && !short && !text) {
    const asked = prompt.trim().replace(/\.$/, '')
    action = `${action}. ${asked.charAt(0).toUpperCase()}${asked.slice(1)}`
  }
  out.shot = `${labels.length ? `${labels.join(', ')}: ` : kept}${action}.`
  return out
}

// `current` is the shot as the storyboard shows it (it may hold edits not saved yet), so the change builds on that.
// `frame`: the answer also changed the shot's frame (the demo's rehearsed edit), so the storyboard reloads it.
export async function askShotEdit(ideaId: string, index: number, prompt: string, current: Shot): Promise<ShotEditFields & { frame?: boolean }> {
  const r = await fetch(`/api/ideas/${encodeURIComponent(ideaId)}/shots/${index}/edit`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, current: { time: current.time, shot: current.shot, line: current.line ?? null, framing: current.framing ?? null, angle: current.angle ?? null, movement: current.movement ?? null } }),
  })
  const data = await r.json().catch(() => null)
  if (!r.ok || !data?.fields?.shot) throw new Error(data?.error || 'Could not change the shot. Try again.')
  const f = data.fields
  return { shot: f.shot, line: f.line ?? undefined, framing: f.framing ?? undefined, angle: f.angle ?? undefined, movement: f.movement ?? undefined, frame: data.frame === true }
}
