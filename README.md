# 十六張

原創的台灣 16 張麻將即時多人網頁遊戲。目標與任務拆分見 [docs/goal.md](docs/goal.md),台數表見 [docs/tai-table.md](docs/tai-table.md)。

## 結構

| 路徑 | 內容 |
|---|---|
| `packages/rules` | 純函式規則:牌、胡牌判定、狀態機、算台、電腦對手 |
| `packages/protocol` | 連線協定型別與執行期驗證 |
| `apps/server` | Node.js + Socket.IO 權威伺服器 |
| `apps/web` | React + Three.js 前端 |

## 開發

```bash
pnpm install
```

```bash
pnpm dev:server
```

```bash
pnpm dev:web
```

前端開發伺服器在 <http://localhost:5173>,會把 `/api` 與 `/socket.io` 轉給 3001 埠的伺服器。

## 測試

```bash
pnpm test
```

```bash
pnpm typecheck
```

端對端測試(真瀏覽器 + 真伺服器:單人練習含重整、四個瀏覽器同桌、斷網 10 秒):

```bash
pnpm e2e
```

壓力測試(100 桌同時):

```bash
pnpm stress
```

驗收狀態見 [docs/acceptance.md](docs/acceptance.md)。

## 正式執行

```bash
pnpm build
```

```bash
PORT=3001 DATABASE_URL=postgres://user:pass@localhost/mahjong pnpm start
```

伺服器會一併供應 `apps/web/dist`。沒有設定 `DATABASE_URL` 時使用記憶體儲存(重啟即消失)。反向代理設定範例在 `deploy/Caddyfile`。

## 部署到一台主機(Docker)

需要一台有對外 80/443 埠的主機,以及一個已指向它的網域。在 `deploy/` 目錄執行:

```bash
DOMAIN=mj.example.com POSTGRES_PASSWORD=請換成自己的密碼 docker compose up -d --build
```

Caddy 會自動申請 HTTPS 憑證。部署後可用端對端測試驗證正式網址:

```bash
E2E_URL=https://mj.example.com node e2e/run.cjs
```

## 單機版(GitHub Pages)

`.github/workflows/pages.yml` 會在每次推送到 `main` 時,以 `VITE_STATIC=1` 打包並發佈到 GitHub Pages:
<https://as880074.github.io/mahjong16/>

單機版的規則引擎與三家電腦直接在瀏覽器裡執行(`apps/web/src/game/localTransport.ts`),不需要伺服器。
GitHub Pages 只能放靜態檔,所以這個版本**只有單人練習**;朋友同桌仍需要用上面的方式部署 `apps/server`。
本機也可以在網址後加 `?local=1` 試單機模式。

## 電腦垃圾話

電腦對手有四種原創個性(嗆聲老闆、碎念阿姨、理論派、緊張新手),依名字固定分配。吃碰槓、胡牌、放槍、流局、
你想太久時會講話:畫面出現對話泡泡,同時播放該句的語音(`apps/web/src/game/banter.ts`)。
牌桌右上角的對話按鈕可以關掉;靜音時只顯示泡泡不出聲。

語音檔在 `apps/web/public/voice/`(149 句,約 2.4 MB),是用 Gemini 語音合成預先產生的,遊戲執行時不會連到 Gemini,
也不依賴裝置有沒有中文語音。台詞改過之後要重新產生(只會重做改過的句子,需要 Gemini API 金鑰,用法見程式開頭說明):

```bash
pnpm exec tsx tools/dump-banter.ts > /tmp/banter.json
python3 tools/gen-voices-gemini.py /tmp/banter.json apps/web/public/voice --asr <SenseVoice 模型目錄>
```

不用金鑰的替代做法是 `tools/gen-voices.py`(開源模型 Kokoro-82M,Apache-2.0),音色會不同。

測試會檢查每句台詞都有對應的語音檔。

## 安裝成 App(PWA)

- **Android(Chrome)**:進大廳會跳出安裝視窗,按「安裝」即可。
- **iPhone / iPad**:用 Safari 開啟,安裝視窗會用圖示教你點「分享」→「加入主畫面」(iOS 不允許網頁觸發安裝)。
- LINE、FB 的內建瀏覽器不能安裝:LINE 可一鍵改用手機瀏覽器開啟,其他則提供複製網址。
- 按過「先不要」後 7 天內不再自動跳出,仍可從大廳的「安裝」打開;桌機與點房間連結進來時不會跳。

單機版安裝後可完全離線遊玩(首次開啟後約需幾秒在背景存好 149 句語音)。多人版安裝後仍需要網路。

- `apps/web/public/manifest.webmanifest`:名稱、圖示、全螢幕、橫向。圖示由 `node tools/gen-icons.cjs` 產生。
- `apps/web/pwa/`:離線快取。打包時依檔案內容自動算版本,不用手動改版號。
- 改版流程:新版在背景下載,大廳出現「更新」按鈕才切換,不會打斷進行中的牌局。
- 測試:`pnpm e2e:pwa`(安裝條件、關掉伺服器後離線打完一局、改版更新、各平台引導)。
