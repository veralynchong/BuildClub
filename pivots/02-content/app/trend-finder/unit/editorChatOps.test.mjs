import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyOps, needsOf, projectSummary } from '../src/lib/editor/chatOps.ts'
import { nextClipId } from '../src/lib/editor/aiEdit.ts'
import { MIN_CLIP, totalLength, clipLength } from '../src/lib/editor/timeline.ts'
import { emptyHistory, record, undo } from '../src/lib/editor/history.ts'

const take = (id, shotId) => ({ kind: 'take', id, ...(shotId ? { shotId } : {}) })
const clip = (id, inn, out, shotId) => ({ id, source: take(id, shotId), in: inn, out, volume: 1, muted: false })
const project = (clips, extra = {}) => ({
  fps: 30, width: 1080, height: 1920, clips, texts: [], captions: { enabled: true }, music: null, voiceover: [], primaries: {},
  showLogo: false, logoSize: 'medium', logoCorner: 'top-right', ...extra,
})
const base = () => project([clip('c1', 0, 10, 's1'), clip('c2', 0, 6, 's2'), clip('c3', 1, 3, 's3')]) // 10 + 6 + 2 = 18 s
const ctx = (extra = {}) => ({ newId: nextClipId, ...extra })
const ids = (p) => p.clips.map((c) => c.id)

test('applyOps first_cut: the first cut replaces the clips and brings its captions', () => {
  const cut = { clips: [clip('x1', 0, 5), clip('x2', 2, 4)], primaries: { s1: take('x1') }, captions: { status: 'ok', entries: [{ id: 'k1', start: 0, end: 2, text: 'hi' }] } }
  const r = applyOps(base(), [{ op: 'first_cut' }], ctx({ firstCut: cut }))
  assert.deepEqual(ids(r.project), ['x1', 'x2'])
  assert.equal(r.project.captions.source, 'speech')
  assert.equal(r.done.length, 1)
  assert.deepEqual(r.skipped, [])
})

test('applyOps first_cut with no takes: unchanged, skipped says to upload takes first', () => {
  const p = base()
  for (const c of [ctx(), ctx({ firstCut: { clips: [], primaries: {}, captions: { status: 'none', entries: [] } } })]) {
    const r = applyOps(p, [{ op: 'first_cut' }], c)
    assert.equal(r.project, p)
    assert.deepEqual(r.done, [])
    assert.match(r.skipped.join(' '), /Upload takes first/)
  }
})

test('applyOps remove_pauses: a clip with keep ranges becomes one clip per range; clips without an entry stay', () => {
  const r = applyOps(base(), [{ op: 'remove_pauses' }], ctx({ keeps: { c1: [[0, 3], [5, 9]] } }))
  assert.deepEqual(ids(r.project), ['c1', 'c4', 'c2', 'c3'])
  assert.deepEqual(r.project.clips.slice(0, 2).map((c) => [c.in, c.out]), [[0, 3], [5, 9]])
  assert.equal(r.done.length, 1)
})

test('applyOps remove_pauses: no keeps -> unchanged; no takes at all says upload first', () => {
  const p = base()
  const none = applyOps(p, [{ op: 'remove_pauses' }], ctx({ keeps: {} }))
  assert.equal(none.project, p)
  assert.match(none.skipped.join(' '), /pause/i)
  const gen = project([{ ...clip('g1', 0, 3), source: { kind: 'generated', id: 'g1' } }])
  assert.match(applyOps(gen, [{ op: 'remove_pauses' }], ctx({ keeps: {} })).skipped.join(' '), /Upload takes first/)
})

test('applyOps add_captions: speech captions are added when found, skipped otherwise', () => {
  const entries = [{ id: 'k1', start: 0, end: 2, text: 'hi' }]
  const ok = applyOps(base(), [{ op: 'add_captions' }], ctx({ captions: { status: 'ok', entries } }))
  assert.equal(ok.project.captions.source, 'speech')
  assert.deepEqual(ok.project.captions.speech, entries)
  assert.equal(ok.done.length, 1)
  const p = base()
  for (const captions of [undefined, { status: 'ok', entries: [] }, { status: 'unavailable', entries }]) {
    const r = applyOps(p, [{ op: 'add_captions' }], ctx({ captions }))
    assert.equal(r.project, p)
    assert.match(r.skipped.join(' '), /No speech to caption/)
  }
})

test('applyOps remove_clip: 1-based; out of range is skipped', () => {
  const r = applyOps(base(), [{ op: 'remove_clip', index: 2 }], ctx())
  assert.deepEqual(ids(r.project), ['c1', 'c3'])
  assert.equal(r.done.length, 1)
  const p = base()
  for (const index of [0, 4]) {
    const bad = applyOps(p, [{ op: 'remove_clip', index }], ctx())
    assert.equal(bad.project, p)
    assert.equal(bad.skipped.length, 1)
  }
})

test('applyOps move_clip: 1-based; out of range is skipped', () => {
  const r = applyOps(base(), [{ op: 'move_clip', from: 3, to: 1 }], ctx())
  assert.deepEqual(ids(r.project), ['c3', 'c1', 'c2'])
  assert.equal(r.done.length, 1)
  const p = base()
  const bad = applyOps(p, [{ op: 'move_clip', from: 1, to: 9 }], ctx())
  assert.equal(bad.project, p)
  assert.equal(bad.skipped.length, 1)
})

test('applyOps fit_length 15: total within 15 s, every clip >= MIN_CLIP, the shortest clip untouched', () => {
  const p = base()
  const r = applyOps(p, [{ op: 'fit_length', seconds: 15 }], ctx())
  assert.ok(totalLength(r.project) <= 15 + 1e-6, `total ${totalLength(r.project)}`) // float sum of frame lengths
  assert.ok(totalLength(r.project) > 14.9, 'does not cut more than needed')
  for (const c of r.project.clips) assert.ok(clipLength(c) >= MIN_CLIP - 1e-9)
  assert.deepEqual(r.project.clips[2], p.clips[2])
  assert.equal(r.done.length, 1)
})

test('applyOps fit_length: already under is unchanged and reported; too short for the clips is skipped', () => {
  const p = base()
  const under = applyOps(p, [{ op: 'fit_length', seconds: 30 }], ctx())
  assert.equal(under.project, p)
  assert.match(under.done.join(' '), /30/)
  const short = applyOps(p, [{ op: 'fit_length', seconds: 0.5 }], ctx())
  assert.equal(short.project, p)
  assert.match(short.skipped.join(' '), /Too short for 3 clips/)
})

test('applyOps: ops apply in order, each on the previous result (first_cut then fit_length)', () => {
  const cut = { clips: [clip('x1', 0, 12), clip('x2', 0, 8)], primaries: {}, captions: { status: 'none', entries: [] } }
  const r = applyOps(base(), [{ op: 'first_cut' }, { op: 'fit_length', seconds: 10 }], ctx({ firstCut: cut }))
  assert.deepEqual(ids(r.project), ['x1', 'x2'])
  assert.ok(totalLength(r.project) <= 10 + 1e-6)
  assert.equal(r.done.length, 2)
})

test('applyOps after a revert starts from the reverted state', () => {
  const p0 = base()
  const r1 = applyOps(p0, [{ op: 'remove_clip', index: 1 }], ctx())
  const h = record(emptyHistory(), p0, 'Chat edit', 1000)
  const back = undo(h, r1.project)
  assert.equal(back.project, p0)
  const r2 = applyOps(back.project, [{ op: 'remove_clip', index: 3 }], ctx())
  assert.deepEqual(ids(r2.project), ['c1', 'c2'])
})

test('projectSummary: 1-based clips with shot id and seconds, plus the total', () => {
  const p = project([clip('c1', 0, 4.5, 's1'), clip('c2', 1, 3)])
  assert.deepEqual(projectSummary(p), { clips: [{ index: 1, shotId: 's1', seconds: 4.5 }, { index: 2, shotId: null, seconds: 2 }], totalSeconds: 6.5 })
})

test('needsOf: which backend data the ops need', () => {
  assert.deepEqual(needsOf([]), { firstCut: false, keeps: false, captions: false })
  assert.deepEqual(needsOf([{ op: 'first_cut' }, { op: 'add_captions' }]), { firstCut: true, keeps: false, captions: true })
  assert.deepEqual(needsOf([{ op: 'remove_pauses' }, { op: 'fit_length', seconds: 5 }]), { firstCut: false, keeps: true, captions: false })
})

test('applyOps with no ops returns the same project object', () => {
  const p = base()
  const r = applyOps(p, [], ctx())
  assert.equal(r.project, p)
  assert.deepEqual([r.done, r.skipped], [[], []])
})

test('applyOps fit_length: a shortened clip ends on a frame; nothing shortened returns the same project', () => {
  const p = project([clip('c1', 0.5, 10.5), clip('c2', 0, 6)])
  const r = applyOps(p, [{ op: 'fit_length', seconds: 8 }], ctx())
  for (const c of r.project.clips) assert.ok(Math.abs(c.out * 30 - Math.round(c.out * 30)) < 1e-6, `${c.id} ends on a frame`)
  assert.ok(totalLength(r.project) <= 8 + 1 / 30)
  const same = project([clip('c1', 0, 3)])
  assert.equal(applyOps(same, [{ op: 'fit_length', seconds: 5 }], ctx()).project, same)
})

test('applyOps remove_pauses: keeps equal to the whole clip are unchanged', () => {
  const p = base()
  const r = applyOps(p, [{ op: 'remove_pauses' }], ctx({ keeps: { c1: [[0, 10]] } }))
  assert.equal(r.project, p)
  assert.equal(r.done.length, 0)
  assert.equal(r.skipped.length, 1)
})
