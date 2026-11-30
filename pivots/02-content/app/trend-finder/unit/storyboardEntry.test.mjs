import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boardPlans, storyboardTarget } from '../src/lib/canvasPick.ts'

const plan = (id) => ({ id })

test('no plans opens the chooser', () => {
  assert.equal(storyboardTarget([]), 'pick')
})

test('one plan opens straight away', () => {
  assert.deepEqual(storyboardTarget([plan('a')]), { open: 'a' })
})

test('an unapproved plan still opens (read-only)', () => {
  assert.deepEqual(storyboardTarget([{ id: 'a', status: 'draft' }]), { open: 'a' })
})

test('several plans open the chooser', () => {
  assert.equal(storyboardTarget([plan('a'), plan('b')]), 'pick')
})

const idea = (id, clientId, dueDate) => ({ id, clientId, dueDate })

test('the sidebar target is built from this client\'s plans only', () => {
  const ideas = [idea('a', 'c1', '2026-12-02'), idea('b', 'c2', '2026-12-01')]
  assert.deepEqual(storyboardTarget(boardPlans(ideas, 'c1')), { open: 'a' })
  assert.equal(storyboardTarget(boardPlans(ideas, 'c3')), 'pick')
  ideas.push(idea('c', 'c1', '2026-12-03'))
  assert.equal(storyboardTarget(boardPlans(ideas, 'c1')), 'pick')
})
