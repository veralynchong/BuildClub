// P2: the editor's AI chat. Type a sentence, the timeline changes; Revert undoes it; unsupported and no-takes asks leave it alone;
// the result exports. Zero cost: the backend has no key and all budgets 0, so the chat answers from its rules fallback.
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
const ID = 'p2-' + Date.now().toString(36) // a fresh plan each run, so the isolated backend's kept state never has takes already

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
    await page.waitForFunction(() => !document.querySelector('.cv-ed-chat-form button[type="submit"]')?.textContent?.includes('Editing'), null, { timeout: 120000 })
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
  try {
    await L.login(page)
    await L.seed(page, { ideaId: ID })
    await openVideoEdit()

    // The chat is the third left tab; Shots stays the default.
    const tabs = await page.locator('.cv-ed-ptabs [role="tab"]').allInnerTexts()
    L.ok('left tabs: Shots default, AI chat third', tabs.length === 3 && tabs[2] === 'AI chat' && (await page.locator('#cv-ed-ltab-shots').getAttribute('aria-selected')) === 'true', tabs.join(' | '))
    await page.getByRole('tab', { name: 'AI chat' }).click()
    const hint = await page.locator('.cv-ed-chat-hint').innerText()
    const sug = await page.locator('.cv-ed-chat-suggest button').allInnerTexts()
    L.ok('empty state hint and 3 suggestions', /first cut/i.test(hint) && sug.join('|') === 'Make the first cut|Remove the pauses|Make it under 15 seconds', sug.join(' | '))
    await snap('empty-chat')

    // No takes yet: the first cut says so and the timeline stays as it was.
    const c0 = await clips()
    const noTakes = await ask('Make the first cut')
    L.ok('first cut with no takes: Upload takes first, timeline unchanged', /Upload takes first/.test(noTakes) && (await clips()) === c0 && (await page.getByRole('button', { name: 'Revert' }).count()) === 0, `clips ${c0} -> ${await clips()}; "${noTakes.replace(/\n/g, ' / ')}"`)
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
    await page.getByRole('tab', { name: 'AI chat' }).click()

    const first = await ask('Make the first cut')
    const afterFirst = await saved((p) => p.clips.length === 3)
    L.ok('first cut: timeline has 3 clips', afterFirst.clips.length === 3 && (await clips()) === 3, `total ${total(afterFirst).toFixed(1)} s; "${first.replace(/\n/g, ' / ')}"`)
    L.ok('answer carries a rules label and a Revert button', /rules/.test(first) && (await page.getByRole('button', { name: 'Revert' }).count()) === 1, '')
    await snap('first-cut')

    const short = await ask('Make it under 10 seconds')
    const afterShort = await saved((p) => total(p) <= 10.05)
    L.ok('under 10 seconds: total <= 10 s', total(afterShort) <= 10.05 && afterFirst.clips.length === afterShort.clips.length, `${total(afterFirst).toFixed(2)} s -> ${total(afterShort).toFixed(2)} s; "${short.replace(/\n/g, ' / ')}"`)
    const reverts = page.getByRole('button', { name: 'Revert' })
    L.ok('only the newest change can be reverted', (await reverts.count()) === 2 && (await reverts.first().isDisabled()) && (await reverts.last().isEnabled()), '')
    await snap('under-10')

    await reverts.last().click()
    const afterRevert = await saved((p) => total(p) > 10.05)
    L.ok('Revert goes back to the first-cut state', JSON.stringify(afterRevert.clips) === JSON.stringify(afterFirst.clips), `${total(afterRevert).toFixed(2)} s`)
    L.ok('message shows Reverted', (await page.getByText('Reverted', { exact: true }).count()) === 1, '')
    await snap('reverted')

    // Double click: one request, applied once.
    const req0 = chatReqs.length
    const rm = await ask('Remove clip 2', { dbl: true })
    const afterRm = await saved((p) => p.clips.length === 2)
    L.ok('double-click Send: one request, applied once', chatReqs.length === req0 + 1 && afterRm.clips.length === 2, `requests +${chatReqs.length - req0}; clips ${afterFirst.clips.length} -> ${afterRm.clips.length}; "${rm.replace(/\n/g, ' / ')}"`)
    await snap('remove-clip-double-click')

    // Unsupported: the reply lists what it can do, the timeline stays.
    const unsupported = await ask('add a color wheel effect')
    const afterUnsup = (await L.api(page, `/api/ideas/${ID}/edit`)).body.project
    L.ok('unsupported ask: lists what it can do, timeline unchanged', /first cut/i.test(unsupported) && JSON.stringify(afterUnsup.clips) === JSON.stringify(afterRm.clips), `"${unsupported.replace(/\n/g, ' / ')}"`)
    await snap('unsupported')

    // The tab survives a switch.
    await page.getByRole('tab', { name: 'Shots' }).click()
    await page.getByRole('tab', { name: 'AI chat' }).click()
    L.ok('conversation survives a tab switch', (await aiMsgs().count()) === 4, `${await aiMsgs().count()} answers`)

    const ex = await L.exportAndWait(page, ID)
    const st = ex.state.status || (ex.state.render && ex.state.render.status)
    L.ok('export succeeds', st === 'done', `${ex.sec.toFixed(1)} s, status ${st}`)
    await snap('after-export')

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
