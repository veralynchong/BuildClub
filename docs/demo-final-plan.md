# Final demo 計畫（2026-11-30 定）

Final 約 2026-12-07（一），5 分鐘 demo。12/05（六）起凍結程式，只排練。

## 決定（2026-11-30，使用者和隊友）

- 分鏡用回 Storyboard 分鏡格（11/15 Beta 那版），不用 canvas。
- 剪輯器加「對話改片」：左邊對話、中間預覽、下面多軌時間軸、每次可 Revert。參考 usevyra.com 的操作方式，不抄它的名稱和外觀。
- 只用一個帳號：team 站（:8803）的真實帳號，demo 和測試都用它；範例模式（`?guided=tofu`）只當備案。
- 隊友回報問題：Notion「Remake Demo — Bug & Feedback Board」（https://app.notion.com/p/4286eb78ed9c817bac41c9bbff39f939）。一個問題一列，附截圖；Claude 修完改成 Ready to check，回報人確認後改 Done。
- Demo 現場真跑三步，其餘預先備好：
  1. 拆 shot list（Claude，約 10–20 秒）
  2. 重生 1 格分鏡（Seedream，約 US$0.04；fal 要先儲值約 US$5）
  3. 剪輯器打一句話改片
  每一步都要有退路：失敗或超過 20 秒就切到備好的結果。搜尋打真字但命中快取（Apify 真搜要 2 分鐘）。
- main 整理：PR #63 把 `fix/demo-prep-sample` 快轉進 main（包含 #56–#62），合併後關掉被取代的 PR。

## 階段

| 階段 | 日期 | 內容 | 在哪做 |
|---|---|---|---|
| P0 整理 | 11/30 | PR #63 進 main、Notion 回報板、本計畫、STATUS | 主 session |
| P1 修畫面 | 12/01 | Storyboard 改回分鏡格；Plans 看板真實帳號可拖曳；「2 of 1」；重複卡片 | 獨立 session A |
| P2 剪輯對話 | 12/01–12/04 | 對話 → AI 回傳編輯指令 → 套到時間軸 → Revert | 獨立 session B |
| P3 Demo 準備 | 12/03–12/04 | team 帳號資料備好、fal 儲值、講稿、退路開關 | 主 session |
| 凍結＋排練 | 12/05–12/06 | 不改程式，至少排練 2 次，只修 Blocks demo | 全員 |

P1、P2 都從合併後的 main 開分支（P0 先做完）。P1 和 P2 改不同畫面，可以同時跑。

## P1 範圍（session A）

- 側欄 Storyboard 和企劃頁按鈕改回打開分鏡格（反向 `56eb762`、`d4d667b` 的導向，canvas 留著但不在主流程）。
- Plans 看板：真實帳號可以在三欄之間拖曳（目前只有範例模式可以，`64fe7ec`）。
- 進度圈「2 of 1」：已核准超過目標時的顯示。
- 同一企劃重複出現兩張卡：查原因（11/30 還原資料或 Pick this 建第二個企劃）。
- 部署 team 站前先 `bash bin/beta-instance.sh backup team`。

## P2 範圍（session B）

只做 4–5 種指令，每種都能 Revert：
1. 對拍切（cut to the beat）
2. 去掉靜音／停頓
3. 加字幕
4. 刪掉或縮短某一段
5. 調換片段順序

做法：用 #57 的時間軸；對話送到後端，LLM 回傳固定格式的編輯指令（JSON），前端套用並存一個可回復的版本。特效（例如 color wheel 動畫）不做。

## Demo 5 分鐘流程（草稿，P3 定稿）

1. 0:00–0:40 問題：小店做短影音不知道拍什麼
2. 0:40–1:30 Find ideas → Research：找到表現超過平常的影片，Pick this
3. 1:30–2:30 Plans：**現場拆 shot list**，核准
4. 2:30–3:30 Storyboard：分鏡格，**現場重生 1 格**
5. 3:30–4:30 Video edit：素材已上傳，**現場打一句話改片**，Revert 一次
6. 4:30–5:00 匯出成品＋收尾

## 風險

- 現場網路和 cloudflared quick tunnel：網址重啟就會變；準備手機熱點，並考慮用 localhost 在 mini 上直接 demo。
- 11/30 14:26–14:30 team 站 6 個企劃被舊分頁蓋掉（原因未確認）：排練前大家關掉舊分頁，demo 前先 backup。
- team 密碼 11/30 出現在對話記錄裡，demo 後換掉。
