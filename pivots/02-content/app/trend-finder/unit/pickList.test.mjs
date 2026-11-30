import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dueText, uniqueById } from '../src/lib/pickList.ts'

test('a missing or invalid due date gives no text', () => {
  assert.equal(dueText(undefined, 'en'), '')
  assert.equal(dueText('', 'en'), '')
  assert.equal(dueText('not-a-date', 'en'), '')
  assert.equal(dueText('2026-13-45', 'en'), '')
})

test('a valid due date reads "Nov 13"', () => {
  assert.equal(dueText('2026-11-13', 'en'), 'Nov 13')
})

test('the same plan id is listed once, in first-seen order', () => {
  const plans = [{ id: 'a', n: 1 }, { id: 'b', n: 2 }, { id: 'a', n: 3 }]
  assert.deepEqual(uniqueById(plans), [{ id: 'a', n: 1 }, { id: 'b', n: 2 }])
})
