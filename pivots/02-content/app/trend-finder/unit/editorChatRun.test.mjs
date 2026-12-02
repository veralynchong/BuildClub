import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createChatRunner, aiLabel, suggestNext } from '../src/lib/editor/chatRun.ts'
import { NotReady } from '../src/lib/editor/aiApi.ts'
import { speechKey } from '../src/lib/editor/aiEdit.ts'
import { emptyHistory, lastAi, record, undo } from '../src/lib/editor/history.ts'

const take = (id, shotId) => ({ kind: 'take', id, ...(shotId ? { shotId } : {}) })
const clip = (id, inn, out, shotId) => ({ id, source: take('t' + id, shotId), in: inn, out, volume: 1, muted: false })
const project = (clips) => ({
  fps: 30, width: 1080, height: 1920, clips, texts: [], captions: { enabled: true }, music: null, voiceover: [], primaries: {},
  showLogo: false, logoSize: 'medium', logoCorner: 'top-right',
})
const cutOf = (clips) => ({ clips, primaries: {}, log: [], seconds: 0, shotsUsed: clips.length, captions: { status: 'none', entries: [] } })

// A fake editor: the current project, `apply` the way EditorPanel's applyAi records it, and a history for revert.
function editor(initial, fetchers) {
  const ed = { project: initial, hist: emptyHistory(), applied: [], calls: [] }
  const log = (name, fn) => async (...a) => { ed.calls.push({ name, project: ed.project }); return fn(...a) }
  const f = {
    chat: log('chat', async () => ({ source: 'rules', reply: 'ok', ops: [] })),
    firstCut: log('firstCut', async () => cutOf([])),
    suggestions: log('suggestions', async () => ({ cleanup: [] })),
    keeps: log('keeps', async () => []),
    captions: log('captions', async () => ({ status: 'none', entries: [] })),
    ...fetchers,
  }
  for (const k of Object.keys(f)) if (fetchers[k]) f[k] = log(k, fetchers[k])
  ed.runner = createChatRunner({
    getProject: () => ed.project,
    apply: (next, label) => { if (ed.refuse) return false; ed.hist = record(ed.hist, ed.project, label, Date.now()); ed.project = next; ed.applied.push(label); return true },
    fetchers: f,
  })
  ed.revert = () => { const r = undo(ed.hist, ed.project); ed.hist = r.history; ed.project = r.project }
  return ed
}

test('ops run one at a time, each fetching against the project the earlier ops left', async () => {
  const cut = cutOf([clip('x1', 0, 5), clip('x2', 0, 4)])
  const ed = editor(project([]), {
    chat: async () => ({ source: 'ai', reply: 'Cut then captions', ops: [{ op: 'first_cut' }, { op: 'add_captions' }] }),
    firstCut: async () => cut,
    captions: async (clips) => ({ status: 'ok', entries: [{ id: 'k1', start: 0, end: 2, text: clips.map((c) => c.id).join(',') }] }),
  })
  const r = await ed.runner.send('go')
  assert.equal(r.status, 'applied')
  const names = ed.calls.map((c) => c.name)
  assert.deepEqual(names, ['chat', 'firstCut', 'captions'])
  assert.deepEqual(ed.project.clips.map((c) => c.id), ['x1', 'x2'])
  assert.equal(ed.project.captions.speech[0].text, 'x1,x2') // captions were asked for the new clips
  assert.equal(ed.applied.length, 1) // one undo step
  assert.equal(ed.applied[0], aiLabel('Cut then captions', r.done))
})

test('first_cut with no takes leaves the project unchanged and says to upload takes', async () => {
  const p = project([])
  const ed = editor(p, { chat: async () => ({ source: 'rules', reply: 'Making it', ops: [{ op: 'first_cut' }] }) })
  const r = await ed.runner.send('make the first cut')
  assert.equal(r.status, 'unchanged')
  assert.equal(ed.project, p)
  assert.deepEqual(ed.applied, [])
  assert.match(r.skipped.join(' '), /Upload takes first/)
  const ed2 = editor(p, { chat: async () => ({ source: 'rules', reply: 'x', ops: [{ op: 'first_cut' }] }), firstCut: async () => { throw new NotReady('running', '') } })
  assert.equal((await ed2.runner.send('first cut')).status, 'unchanged')
})

test('remove_pauses fetches keeps per take clip, and leaves a clip that is not analysed yet alone', async () => {
  const p = project([clip('c1', 0, 10), clip('c2', 0, 8)])
  const ed = editor(p, {
    chat: async () => ({ source: 'rules', reply: 'Pauses', ops: [{ op: 'remove_pauses' }] }),
    suggestions: async (takeId) => {
      if (takeId === 'tc2') throw new NotReady('running', '')
      return { cleanup: [{ id: 'a', type: 'silence', start: 4, end: 6 }, { id: 'b', type: 'retake', start: 1, end: 2 }] }
    },
    keeps: async (from, to, removals) => {
      assert.deepEqual(removals, [[4, 6]]) // the retake is not removed
      return [[0, 4], [6, 10]]
    },
  })
  const r = await ed.runner.send('remove the pauses')
  assert.equal(r.status, 'applied')
  assert.equal(ed.project.clips.length, 3)
  assert.equal(ed.project.clips.at(-1).id, 'c2')
})

test('an error leaves the timeline unchanged and comes back as text', async () => {
  const p = project([clip('c1', 0, 5)])
  const ed = editor(p, { chat: async () => { throw new Error('Out of budget') } })
  const r = await ed.runner.send('hello')
  assert.equal(r.status, 'error')
  assert.equal(r.reply, 'Out of budget')
  assert.equal(ed.project, p)
  assert.equal(ed.runner.busy(), false) // a failed send does not leave it stuck
  const ed2 = editor(p, {
    chat: async () => ({ source: 'rules', reply: 'x', ops: [{ op: 'remove_clip', index: 1 }, { op: 'add_captions' }] }),
    captions: async () => { throw new Error('boom') },
  })
  assert.equal((await ed2.runner.send('x')).status, 'error')
  assert.equal(ed2.project.clips.length, 1) // the earlier remove_clip was not applied either
  assert.equal(ed2.applied.length, 0)
})

test('a second send while one is running is ignored', async () => {
  let release
  const gate = new Promise((r) => { release = r })
  let chats = 0
  const ed = editor(project([clip('c1', 0, 5), clip('c2', 0, 5)]), {
    chat: async () => { chats++; await gate; return { source: 'rules', reply: 'Removing', ops: [{ op: 'remove_clip', index: 1 }] } },
  })
  const a = ed.runner.send('remove clip 1')
  assert.equal(ed.runner.busy(), true)
  assert.equal(await ed.runner.send('remove clip 1'), null)
  release()
  assert.equal((await a).status, 'applied')
  assert.equal(chats, 1)
  assert.equal(ed.applied.length, 1)
  assert.equal(ed.runner.busy(), false)
})

test('when the timeline changed while it was working, nothing is applied', async () => {
  let ed
  ed = editor(project([clip('c1', 0, 5), clip('c2', 0, 5)]), {
    chat: async () => {
      ed.project = { ...ed.project, clips: [ed.project.clips[0]] } // the person edited meanwhile
      return { source: 'rules', reply: 'Removing', ops: [{ op: 'remove_clip', index: 1 }] }
    },
  })
  const r = await ed.runner.send('remove clip 1')
  assert.equal(r.status, 'stale')
  assert.match(r.reply, /send it again/)
  assert.equal(ed.project.clips.length, 1) // only the person's own edit is there
  assert.deepEqual(ed.applied, [])
})

test('revert, then a new command starts from the reverted state', async () => {
  const start = project([clip('c1', 0, 5), clip('c2', 0, 5), clip('c3', 0, 5)])
  const sizes = []
  let n = 0
  const ed = editor(start, {
    chat: async (_m, summary) => {
      sizes.push(summary.clips.length)
      return { source: 'rules', reply: 'Removing', ops: [{ op: 'remove_clip', index: ++n === 1 ? 1 : 2 }] }
    },
  })
  const r1 = await ed.runner.send('remove clip 1')
  assert.equal(ed.project.clips.length, 2)
  assert.equal(lastAi(ed.hist).label, r1.label)
  ed.revert()
  assert.equal(ed.project, start)
  await ed.runner.send('remove clip 2')
  assert.deepEqual(sizes, [3, 3]) // the second request described the reverted project
  assert.deepEqual(ed.project.clips.map((c) => c.id), ['c1', 'c3'])
})

test('remove_pauses: keeps that are the whole clip change nothing (retried with one frame of air first)', async () => {
  const p = project([clip('c1', 0, 10)])
  const pads = []
  const ed = editor(p, {
    chat: async () => ({ source: 'rules', reply: 'Pauses', ops: [{ op: 'remove_pauses' }] }),
    suggestions: async () => ({ cleanup: [{ id: 'a', type: 'filler', start: 4, end: 4.1 }] }),
    keeps: async (from, to, _r, pad) => { pads.push(pad); return [[from, to]] },
  })
  const r = await ed.runner.send('remove the pauses')
  assert.equal(r.status, 'unchanged')
  assert.deepEqual(pads, [4, 1])
  assert.equal(ed.project, p)
  assert.deepEqual(ed.applied, [])
  // the retry with one frame is what cuts a short filler
  const ed2 = editor(p, {
    chat: async () => ({ source: 'rules', reply: 'Pauses', ops: [{ op: 'remove_pauses' }] }),
    suggestions: async () => ({ cleanup: [{ id: 'a', type: 'filler', start: 4, end: 4.1 }] }),
    keeps: async (from, to, _r, pad) => (pad === 4 ? [[from, to]] : [[from, 4], [4.1, to]]),
  })
  assert.equal((await ed2.runner.send('x')).status, 'applied')
  assert.equal(ed2.project.clips.length, 2)
})

test('clip numbers in one message mean the timeline the backend saw', async () => {
  const p = project([clip('c1', 0, 5), clip('c2', 0, 5), clip('c3', 0, 5)])
  const ed = editor(p, { chat: async () => ({ source: 'rules', reply: 'Removing', ops: [{ op: 'remove_clip', index: 1 }, { op: 'remove_clip', index: 2 }] }) })
  const r = await ed.runner.send('remove clip 1 and remove clip 2')
  assert.deepEqual(ed.project.clips.map((c) => c.id), ['c3'])
  assert.equal(r.done.length, 2)
  // a clip that a first cut replaced is gone: skipped with a message, not a different clip
  const ed2 = editor(p, {
    chat: async () => ({ source: 'rules', reply: 'x', ops: [{ op: 'first_cut' }, { op: 'remove_clip', index: 2 }] }),
    firstCut: async () => cutOf([clip('x1', 0, 4), clip('x2', 0, 4)]),
  })
  const r2 = await ed2.runner.send('first cut and remove clip 2')
  assert.deepEqual(ed2.project.clips.map((c) => c.id), ['x1', 'x2'])
  assert.match(r2.skipped.join(' '), /No clip 2/)
  // a move names where the destination clip is now
  const ed3 = editor(p, { chat: async () => ({ source: 'rules', reply: 'x', ops: [{ op: 'remove_clip', index: 1 }, { op: 'move_clip', from: 2, to: 3 }] }) })
  await ed3.runner.send('x')
  assert.deepEqual(ed3.project.clips.map((c) => c.id), ['c3', 'c2'])
})

test('first_cut: only "not analysed yet" and no clips mean no takes; other errors are shown', async () => {
  const p = project([clip('c1', 0, 5)])
  const ed = editor(p, { chat: async () => ({ source: 'rules', reply: 'x', ops: [{ op: 'first_cut' }] }), firstCut: async () => { throw new Error('The plan is not approved') } })
  const r = await ed.runner.send('first cut')
  assert.equal(r.status, 'error')
  assert.equal(r.reply, 'The plan is not approved')
  assert.equal(ed.project, p)
})

test('a change the editor refuses is reported as an error, not as done', async () => {
  const ed = editor(project([clip('c1', 0, 5), clip('c2', 0, 5)]), { chat: async () => ({ source: 'rules', reply: 'x', ops: [{ op: 'remove_clip', index: 1 }] }) })
  ed.refuse = true
  const r = await ed.runner.send('remove clip 1')
  assert.equal(r.status, 'error')
  assert.deepEqual(ed.applied, [])
})

test('speech captions are made again for the new clips in the same step', async () => {
  const withCaps = (p) => ({ ...p, captions: { enabled: true, source: 'speech', speech: [{ id: 'k0', start: 0, end: 1, text: 'old' }], speechKey: speechKey(p) } })
  const p = withCaps(project([clip('c1', 0, 5), clip('c2', 0, 5)]))
  const asked = []
  const ed = editor(p, {
    chat: async () => ({ source: 'rules', reply: 'x', ops: [{ op: 'remove_clip', index: 1 }] }),
    captions: async (clips) => { asked.push(clips.map((c) => c.id)); return { status: 'ok', entries: [{ id: 'k1', start: 0, end: 2, text: 'new' }] } },
  })
  const r = await ed.runner.send('remove clip 1')
  assert.equal(r.status, 'applied')
  assert.deepEqual(asked, [['c2']])
  assert.equal(ed.project.captions.speech[0].text, 'new')
  assert.equal(ed.project.captions.speechKey, speechKey(ed.project))
  assert.equal(ed.applied.length, 1)
  // when that fails the edit stays and a line says so
  const ed2 = editor(p, {
    chat: async () => ({ source: 'rules', reply: 'x', ops: [{ op: 'remove_clip', index: 1 }] }),
    captions: async () => { throw new Error('down') },
  })
  const r2 = await ed2.runner.send('remove clip 1')
  assert.equal(r2.status, 'applied')
  assert.equal(ed2.project.clips.length, 1)
  assert.match(r2.skipped.join(' '), /captions/i)
})

test('a no-op shows only the outcome line, not the "doing it now" sentence; a real change keeps the reply', async () => {
  const p = project([clip('c1', 0, 5)])
  const noPauses = await editor(p, { chat: async () => ({ source: 'ai', reply: 'Removing the pauses now.', ops: [{ op: 'remove_pauses' }] }) }).runner.send('x')
  assert.equal(noPauses.status, 'unchanged')
  assert.equal(noPauses.reply, '')
  assert.deepEqual(noPauses.skipped, ['No pauses found.'])
  const noSpeech = await editor(p, { chat: async () => ({ source: 'ai', reply: 'Adding captions now.', ops: [{ op: 'add_captions' }] }) }).runner.send('x')
  assert.equal(noSpeech.reply, '')
  assert.deepEqual(noSpeech.skipped, ['No speech to caption.'])
  const under = await editor(p, { chat: async () => ({ source: 'ai', reply: "I'll fit it to 15 seconds.", ops: [{ op: 'fit_length', seconds: 15 }] }) }).runner.send('x')
  assert.equal(under.reply, '')
  assert.deepEqual(under.done, ['Already under 15 s.'])
  // nothing to do and nothing said (an unsupported request): the AI's own sentence stays
  const none = await editor(p, { chat: async () => ({ source: 'ai', reply: "I can't do that yet.", ops: [] }) }).runner.send('x')
  assert.equal(none.reply, "I can't do that yet.")
  // a change keeps the reply
  const changed = await editor(p, { chat: async () => ({ source: 'ai', reply: 'Removing clip 1.', ops: [{ op: 'remove_clip', index: 1 }] }) }).runner.send('x')
  assert.equal(changed.status, 'applied')
  assert.equal(changed.reply, 'Removing clip 1.')
})

test('first_cut names the shots it left out and why, in one sentence', async () => {
  const log = [
    { kind: 'skip', text: '', shot: 1, at: 0, why: 'none' },
    { kind: 'skip', text: '', shot: 3, at: 4, why: 'short' },
    { kind: 'limit', text: '', shot: 5, at: 9 },
  ]
  const ed = editor(project([]), {
    chat: async () => ({ source: 'ai', reply: 'Making the first cut.', ops: [{ op: 'first_cut' }] }),
    firstCut: async () => ({ ...cutOf([clip('x1', 0, 4)]), log }),
  })
  const r = await ed.runner.send('make a first cut')
  assert.equal(r.status, 'applied')
  assert.equal(r.done.length, 1)
  assert.equal(r.done[0], 'Built a first cut from your takes. Left out Shot 1 (it has no footage left), Shot 3 (its take is too short), Shot 5 and the ones after it (the reel is full).')
  // nothing left out: the line is unchanged
  const ed2 = editor(project([]), {
    chat: async () => ({ source: 'ai', reply: 'x', ops: [{ op: 'first_cut' }] }),
    firstCut: async () => cutOf([clip('x1', 0, 4)]),
  })
  assert.deepEqual((await ed2.runner.send('x')).done, ['Built a first cut from your takes.'])
})

test('steps: one line per op that changed the timeline, with the clip numbers the person said', async () => {
  const ed = editor(project([clip('c1', 0, 5), clip('c2', 0, 5), clip('c3', 0, 5)]), {
    chat: async () => ({ source: 'rules', reply: 'ok', ops: [{ op: 'remove_clip', index: 9 }, { op: 'move_clip', from: 3, to: 1 }, { op: 'remove_clip', index: 2 }, { op: 'fit_length', seconds: 60 }] }),
  })
  const r = await ed.runner.send('x')
  assert.equal(r.status, 'applied')
  assert.deepEqual(r.steps, ['Moved clip 3', 'Removed clip 2']) // nothing for the missing clip 9 or the length it already had
  assert.deepEqual(r.notes, ['Already under 60 s.'])
  assert.match(r.skipped.join(' '), /No clip 9/)
})

test('steps: a first cut names what it did, and the shots it left out become a note', async () => {
  const cut = { ...cutOf([clip('x1', 0, 5)]), log: [{ kind: 'skip', why: 'short', shot: 2 }] }
  const ed = editor(project([]), { chat: async () => ({ source: 'rules', reply: 'Cutting', ops: [{ op: 'first_cut' }] }), firstCut: async () => cut })
  const r = await ed.runner.send('make the first cut')
  assert.deepEqual(r.steps, ['Picked the best take for each shot'])
  assert.equal(r.notes.length, 1)
  assert.match(r.notes[0], /Shot 2/)
  const none = await editor(project([]), { chat: async () => ({ source: 'rules', reply: 'x', ops: [{ op: 'first_cut' }] }) }).runner.send('first cut')
  assert.equal(none.steps, undefined) // nothing ran, nothing to list
})

// ---- the suggestion chip: only an op that would change the timeline now ----
const fakeF = (over = {}) => ({
  chat: async () => ({ source: 'rules', reply: 'ok', ops: [] }),
  firstCut: async () => cutOf([]),
  suggestions: async () => ({ cleanup: [] }),
  keeps: async () => [],
  captions: async () => ({ status: 'none', entries: [] }),
  ...over,
})

test('chip: no clips suggests the first cut', async () => {
  assert.equal(await suggestNext(project([]), fakeF()), 'firstCut')
  assert.equal(await suggestNext(project([]), fakeF(), ['firstCut']), null)
})

test('chip: a 4 s timeline with nothing to do offers nothing (no "under 15 seconds")', async () => {
  assert.equal(await suggestNext(project([clip('a', 0, 4)]), fakeF()), null)
})

test('chip: over 15 s offers "short"; at most 15 s does not', async () => {
  assert.equal(await suggestNext(project([clip('a', 0, 10), clip('b', 0, 10)]), fakeF()), 'short')
  assert.equal(await suggestNext(project([clip('a', 0, 10), clip('b', 0, 5)]), fakeF()), null)
})

test('chip: pauses are suggested only when remove_pauses would cut them', async () => {
  const p = project([clip('a', 0, 6)])
  const withPauses = fakeF({ suggestions: async () => ({ cleanup: [{ type: 'silence', start: 2, end: 3 }] }), keeps: async () => [[0, 2], [3, 6]] })
  assert.equal(await suggestNext(p, withPauses), 'pauses')
  // a pause is reported but the cut would leave the clip whole: the op says "No pauses found", so no chip
  const whole = fakeF({ suggestions: async () => ({ cleanup: [{ type: 'silence', start: 2, end: 2.1 }] }), keeps: async () => [[0, 6]] })
  assert.equal(await suggestNext(p, whole), null)
  assert.equal(await suggestNext(p, withPauses, ['pauses']), null)
})

test('chip: speech without captions suggests captions; made captions or no speech do not', async () => {
  const p = project([clip('a', 0, 6)])
  const speech = fakeF({ captions: async () => ({ status: 'ok', entries: [{ id: 'k', start: 0, end: 1, text: 'hi' }] }) })
  assert.equal(await suggestNext(p, speech), 'captions')
  assert.equal(await suggestNext(p, fakeF()), null) // "No speech to caption."
  const done = { ...p, captions: { enabled: true, source: 'speech', speech: [], speechKey: speechKey(p) } }
  assert.equal(await suggestNext(done, speech), null)
})

test('chip: a reply reports which ops ran, and the chip follows the timeline after it and after Revert', async () => {
  const ed = editor(project([clip('c1', 0, 10), clip('c2', 0, 10)]), { chat: async () => ({ source: 'rules', reply: 'Fitting', ops: [{ op: 'fit_length', seconds: 15 }] }) })
  assert.equal(await suggestNext(ed.project, fakeF()), 'short')
  const r = await ed.runner.send('under 15')
  assert.deepEqual(r.ran, ['fit_length'])
  assert.equal(await suggestNext(ed.project, fakeF()), null) // 15 s now
  ed.revert()
  assert.equal(await suggestNext(ed.project, fakeF()), 'short') // Revert brings it back
})
