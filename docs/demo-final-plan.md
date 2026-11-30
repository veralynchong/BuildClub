# Final demo 計畫（2026-11-30 定）

Final 約 2026-12-07（一），5 分鐘 demo。12/05（六）起凍結程式，只排練。
所有路徑相對 `pivots/02-content/app/trend-finder/`（下稱 `app/`）。

## 決定（2026-11-30，使用者和隊友）

- 參考影片：https://www.tiktok.com/@ifoodwithu/video/7698178582895529236 。我們自己照它的 shot list 錄素材，剪輯由 AI 自動做。
- 分鏡用回 Storyboard 分鏡格（11/15 Beta 那版），不用 canvas。
- 剪輯器加「對話改片」：左邊對話、中間預覽、下面時間軸、每次可 Revert。參考 usevyra.com 的操作方式，不抄它的名稱和外觀。
- 只用一個帳號：team 站（:8803）的真實帳號，demo 和測試都用它；範例模式（`?guided=tofu`）只當備案。
- 隊友回報問題：Notion「Remake Demo — Bug & Feedback Board」https://app.notion.com/p/4286eb78ed9c817bac41c9bbff39f939 。一個問題一列附截圖；修完改 Ready to check，回報人確認後改 Done。
- 現場真跑三步，其餘預先備好：拆 shot list、重生 1 格分鏡（Seedream 4.5，US$0.04）、剪輯器打一句話改片。每一步都有退路。
- fal 2026-11-30 已再儲值 US$10。
- main 已整理：PR #63 合併（0159089），#57–#62 已關。

## 怎麼算成功（demo 當天）

1. 5 分鐘內從「貼參考影片網址」一路走到「匯出 1080x1920、有聲音的成品」，中間不切到備案。
2. 三個現場步驟都是真的在跑（後端 log 看得到呼叫）。重生分鏡和對話改片 30 秒內有結果；拆 shot list 約要 2 分鐘，所以一開場就貼網址開始跑，邊講 Research 邊等，輪到 Plans 時剛好做完。
3. 任何一步失敗，10 秒內切到備好的結果，觀眾看不出斷掉。
4. 成品看得出是照參考影片的節奏拍的：shot 順序一樣、長度差不多。
5. 排練 2 次全程成功，第二次不看講稿。

## 階段和時間

| 階段 | 日期 | 內容 | 誰做 | 估時（Claude 實際） | 人工等待 |
|---|---|---|---|---|---|
| P0 整理 | 11/30 | main、Notion 板、計畫 | 主 session | 完成 | — |
| P1 修畫面 | 12/01 | 分鏡格、看板 3 個 bug、11/30 留下的問題 | Session A | 約 2 小時 | 隊友測、合併 |
| P2 對話改片 | 12/01–12/03 | 後端指令 endpoint＋前端對話面板 | Session B | 約 3–4 小時 | Veralyn 看樣式 |
| P3 錄素材＋備 demo | 12/01–12/04 | 匯入參考影片、錄、上傳、預跑、講稿 | 主 session＋隊友 | 約 2 小時 | 拍攝半天 |
| 凍結＋排練 | 12/05–12/06 | 不改程式，只修 Blocks demo | 全員 | — | 2 次排練 |

P1 和 P2 改不同檔案（P1：App.tsx 導向、ShortlistBoard；P2：editor/ 和 backend），可以同時跑。兩邊都改到 `App.tsx` 時，後合併的那個負責解衝突。

## 多 agent 怎麼分

- **主 session（這個）**：只規劃、看 PR、合併、部署 team、管 Notion 板和 P3。不自己寫大段程式。
- **Session A（P1）**：開新 Orca session，worktree 從 main 開 `fix/demo-storyboard-kanban`。任務小、彼此獨立，用 subagent-driven（每個 task 一個 Sonnet subagent，做完一個 reviewer 看）。
- **Session B（P2）**：開新 Orca session，worktree 從 main 開 `feat/editor-chat-edit`。Task 1（後端）和 Task 2（前端純函式）互不依賴，可以兩個 subagent 同時做；Task 3（面板）等前兩個完成。最後一個 Opus reviewer 看整個分支。
- **瀏覽器測試**：每個 session 最後派一個 subagent 用 Playwright 在本機 :8797 零花費後端走一次，做完 `browser_close`。不要兩個 session 同時開 team 站的 Playwright。
- **隊友**：每次部署 team 後在 Notion 板回報；主 session 每天開工先讀板上 New 的列，分給 A 或 B。

開 session 的第一句：
- A：「照 docs/demo-final-plan.md 的 P1 做，從 main 開 fix/demo-storyboard-kanban，做完開 PR 給我看，不要合併。」
- B：「照 docs/demo-final-plan.md 的 P2 做，從 main 開 feat/editor-chat-edit，做完開 PR 給我看，不要合併。」

## 共通規則

- 只做桌面（1440x900）；影片內容英文。
- 付費 API 單次 < US$1 可直接跑，超過先問；不讀 `.env`。
- 部署 team 前先 `bash bin/beta-instance.sh backup team`；不碰 daphne／collage。
- 每個 PR 的 `## Verification` 要有 Ran／Exercised／Not verified。
- 每個 task 完成都跑 `bash bin/verify.sh full`，綠了才 commit。

## Review Focus（測試最容易漏的情況）

1. 對話打了不支援的要求（例如「加 color wheel 特效」）：要回「目前做不到」加可以做的清單，不能亂改時間軸。→ P2 Task 1 測試 `test_chat_edit_unsupported_returns_no_ops`。
2. 還沒有任何 take 就按「自動剪輯」：要說「先上傳素材」，時間軸不變。→ P2 Task 2 測試 `applyOps first_cut with no takes`。
3. 連按兩次送出：第二次要等第一次完成，不會套兩次。→ P2 Task 3 Playwright 檢查。
4. Revert 之後再下新指令：新指令從 revert 後的狀態開始。→ P2 Task 2 測試。
5. 看板拖到不允許的欄（member 拖到 Approved）：要有提示，不能靜悄悄沒反應。→ P1 Task 2 測試。

---

## P1：修畫面（Session A，分支 `fix/demo-storyboard-kanban`）

### Task 1：Storyboard 改回分鏡格

**Files:** Modify `app/src/App.tsx`（`navTo` 約 1579 行、`PlanScreen` 的 `onOpenCanvas` 約 2261 行）、`app/src/lib/strings/plan.ts`（`plan.screen.bar.openStoryboard` en 約 189、zh 約 459）。Test：`app/unit/storyboardEntry.test.mjs`。

- [ ] 在 `storyboardEntry.test.mjs` 加測試：側欄 `storyboard` 用 `storyboardTarget(boardPlans(...))`；只有一個企劃時回 `{open: id}`，多個時回 `'pick'`。跑測試確認失敗（或確認現有測試沒涵蓋導向）。
- [ ] 還原 56eb762 移掉的 `if (v === 'storyboard') {...}` 區塊和 `storyboardTarget` import；`if (v === 'canvas')` 保留成自己的分支。
- [ ] `PlanScreen` 改回 `editor ? openCanvas(...) : openStoryboard(planIdea.id)`；字串改回 "Open the storyboard"／「打開分鏡」。
- [ ] 確認分鏡格 Regenerate 在 team 站用 `seedream-4.5`（`backend/gen_models.json`），不是 Gemini；如果不是，查預設模型從哪來並改成 Seedream。
- [ ] `bash bin/verify.sh full` 綠 → commit `fix(storyboard): sidebar and plan screen open the storyboard grid again`。

### Task 2：看板真實帳號可以拖

**Files:** Modify `app/src/components/.../ShortlistBoard.tsx`（約 131 行的 guided-only 規則）、`app/src/components/LoginScreen.tsx`（34、56、69 行的 `setRole`）。Test：`app/unit/steps.test.mjs`。

- [ ] 測試：manager 從 Waiting 拖到 Approved 允許；從 Approved 拖回 Still planning 允許；member 拖到 Approved 時 `targetsOf` 不含 Approved。
- [ ] 拿掉 `getGuidedRuntime() &&` 條件。
- [ ] 真實帳號登入一律 `setRole('manager')`（team 只有一個帳號，就是做決定的人）；「Try the demo」維持 member。
- [ ] 拖到不允許的欄時顯示一行提示（例如 "Only the approver can move this to Approved"），不要靜悄悄沒反應。
- [ ] verify 綠 → commit。

### Task 3：「2 of 1」和重複卡片

**Files:** Modify `ShortlistBoard.tsx:392-399`、`app/src/components/ClientPortal.tsx:26,101`、`ClientHome.tsx:88`；Test：新增案例到 `app/unit/pickedPlans.test.mjs`。

- [ ] 進度文字：已核准 ≥ 目標時顯示 "2 approved · target 1 reached"（zh「已核准 2 支・達標」），三處共用一個函式 `progressLabel(approved: number, target: number): string`，放在 `app/src/lib/` 現有的工具檔。
- [ ] 重複卡片：在 team 站 DB 查那兩張卡的 `id` 和 `videoId`。如果是同一影片兩個不同 `videoId`（例如網址和搜尋各加一次），在 `saveIdea` 前用正規化後的影片網址找既有企劃；如果只是 11/30 還原資料造成的，只清資料不改程式（先 backup）。
- [ ] verify 綠 → commit → 開 PR → 部署 team（先 backup）→ Notion 板上對應列改 Ready to check。

### Task 4：11/30 彩排留下沒修的問題（當時選「demo 時避開」）

依 demo 流程的影響排序，前 3 項一定要修，其餘有時間再做：

- [ ] **用「Add from link」加的企劃，標題變成網址**：demo 就是要貼參考影片網址，一定要修。標題改用影片的 caption（拆 shot list 後有），沒有就用「@作者 · 日期」。
- [ ] **拆 shot list 約 2 分鐘，沒有進度**：加分段進度（下載 → 找鏡頭 → 聽寫 → AI 拆解），每段完成就打勾，讓等待看起來是「真的在做事」。
- [ ] **Video edit 的匯出視窗擋住預覽，「Export the video」按鈕上緣被切掉**：調整位置。
- [ ] 側欄 Video edit 選單：「Due Invalid Date」、同一個企劃出現兩次。
- [ ] 分鏡格上顯示的價格（US$0.040）：demo 時不想讓觀眾看到成本，改成只在 hover 時顯示。
- [ ] 術語：「Evidence: limited」、「views ÷ followers」改成白話；結果頁「Cached · fetched 34 days ago」改成不顯示天數。
- [ ] 側欄在 Storyboard 和 Video edit 會縮成只有圖示：確認是設計還是 bug，問 Veralyn。

搜尋結果有很多非英文影片、標題只寫「TikTok video」：不改程式，demo 時搜尋字用英文且挑英文結果；P3 預先試好要搜的字。

**P1 完成標準：** 隊友在 team 站登入，側欄 Storyboard 打開分鏡格、可以重生一格；看板三欄互拖都成功；沒有「2 of 1」；沒有重複卡片；貼網址加的企劃標題正常；拆 shot list 時看得到進度；匯出視窗不擋畫面。

---

## P2：對話改片（Session B，分支 `feat/editor-chat-edit`）

**做法：** 現有的東西都留著用：自動粗剪 `POST /api/ideas/{id}/edit/suggest/first-cut`（規則式，每個 shot 挑最好的 take、照台詞修、去靜音）、清理建議 `GET .../suggest/clip`、字幕 `POST .../suggest/captions`、時間軸函式（`lib/editor/timeline.ts`）、Undo（`lib/editor/history.ts` 的 `record`／`undo`／`lastAi`）。新加的只有：一個把一句話翻成固定指令的後端 endpoint，一個把指令套到時間軸的純函式，和一個對話面板。

支援的指令（`ops`，固定這 6 種，其他一律回「做不到」）：

| op | 參數 | 怎麼做 |
|---|---|---|
| `first_cut` | — | 呼叫既有 first-cut，用回傳的 clips 取代時間軸 |
| `remove_pauses` | — | 套用 `suggest/clip` 的 silence／filler 項目 |
| `add_captions` | — | 套用 `suggest/captions` |
| `remove_clip` | `index` (1-based) | `removeClip` |
| `move_clip` | `from`, `to` (1-based) | `moveClip` |
| `fit_length` | `seconds` | 從最長的 clip 開始等比例縮短 `out`，總長 ≤ seconds，每段不低於 `MIN_CLIP` |

### Task 1：後端 `POST /api/ideas/{id}/edit/ai/chat`

**Files:** Modify `app/backend/editor_ai.py`（在 `make_router` 裡、`hook-check` 旁邊）；Test：`app/backend/tests/test_editor_ai.py`。

**Interfaces（Produces）：**
- Request `{message: str, project: EditProject 摘要（clips 的 index、shotId、長度；總長）}`
- Response `{reply: str, ops: list[Op], source: "ai" | "rules"}`，`Op = {op: Literal[6 種], index?: int, from?: int, to?: int, seconds?: float}`

- [ ] 測試（`ask` 用既有的 monkeypatch 方式替換）：
  - `test_chat_edit_first_cut`："Make the first cut" → `ops == [{"op": "first_cut"}]`
  - `test_chat_edit_unsupported_returns_no_ops`："add a color wheel effect" → `ops == []`，`reply` 有列出可做的事
  - `test_chat_edit_rules_fallback`：沒有 key 或 `REMAKE_DEMO=1` 時用關鍵字規則（"first cut"／"pause"／"caption"／"shorter than N"）回同樣格式，`source == "rules"`
  - `test_chat_edit_budget`：預算用完回既有的 budget 錯誤格式
  - `test_chat_edit_rejects_bad_index`：`index` 超出 clip 數就把那個 op 丟掉
- [ ] 跑測試確認失敗。
- [ ] 實作：`ChatOut(BaseModel)`，用既有 `ask(ChatOut, system, payload, "chat")`（Haiku，約 US$0.005），system prompt 列出 6 種 op 和「其他一律 ops 為空」；走既有 `budget("claude", ...)`。
- [ ] 測試通過 → verify 綠 → commit `feat(editor): chat endpoint that turns a sentence into timeline ops`。

### Task 2：前端 `applyOps`

**Files:** Create `app/src/lib/editor/chatOps.ts`；Test：`app/unit/editorChatOps.test.mjs`。

**Interfaces（Produces）：** `applyOps(p: EditProject, ops: Op[], ctx: { firstCut?: FirstCutResult; clipSuggest?: SuggestItem[]; captions?: Captions; newId: () => string }): { project: EditProject; done: string[]; skipped: string[] }`。需要後端資料的 op（first_cut、remove_pauses、add_captions）由呼叫端先抓好放進 `ctx`。

- [ ] 測試：
  - 每種 op 一個案例，用既有 `unit/editor*.test.mjs` 的 project fixture
  - `first_cut` 沒有 take（`ctx.firstCut` 是 undefined）→ project 不變，`skipped` 有 "Upload takes first"
  - `fit_length 15` 之後 `totalLength <= 15`，每段 ≥ `MIN_CLIP`
  - 多個 op 照順序套用
  - revert 後再套：先 `record`、`undo`，再 `applyOps` → 從 undo 後的狀態開始
- [ ] 實作，全部用 `timeline.ts` 現有函式，不重寫。
- [ ] verify 綠 → commit。

### Task 3：對話面板

**Files:** Create `app/src/components/editor/ChatPanel.tsx`；Modify `app/src/components/editor/EditorPanel.tsx`（放在左側工具欄，和 `AiTool` 同一區，加一個 "AI chat" 分頁）；Modify `app/src/lib/strings/` 對應檔加字串。

- [ ] 面板：訊息列表、輸入框、送出鍵；三個建議按鈕 "Make the first cut"、"Remove the pauses"、"Make it under 15 seconds"。
- [ ] 送出流程：POST chat → 需要的話抓 first-cut／suggest → `applyOps` → `record(history, before, 'AI: <reply 前 40 字>')` → 存檔（既有 `putProject`）→ 顯示回覆和「Revert」（呼叫 `undo`）。
- [ ] 送出中按鈕停用，顯示「Editing…」；錯誤時顯示訊息、時間軸不變。
- [ ] 派 subagent 用 Playwright 在 :8797 零花費後端（`REMAKE_DEMO=1`，走規則 fallback）走：上傳 3 個 take → "Make the first cut" → 時間軸出現 3 段 → "Make it under 10 seconds" → 總長 ≤ 10 → Revert → 回到上一步 → 匯出成功。截圖存 scratchpad。
- [ ] verify 綠 → commit → 開 PR → 部署 team（先 backup）。
- [ ] 在 team 站用真 Haiku 跑 5 句話（< US$0.05），記在 PR 的 Verification。

**P2 完成標準：** team 站上，上傳好素材後，打 "Make the first cut" 15 秒內出現完整時間軸；"Remove the pauses"、"Add captions"、"Make it under 15 seconds" 都有效；每一步都能 Revert；做不到的要求有清楚回覆。

---

## P3：錄素材＋備 demo（主 session＋隊友）

- [ ] **12/01** 在 team 站貼參考影片網址，跑拆 shot list（`POST /api/analyze`，約 US$0.08）。記下花了幾秒（11/30 彩排約 2 分鐘），用來排講稿：網址要在第幾秒貼才來得及。
- [ ] **12/01** 預先試好 demo 時要搜的英文字，確認結果有英文影片、標題正常；Apify 額度剩多少也查一下（11/30 時已用到約 US$24）。
- [ ] **12/01** 把 shot list 印出來（分鏡格有 Print）給拍攝的人；核准企劃。
- [ ] **12/01–12/02** 隊友照 shot list 錄，每個 shot 2 個 take（讓 AI 有得挑）；英文台詞。
- [ ] **12/02** 分鏡格每格生一張圖（Seedream，約 US$0.04 × shot 數）；留一格現場重生。
- [ ] **12/03** 上傳所有 take，等分析（whisper）跑完。
- [ ] **12/04**（P2 部署後）在 team 站跑一次完整剪輯＋匯出，存一份成品 MP4 當退路。
- [ ] **12/04** 退路準備：
  - `bash bin/beta-instance.sh backup team`，demo 前一晚再 backup 一次
  - 錄一支全程螢幕錄影（最後的退路）
  - 每個現場步驟的「備好的結果」先開在另一個分頁
  - 網路：手機熱點；考慮直接在 mini 上用 localhost 開，不走 tunnel
- [ ] **12/04** 定 5 分鐘講稿（下面草稿）。
- [ ] **12/05、12/06** 排練，各計時一次；問題記到 Notion 板，只修 Blocks demo。
- [ ] Demo 後：換 team 密碼（11/30 出現在對話記錄裡兩次）。
- [ ] Demo 後：daphne／collage 還是舊的 Anthropic key（11/30 只換了 team 和原始設定檔），要換。
- [ ] 查 11/30 14:26–14:30 是誰把 6 個企劃蓋掉（log 只有 tunnel 來的 `PUT /api/ideas`）；查到前，排練前大家關掉舊分頁並 Cmd+Shift+R。

### 5 分鐘流程（草稿）

1. 0:00–0:40 問題：小店做短影音不知道拍什麼、拍了不會剪
2. 0:40–1:20 Find ideas → Research：這支影片表現遠超平常，貼網址加入、Pick this，**拆 shot list 開始在背景跑**
3. 1:20–2:10 Plans：shot list 剛好做完，講解後核准
4. 2:10–3:00 Storyboard：分鏡格，**現場重生 1 格**
5. 3:00–4:20 Video edit：素材已上傳，**打 "Make the first cut"**，再打一句改片，Revert 一次
6. 4:20–5:00 匯出成品、和參考影片並排播

## 風險

| 風險 | 怎麼處理 |
|---|---|
| 現場網路／quick tunnel 網址重啟會變 | 手機熱點；優先在 mini 上用 localhost |
| 拆 shot list（Opus＋whisper）太慢 | P3 第一步就計時；超過 30 秒改成等待時講話或預跑 |
| 舊分頁把企劃清單蓋掉（11/30 發生過） | 排練前大家關掉舊分頁；demo 前 backup |
| 自動粗剪挑錯 take | 每個 shot 錄 2 個 take，demo 前預跑確認 |
| team 密碼 11/30 出現在對話記錄 | demo 後換 |
