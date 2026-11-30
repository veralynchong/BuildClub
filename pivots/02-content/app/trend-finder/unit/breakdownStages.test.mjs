import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stageOfStep, stageStates } from '../src/lib/breakdownStages.ts'

// The backend's real step texts (backend/analyze.py) and the guided demo's mock.
test('each backend step maps to its stage', () => {
  assert.equal(stageOfStep('Downloading the video'), 'download')
  assert.equal(stageOfStep('Finding the shots'), 'shots')
  assert.equal(stageOfStep('Reading the speech'), 'transcribe')
  assert.equal(stageOfStep('Explaining why it works'), 'breakdown')
  assert.equal(stageOfStep('Loading prepared reference analysis (no provider)'), 'download')
})

test('empty or unknown text counts as the first stage', () => {
  assert.equal(stageOfStep(''), 'download')
  assert.equal(stageOfStep('waiting'), 'download')
})

test('earlier stages are done, the current one works, later ones wait', () => {
  assert.deepEqual(
    stageStates('Reading the speech').map((s) => s.state),
    ['done', 'done', 'working', 'pending'],
  )
  assert.deepEqual(
    stageStates('Downloading the video').map((s) => s.state),
    ['working', 'pending', 'pending', 'pending'],
  )
})
