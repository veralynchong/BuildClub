// P2: the editor's AI chat (the left column, open from the start). Type a sentence, the timeline changes and the reply lists one
// "✓" step per op that ran; Revert undoes it; unsupported and no-takes asks leave it alone; the result exports. Zero cost: the backend has no key and all budgets 0, so the chat answers from its rules fallback.
// Run (repo root, after `npm run build` in the app):
//   REMOTION_PORT=8799 bash bin/isolated-backend.sh 8798 --user test@example.com:pw-for-e2e --state <scratch dir>
//   bash pivots/02-content/app/trend-finder/e2e/make-fixtures.sh <fixtures dir>
//   BASE=http://127.0.0.1:8798 node e2e/p2-chat-edit.cjs <fixtures dir> <screenshots dir>
const fs = require('fs')
const L = require('./lib.cjs')
const [fx, shots] = process.argv.slice(2)
if (!fx || !shots) throw new Error('usage: node e2e/p2-chat-edit.cjs <fixtures dir> <screenshots dir>')
fs.mkdirSync(shots, { recursive: true })

const total = (p) => p.clips.reduce((s, c) => s + (c.out - c.in), 0)
let ID = 'p2-' + Date.now().toString(36) // a fresh plan each run, so the isolated backend's kept state never has takes already

;(async () => {
  const { browser, ctx, page, errs } = await L.open()
  let n = 0
  const snap = async (name) => { const f = `${shots}/${String(++n).padStart(2, '0')}-${name}.png`; await page.screenshot({ path: f }); console.log('shot', f) }
  const chatReqs = []
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/edit/ai/chat')) chatReqs.push(r.postData()) })
  // The saved project, once the editor's autosave has caught up with `want`.
  const saved = async (want = () => true) => {
    let last
    for (let i = 0; i < 40; i++) {
      last = (await L.api(page, `/api/ideas/${ID}/edit`)).body
      const p = last && last.project
      if (p && want(p)) return p
      await L.sleep(500)
    }
    throw new Error('saved project never matched: ' + JSON.stringify(last).slice(0, 600))
  }
  const aiMsgs = () => page.locator('.cv-ed-chat-msg[data-who="ai"]')
  const ask = async (text, { dbl = false } = {}) => {
    const before = await aiMsgs().count()
    await page.getByPlaceholder('Tell the editor what to do…').fill(text)
    const send = page.getByRole('button', { name: 'Send', exact: true })
    if (dbl) await send.dblclick(); else await send.click()
    await page.waitForFunction((k) => document.querySelectorAll('.cv-ed-chat-msg[data-who="ai"]').length > k, before, { timeout: 120000 })
    await page.waitForFunction(() => !document.querySelector('.cv-ed-chat-form input')?.readOnly, null, { timeout: 120000 })
    await L.sleep(1200)
    return aiMsgs().last().innerText()
  }
  // Sidebar "Video edit": with one approved plan it opens that plan's editor straight away.
  const openVideoEdit = async () => {
    await page.goto(L.BASE + '/')
    const side = page.getByText('Video edit', { exact: true }).first()
    if (!(await side.waitFor({ timeout: 6000 }).then(() => true, () => false))) await page.getByText('Evergreen Foods').first().click()
    await side.waitFor({ timeout: 30000 })
    await page.getByText('Video edit', { exact: true }).first().click()
    await page.waitForSelector('.cv-ed-timeline', { timeout: 20000 })
    await L.sleep(800)
  }
  const clips = () => page.locator('.cv-ed-clip').count()
  const steps = () => aiMsgs().last().locator('.cv-ed-chat-step').allInnerTexts()
  const chip = () => page.locator('.cv-ed-chat-suggest button').allInnerTexts()
  try {
    await L.login(page)
    await L.seed(page, { ideaId: ID })
    await openVideoEdit()

    // No left tabs: the chat is the left column. The right column opens on Footage, the old Transcript is its last tab.
    const right = await page.locator('.cv-ed-tabs [role="tab"]').evaluateAll((els) => els.map((e) => e.getAttribute('title')))
    L.ok('left column is the chat; right tabs start with Footage (selected) and end with Transcript',
      (await page.locator('.cv-ed-left [role="tablist"]').count()) === 0 && (await page.locator('.cv-ed-left .cv-ed-chat-form').isVisible())
        && right[0] === 'Footage' && right.at(-1) === 'Transcript' && right.length === 9 && (await page.locator('#cv-ed-tab-footage').getAttribute('aria-selected')) === 'true',
      right.join(' | '))
    const hint = await page.locator('.cv-ed-chat-hint').innerText()
    const sug = await chip()
    L.ok('empty state: one short hint sentence and one suggestion chip: Make the first cut', /Tell me what to change/.test(hint) && hint.length < 100 && sug.join('|') === 'Make the first cut', sug.join(' | '))
    await snap('empty-chat')

    // No takes yet: the first cut says so and the timeline stays as it was.
    const c0 = await clips()
    const noTakes = await ask('Make the first cut')
    L.ok('first cut with no takes: asks for takes (server: 409 no footage), timeline unchanged', /Upload (takes|footage)/.test(noTakes) && (await clips()) === c0 && (await page.getByRole('button', { name: 'Revert' }).count()) === 0 && (await steps()).length === 0, `clips ${c0} -> ${await clips()}; "${noTakes.replace(/\n/g, ' / ')}"`)
    await snap('no-takes')

    // Three takes, one per shot, analysed locally.
    const ids = []
    for (const [i, f] of ['clip-1.mp4', 'clip-2.mp4', 'clip-3.mp4'].entries()) {
      const up = await L.uploadTake(ctx, ID, i, `${fx}/${f}`)
      if (up.status >= 300) throw new Error('upload failed ' + JSON.stringify(up))
      ids.push(up.body.id)
    }
    for (const id of ids) {
      for (let i = 0; ; i++) {
        const s = (await L.api(page, `/api/ideas/${ID}/takes/${id}/analysis`)).body
        if (s && s.status === 'done') break
        if (s && s.status === 'failed') throw new Error('analysis failed ' + id)
        if (i > 240) throw new Error('analysis timeout ' + id)
        await L.sleep(1000)
      }
    }
    L.ok('3 takes uploaded and analysed', true, ids.join(','))
    await openVideoEdit()

    const first = await ask('Make the first cut')
    const afterFirst = await saved((p) => p.clips.length === 3)
    L.ok('first cut: timeline has 3 clips', afterFirst.clips.length === 3 && (await clips()) === 3, `total ${total(afterFirst).toFixed(1)} s; "${first.replace(/\n/g, ' / ')}"`)
    L.ok('first cut: one step "Picked the best take for each shot"', JSON.stringify(await steps()) === JSON.stringify(['Picked the best take for each shot']), (await steps()).join(' | '))
    const longChip = await page.waitForFunction(() => document.querySelector('.cv-ed-chat-suggest button')?.textContent === 'Make it under 15 seconds', null, { timeout: 15000 }).then(() => true, () => false)
    L.ok('chip moves on: no pauses in the tone takes and the reel is over 15 s, so "Make it under 15 seconds"', longChip && total(afterFirst) > 15, `${(await chip()).join(' | ')}; ${total(afterFirst).toFixed(1)} s`)
    // The footage grid marks the chosen take of each shot.
    const marked = await page.locator('.cv-ed-foot-grid li[data-on]').count()
    const lens = await page.locator('.cv-ed-foot-grid .cv-ed-thumb-len').allInnerTexts()
    L.ok('footage grid: each shot\'s chosen take marked, lengths as 0:08', marked === 3 && lens.length === 3 && lens.every((x) => /^\d+:\d\d$/.test(x)), `${marked} marked; ${lens.join(', ')}`)
    // The source badge is not shown to the audience, but data-source stays on the reply for debugging.
    L.ok('answer keeps data-source=rules (badge hidden) and has a Revert button', (await aiMsgs().last().locator('[data-source="rules"]').count()) === 1 && !(await aiMsgs().last().locator('[data-source]').isVisible()) && !/rules/.test(first) && (await page.getByRole('button', { name: 'Revert' }).count()) === 1, '')
    await snap('first-cut')

    const short = await ask('Make it under 10 seconds')
    const afterShort = await saved((p) => total(p) <= 10 + 1e-6)
    L.ok('under 10 seconds: total <= 10 s, step "Fitted to 10 s"', total(afterShort) <= 10 + 1e-6 && afterFirst.clips.length === afterShort.clips.length && (await steps()).join('|') === 'Fitted to 10 s', `${total(afterFirst).toFixed(2)} s -> ${total(afterShort).toFixed(2)} s; "${short.replace(/\n/g, ' / ')}"; steps ${(await steps()).join(' | ')}`)
    const gone = await page.waitForFunction(() => document.querySelectorAll('.cv-ed-chat-suggest button').length === 0, null, { timeout: 15000 }).then(() => true, () => false)
    L.ok('after "under 10 seconds" the chip is gone (nothing left that would change the timeline)', gone, (await chip()).join(' | '))
    const reverts = page.getByRole('button', { name: 'Revert' })
    L.ok('only the newest change can be reverted', (await reverts.count()) === 2 && (await reverts.first().isDisabled()) && (await reverts.last().isEnabled()), '')
    await snap('under-10')

    await reverts.last().click()
    const afterRevert = await saved((p) => total(p) > 10 + 1e-6)
    L.ok('Revert goes back to the first-cut state', JSON.stringify(afterRevert.clips) === JSON.stringify(afterFirst.clips), `${total(afterRevert).toFixed(2)} s`)
    const backChip = await page.waitForFunction(() => document.querySelector('.cv-ed-chat-suggest button')?.textContent === 'Make it under 15 seconds', null, { timeout: 15000 }).then(() => true, () => false)
    L.ok('after Revert the chip comes back', backChip, (await chip()).join(' | '))
    L.ok('message shows Reverted', (await page.getByText('Reverted', { exact: true }).count()) === 1, '')
    await snap('reverted')

    // Double click: one request, applied once.
    const req0 = chatReqs.length
    const rm = await ask('Remove clip 2', { dbl: true })
    const afterRm = await saved((p) => p.clips.length === 2)
    L.ok('double-click Send: one request, applied once, step "Removed clip 2"', chatReqs.length === req0 + 1 && afterRm.clips.length === 2 && (await steps()).join('|') === 'Removed clip 2', `requests +${chatReqs.length - req0}; clips ${afterFirst.clips.length} -> ${afterRm.clips.length}; "${rm.replace(/\n/g, ' / ')}"`)
    await snap('remove-clip-double-click')

    // Unsupported: the reply lists what it can do, the timeline stays.
    // While it works, typing in the (read-only) input must not reach the editor's own keys (Delete, S, Space).
    await page.route('**/edit/ai/chat', async (route) => { await L.sleep(1500); await route.continue() })
    const pendingAsk = ask('add a color wheel effect')
    await page.waitForFunction(() => document.querySelector('.cv-ed-chat-form input')?.readOnly === true, null, { timeout: 10000 })
    const during = await page.evaluate(() => ({ tag: document.activeElement?.tagName, ro: document.querySelector('.cv-ed-chat-form input').readOnly }))
    for (const k of ['s', 'Space', 'Backspace', 'Delete']) await page.keyboard.press(k)
    const unsupported = await pendingAsk
    await page.unroute('**/edit/ai/chat')
    const afterTyping = (await L.api(page, `/api/ideas/${ID}/edit`)).body.project
    L.ok('typing while busy: input keeps focus, editor keys do nothing, no "timeline changed"', during.tag === 'INPUT' && during.ro && JSON.stringify(afterTyping.clips) === JSON.stringify(afterRm.clips) && !/timeline changed/.test(unsupported) && (await page.evaluate(() => document.activeElement?.tagName)) === 'INPUT', JSON.stringify(during))
    const afterUnsup = (await L.api(page, `/api/ideas/${ID}/edit`)).body.project
    L.ok('unsupported ask: lists what it can do, timeline unchanged, no steps', /first cut/i.test(unsupported) && JSON.stringify(afterUnsup.clips) === JSON.stringify(afterRm.clips) && (await steps()).length === 0, `"${unsupported.replace(/\n/g, ' / ')}"`)
    await snap('unsupported')

    // Switching the right column's tabs leaves the chat alone; a right tab shows its tool.
    await page.getByRole('tab', { name: 'Transcript' }).click()
    await page.getByRole('tab', { name: 'Captions' }).click()
    const capsShown = await page.locator('#cv-ed-panel-captions').isVisible()
    await page.getByRole('tab', { name: 'Footage' }).click()
    L.ok('conversation survives right-tab switches; Captions tab shows its panel', (await aiMsgs().count()) === 4 && capsShown, `${await aiMsgs().count()} answers`)

    const ex = await L.exportAndWait(page, ID)
    const st = ex.state.status || (ex.state.render && ex.state.render.status)
    L.ok('export succeeds', st === 'done', `${ex.sec.toFixed(1)} s, status ${st}`)
    await snap('after-export')

    // ---- Scenario 2: a speech take ("um", a 1.5 s pause): first cut, Remove the pauses, Add captions, Revert ----
    ID = 'p2s-' + Date.now().toString(36)
    await L.seed(page, { ideaId: ID })
    const sp = await L.uploadTake(ctx, ID, 0, `${fx}/speech-sdr.mp4`)
    if (sp.status >= 300) throw new Error('speech upload failed ' + JSON.stringify(sp))
    for (let i = 0; ; i++) {
      const s2 = (await L.api(page, `/api/ideas/${ID}/takes/${sp.body.id}/analysis`)).body
      if (s2 && s2.status === 'done') break
      if (s2 && s2.status === 'failed') throw new Error('speech analysis failed')
      if (i > 240) throw new Error('speech analysis timeout')
      await L.sleep(1000)
    }
    await openVideoEdit()
    const fc = await ask('Make the first cut')
    const cut1 = await saved((p) => p.clips.length >= 1)
    const card = (await L.api(page, `/api/ideas/${ID}/edit/suggest/first-cut`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paddingFrames: 4 }) })).body
    const key = (cl) => cl.map((c) => `${c.source.id}:${c.in.toFixed(3)}-${c.out.toFixed(3)}`).join(',')
    L.ok('speech take: first cut matches the First cut card', cut1.clips.length >= 1 && key(cut1.clips) === key(card.clips), `${cut1.clips.length} clips ${total(cut1).toFixed(2)} s; "${fc.replace(/\n/g, ' / ')}"`)
    await snap('speech-first-cut')

    // The raw take on the timeline, so there is a pause and an "um" left to remove.
    const dur = Number(L.sh(`ffprobe -v error -show_entries format=duration -of csv=p=0 '${fx}/speech-sdr.mp4'`))
    const rawClip = () => L.clip('c1', sp.body.id, 0, Math.floor(dur * 30) / 30, { source: { kind: 'take', id: sp.body.id, shotId: 's1' } })
    await L.putProject(page, ID, (p) => ({ ...p, clips: [rawClip()] }))
    await openVideoEdit()
    const raw = await saved((p) => p.clips.length === 1)
    // The raw take still has its pause and "um": the chip offers to remove them.
    const pauseChip = await page.waitForFunction(() => document.querySelector('.cv-ed-chat-suggest button')?.textContent === 'Remove the pauses', null, { timeout: 15000 }).then(() => true, () => false)
    L.ok('chip offers "Remove the pauses" when the clips still have pauses', pauseChip, (await chip()).join(' | '))
    const rp = await ask('Remove the pauses')
    const noPause = await saved((p) => p.clips.length > 1 || total(p) < total(raw) - 0.2)
    L.ok('Remove the pauses: length drops / clips change, one undo step, step "Trimmed pauses"', total(noPause) < total(raw) && noPause.clips.length > raw.clips.length && (await page.getByRole('button', { name: 'Revert' }).count()) === 1 && (await steps())[0] === 'Trimmed pauses', `steps ${(await steps()).join(' | ')}; ${raw.clips.length} clips ${total(raw).toFixed(2)} s -> ${noPause.clips.length} clips ${total(noPause).toFixed(2)} s; "${rp.replace(/\n/g, ' / ')}"`)
    await snap('speech-remove-pauses')

    const capsBefore = JSON.stringify(noPause.captions)
    const cp = await ask('Add captions')
    const withCaps = await saved((p) => p.captions && p.captions.source === 'speech' && (p.captions.speech || []).length > 0)
    L.ok('Add captions: speech captions enabled with entries, step "Wrote captions"', withCaps.captions.enabled !== false && withCaps.captions.speech.length > 0 && (await steps()).join('|') === 'Wrote captions', `${withCaps.captions.speech.length} entries; "${cp.replace(/\n/g, ' / ')}"`)
    await snap('speech-add-captions')
    await page.getByRole('button', { name: 'Revert' }).last().click()
    const reverted = await saved((p) => JSON.stringify(p.captions) === capsBefore)
    L.ok('Revert on the captions message restores the previous captions', JSON.stringify(reverted.captions) === capsBefore && reverted.clips.length === noPause.clips.length, '')
    await snap('speech-captions-reverted')

    // One sentence, two ops: the captions must be made for the new clips.
    await L.putProject(page, ID, (p) => ({ ...p, clips: [rawClip()], captions: { enabled: true } }))
    await openVideoEdit()
    const both = await ask('Make the first cut and add captions')
    const done2 = await saved((p) => p.captions && p.captions.source === 'speech' && (p.captions.speech || []).length > 0)
    const end = Math.max(...done2.captions.speech.map((c) => c.end))
    L.ok('first cut and captions in one sentence: captions match the new clips, two steps in order', key(done2.clips) === key(card.clips) && end <= total(done2) + 0.1 && (await steps()).join('|') === 'Picked the best take for each shot|Wrote captions', `steps ${(await steps()).join(' | ')}; ${done2.clips.length} clips ${total(done2).toFixed(2)} s, ${done2.captions.speech.length} caption entries ending at ${end.toFixed(2)} s; "${both.replace(/\n/g, ' / ')}"`)
    await snap('speech-first-cut-and-captions')

    // A manual undo takes the step away: Revert must not stay on (and must not undo some other step), then Redo brings it back.
    await page.mouse.click(1200, 400)
    await page.keyboard.press('Control+z')
    await L.sleep(800)
    const revBtn = page.getByRole('button', { name: 'Revert' }).last()
    const offAfterUndo = await revBtn.isDisabled()
    await page.keyboard.press('Control+Shift+z')
    await L.sleep(800)
    L.ok('manual undo disables Revert; redo enables it again', offAfterUndo && (await revBtn.isEnabled()), `disabled after undo: ${offAfterUndo}`)

    L.ok('no page errors', errs.filter((e) => !/favicon|Failed to load resource/.test(e)).length === 0, errs.slice(0, 3).join(' | '))
  } catch (e) {
    console.log('ERR', e)
    L.ok('script finished', false, String(e))
    await page.screenshot({ path: `${shots}/zz-error.png` }).catch(() => {})
  }
  await browser.close()
  const failed = L.results.filter((r) => !r.pass)
  console.log(failed.length ? `FAILED ${failed.length}` : `ALL ${L.results.length} PASS`)
  process.exit(failed.length ? 1 : 0)
})()
