# 任務遊戲盒

把任務放進轉盤、抽卡、戳格子、一番賞、骰子、老虎機和大富翁，抽出今天要做的事。首頁上方是「許願池」，可以寫下想做或想嘗試的事。這是可以安裝到 iPhone 主畫面的網頁 App（PWA）。

## 網址

https://zxvr00-qqtt.github.io/GA-box-0319/

第一次上線後，如果打開是空白或 404，到 GitHub 專案的 **Settings → Pages**，Source 選 **GitHub Actions**，再等 1–2 分鐘。

## 加到 iPhone 主畫面

1. 用 **Safari** 打開上面的網址（其他瀏覽器無法加入主畫面）。
2. 點分享按鈕（方塊加向上箭頭）。
3. 選「加入主畫面」，再按加入。
4. 以後從桌面圖示打開，會是全螢幕，看起來跟 App 一樣，也能離線使用。

若畫面或遊戲程式有更新，頂部會出現「有新版本，點此更新」，點一下即可。

## 三位玩家：GREACE、MARISA 和 LISA（v45 加入）

登入畫面只有一個入口（D 或 mitive），由輸入的 PIN 決定是誰：GREACE、MARISA 或 LISA。App 會在原本顯示「mitive」的地方顯示玩家名字。

- 題庫、遊戲設定、一番賞設定都是每位玩家各一份，D 可以分別設定。
- D 在「題庫管理」、「遊戲設定」、一番賞設定、許願池（以及首頁）最上面用 **GREACE / MARISA / LISA** 開關選擇現在設定的是誰。自動同步只會寫入選到的那位玩家的內容，版本與衝突檢查也各自獨立。
- 許願池也是每位玩家一份，存在雲端。玩家只看得到、也只管得到自己的願望；D 用開關看每一位的。
- 玩家的手機打開 App 時會取得自己的題庫；題庫更新後重新打開或按「更新題庫」就會拿到。

## 對方怎麼更新題庫

D 改完並同步到雲端後：

1. 打開 App（連上網路）。
2. 如果有新版本，首頁的「更新題庫」旁會出現標記。
3. 點「更新題庫」，確認後就會用線上最新題庫覆蓋這台裝置的題庫與遊戲設定。抽獎紀錄會保留。玩家打開 App 時，若線上較新，也會自動套用。

發布後立刻生效（內容存在 Cloudflare D1，不經過 GitHub Pages）。

## 主人怎麼改題庫

用 D 的 PIN 登入後，先用開關選好要設定的玩家，直接改題庫或遊戲設定即可，儲存後會自動同步到雲端。頂部會顯示「同步中…」或「已同步」。

登入由伺服器檢查 PIN，成功後裝置只保存登入憑證，不保存 PIN，也不需要 GitHub 權杖。登入失效時，頂部會顯示「登入已失效，點此輸入 PIN」，本機的修改會留著。若同步失敗，頂部會顯示「同步失敗，點此重試」。

若線上已有較新版本（例如另一台裝置先改過），同步前會先問要不要覆蓋。

要重新下載線上題庫，到任一遊戲的「遊戲設定」按「重新下載題庫」，會套用目前選中的那位玩家的內容。

## 私聊

- 首頁的「私聊」進入。D 可以分別和 GREACE、MARISA 聊；GREACE 和 MARISA 各自只看得到自己和 D 的對話（伺服器端檢查，看別人的會回 403）。
- 訊息即時送達：每個對話一個 Cloudflare Durable Object（WebSocket，休眠模式），訊息存在 D1 的 `chat_messages`，往上滑可載入更早的訊息；已讀記在 `chat_reads`。
- 新訊息提醒：在聊天畫面右上角的鈴鐺打開（預設關閉，每個人、每台裝置各自設定）。App 不在前景時，Worker 用 Web Push 通知「你有新訊息」，不會顯示內容；點通知直接打開聊天。
- iPhone 需要 iOS 16.4 以上，而且要先用 Safari「分享 → 加入主畫面」，從主畫面打開 App 才能開通知。
- VAPID 金鑰存在 Worker secret（`VAPID_PRIVATE_JWK`、`VAPID_PUBLIC`），訂閱存在 D1 的 `push_subs`。
- iPhone 鍵盤打開時，輸入列會貼著鍵盤（`js/chat-keyboard.js` 依 visualViewport 定位）；輸入框字級 16px，避免 iOS 自動放大。

## 聊天：照片、影片、語音、位置（v34）

輸入列只有四個功能：

- **相機**（輸入框右邊）：直接拍照或錄影後送出（`<input type="file" accept="image/*,video/*" capture>`）。
- **麥克風**（最右邊）：按住錄音、放開送出，往左滑取消；做出來的是可以播放的語音泡泡，會顯示長度。一有文字，麥克風就換成「送出」。
- **＋**（輸入框左邊）：打開底部選單，「媒體」從相簿挑照片或影片（可多選），「位置」傳位置。
- **位置是純發送**：只有在聊天裡按下「位置」那一下，才用 `getCurrentPosition` 取一次，送出一張位置卡片（座標、精確度、時間），點下去開 Apple 地圖或 Google 地圖。沒有 `watchPosition`、沒有背景追蹤、不會自動傳。

細節：

- 照片在手機端先縮到最長邊 1600px 再轉 JPEG（順便去掉 EXIF 裡的 GPS）；語音上限 20MB。
- **影片（v35）先在手機上壓縮再傳**，像 Teams：短邊 540（保持比例和方向）、H.264 約 1.1 Mbps、AAC，MP4，兩分鐘大約 18MB，伺服器上限 25MB。最長 2 分鐘，超過會提示「錄影最長 2 分鐘」。壓縮時有「壓縮中 xx%」和取消鍵。
  - 做法（`js/video-compress.js`）：優先用 WebCodecs（`VideoEncoder`），影片在背景用 `<video>`＋`requestVideoFrameCallback` 取畫面（起始 2 倍速，掉格就自動放慢），原片的 AAC 聲音直接複製（自帶的小 MP4 讀取器），用 `js/vendor/mp4-muxer.mjs`（MIT）封成 MP4；沒有 WebCodecs 就退到 canvas `captureStream` + `MediaRecorder`（即時，兩分鐘要兩分鐘）；兩個都不行時，原檔 20MB 以下直接傳，否則請她錄短一點。
  - 本來就是 540p 以下、碼率 1.5 Mbps 以下的 mp4/mov 不重壓。
- 檔案放在 Cloudflare R2 的 `game-hub-media`（Worker 綁定名稱 `MEDIA`），key 是 `chat/{對話}/{訊息 id}`。只有這個對話的兩個人（帶登入 token）才讀得到，App 用 `Authorization` 標頭抓檔案再轉成 blob 顯示，網址裡不放 token。
- 訊息列表和舊版看到的預覽文字是「[照片]」「[影片]」「[語音]」「[位置]」；推播仍然只寫「你有新訊息」。
- 位置卡片存在 `chat_messages.meta`（只有那一次按下去的座標），沒有任何位置歷史表。

### 位置的詢問與紀錄

- GREACE、MARISA 登入後，App 會先問一次：「要開啟『位置』功能嗎？」說明位置只在她按「位置」時取一次。選「允許」才會觸發系統的定位權限（只問權限，座標丟掉、不送出）；選「不允許」就不碰系統權限。每台裝置只問一次，之後可以在聊天右上角鈴鐺的「位置 → 重新選擇」改。
- 她的選擇（允許／不允許）、系統那邊的定位權限（已允許／已拒絕…）、時間、裝置，記在 D1 的 `location_consent`（目前狀態）和 `location_consent_log`（歷史，每人最多 100 筆）。
- D 在首頁的「位置權限紀錄」（`#/location`）看得到兩位的選擇和歷史。**D 看不到即時位置**：App 從來不追蹤，D 只看得到她們自己在聊天按「位置」送出的那幾張卡片。
- iOS 的網頁分不出「允許一次」和「使用 App 期間」，所以只記「已允許／已拒絕」。

## 背景圖（v36）

每個人（D、GREACE、MARISA）可以從首頁的「背景圖」，或聊天右上角鈴鐺裡的「背景圖 → 設定」，從相簿選一張當自己的背景。只套用在登入後的畫面（首頁、遊戲、聊天）；登入畫面還是原來的深色背景。

- 照片在手機上先縮到最長邊 1600px 再轉 JPEG（會去掉 EXIF）。可以調暗度（預設 40%）和一點模糊，讓字和按鈕還看得清楚。
- 圖片和暗度、模糊存在 Cloudflare R2（`wallpaper/{身份}`），只有本人用登入 token 讀得到。刪掉主畫面 App 再加回來，背景還在。裝置上會用 Cache API 記住，離線或剛打開時可以立刻顯示。
- 「恢復預設」會刪掉雲端那張圖，回到原來的漸層背景。

聊天室可以另外選一張「聊天背景」（v37，存在 `wallpaper-chat/{身份}`）。還沒選的話，聊天室會用 App 背景。聊天右上角鈴鐺的「聊天背景 → 設定」打開聊天這張；首頁的「背景圖」和同一個選單裡的「App 背景 / 聊天背景」切換，兩處都能改。聊天背景的「恢復預設」只拿掉聊天那張，聊天室改回用 App 背景。

選完照片後（或之後按「調整位置／縮放」）可以自己縮放和移動位置（v38）。縮放是相對「填滿畫面」的倍數（1 = 以前的 cover），也可以縮小到看到整張照片；多出來的區域用同一張圖的模糊放大當底。位置用照片上的焦點（fx、fy）存在 R2 metadata，跟暗度、模糊一起，PATCH 設定不必重傳圖片。不同螢幕大小看起來會對齊同一個焦點。

## 連線對戰（骰鐘吹牛、比大小）

- 兩支手機對戰：D 對 GREACE、D 對 MARISA（GREACE 和 MARISA 不會互打）。從聊天輸入列左邊的 🎲，或骰子遊戲裡的「🎲 連線對戰」發起；邀請會變成聊天室裡的卡片，對方點「加入」再按接受。原本一支手機輪流玩的模式還在。
- 伺服器說了算：每一對一個 `GameRoom` Durable Object（`worker/game.js`），由它擲骰、檢查輪到誰和喊法、判定輸贏。每支手機只收到自己的骰子，開之前收不到對方的。
- 吹牛規則和處罰題庫照 D 給那位玩家的遊戲設定（1 點萬用、齋、開局最少個數、處罰題庫）；比大小用 D 的「牌型優先／1 豹通殺」，輸家從骰子的題庫抽處罰。結果會在聊天室留一行，例如「🎲 吹牛：D 輸了」。
- 邀請 10 分鐘沒回應會失效；一局 30 分鐘沒人動作就結束。重新整理或斷線後再打開，會接著同一局。

## 重新部署 Worker 要注意

- 上傳的模組：`worker/index.js`、`worker/chat.js`、`worker/consent.js`、`worker/game.js`（把 `../js/` 的 import 改成 `./`），加上 `js/liar-dice.js`、`js/dice-duel.js`、`js/chat.js`（開放聊天的玩家名單只在這裡；Worker 的 chat.js 同名，上傳時改名）。
- metadata 用 `keep_bindings: ['secret_text']` 保留所有 secret，綁定列出 `DB`（D1）、`CHAT`（ChatRoom）、`GAME`（GameRoom）、`MEDIA`（R2 bucket `game-hub-media`）。
- Durable Object migration 已經做到 `v2`（v1 = ChatRoom，v2 = GameRoom），之後一般部署不要再帶 migrations；新增類別才用 `old_tag: 'v2'`。
- D1 的 v34 migration（`worker/migrations/0003_media_location.sql`）已經套用過，不要重跑。
- 不要換 `TOKEN_KEY`（會讓大家都要重新登入）。

## 雲端（Cloudflare Worker + D1）

Worker `game-hub-api`（程式碼在 `worker/index.js`）綁定 D1 資料庫 `game-hub`。PIN 與簽章金鑰都放在 Worker 的 secret（`D_PIN`、`GREACE_PIN`、`MARISA_PIN`、`LISA_PIN`、`TOKEN_KEY`），不在程式碼裡。

| 路徑 | 說明 |
| --- | --- |
| `POST /login` | 以 `{role, pin}` 登入，回傳簽章憑證（有效 120 天；PIN 換掉後舊憑證失效） |
| `GET /content?player=ID` | 讀取該玩家的內容（D 或該玩家本人） |
| `PUT /content?player=ID` | D 發布該玩家的內容；伺服器遞增版本與發布時間 |
| `GET /wishes[?player=ID\|all]` | 玩家只能讀自己的；D 可讀任一位或全部 |
| `POST /wishes`、`PATCH /wishes/:id`、`DELETE /wishes/:id` | 新增（以 id 去重）、標記已實現（只有 D）、刪除（D 或作者） |
| `GET /content`（不帶資格） | 舊版用戶端相容，回傳凍結的舊內容 |

錯誤 PIN 有次數限制（每個 IP 10 分鐘 5 次，全域每小時 30 次）。Worker 連不上時，已登入的裝置會退回隨網站附上的 `content.json`。

## 本機預覽

在專案資料夾執行：

```bash
python3 -m http.server 8765
```

然後用瀏覽器打開 http://127.0.0.1:8765/ 。
