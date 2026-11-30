import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createChatRunner, aiLabel } from '../src/lib/editor/chatRun.ts'
import { NotReady } from '../src/lib/editor/aiApi.ts'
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
    apply: (next, label) => { ed.hist = record(ed.hist, ed.project, label, Date.now()); ed.project = next; ed.applied.push(label) },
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
