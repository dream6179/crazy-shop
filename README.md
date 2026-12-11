# 瘋狂商店 // POS-X (Crazy Store)

一款明亮系收銀結帳 Roguelike 牌組構築網頁遊戲。玩家扮演門市店長，透過挑選商品組合刷條碼、拖曳排列海報觸發連攜、應對經濟新聞與週期 Boss 考核，並善用「門市公休」博弈機制，將結帳倍率刷到突破天際。

- **線上遊玩網址**：`https://crazy-shop.x778888778.com/`
- **技術棧**：純原生 HTML5 / CSS3 / Vanilla JavaScript (ES Modules)，零框架、零打包工具（Zero-build），支援 PWA 與行動端橫向遊玩。

---

## 1. 專案目錄結構

```text
crazy-shop-main/
├── index.html              # 主畫面、三方塊收銀介面、所有彈窗與老闆鍵 ERP 偽裝層
├── manifest.json           # PWA 設定檔（強制橫向 orientation: landscape）
├── README.md               # 本專案技術與設計說明文件
├── icons/                  # PWA 與 Open Graph 分享縮圖 (192px / 512px)
├── css/
│   ├── theme.css           # 明亮系色票變數、按鈕系統與基礎動畫
│   ├── layout.css          # 100dvh 滿版排版（電腦與手機橫向統一結構）、直向遮罩
│   └── boss-mode.css       # 按 Esc 觸發的亮白企業 ERP 報表偽裝樣式
├── data/                   # 資料驅動（Data-Driven）設定檔
│   ├── config.json         # 核心數值、目標成長公式、卡包設定、6 種基礎牌型倍率
│   ├── cards_food.json     # 食物類商品卡池
│   ├── cards_drink.json    # 飲品類商品卡池
│   ├── cards_goods.json    # 日用商品類卡池
│   ├── cards_special.json  # 促銷消耗品（禮券/贈品）與限量萬能卡
│   ├── posters.json        # 29 張海報（含聯動複製、一刀流、透支、併購、營運執照）
│   ├── traits.json         # 商品詞條（玻璃/銀河/可回收/全分類等）與海報詞條（免佔格等）
│   ├── news_events.json    # 每 3 關一循環的經濟新聞（利多/利空）
│   ├── boss_rules.json     # 每第 3 關週期 Boss 考核規則（9 種）
│   └── holiday_perks.json  # 第 1、2 關「門市公休」福利池（11 種）
└── js/
    ├── loader.js           # 非同步載入所有 data/*.json 並建立查詢 Map
    ├── state.js            # 遊戲狀態機、動態上限計算、排班表生成、LocalStorage 讀寫
    ├── engine_combo.js     # 手牌組合（牌型）判定與全分類詞條解析
    ├── engine_poster.js    # 核心算分引擎（預覽/正式結算）與海報全生命週期鉤子
    ├── engine_market.js    # 利息/薪資結算、打烊商店鋪貨、開卡包、公休福利執行與兌現
    ├── ui_render.js        # DOM 渲染、Pointer Events 拖曳換位、彈窗與 Toast 提示
    ├── audio.js            # Web Audio API 程式合成音效（升調刷條碼、收銀機音效）
    └── main.js             # 進入點、事件綁定、遊戲流程控制、原生分享與老闆鍵
```

---

## 2. 核心遊戲循環與狀態機 (`state.phase`)

遊戲以 **3 關為一個檔期週期 (`periodLength: 3`)**，狀態流轉如下：

```text
[home] (首頁主選單)
  │
  ▼
[schedule] 3 關排班表 ──(第 1、2 關選擇「門市公休」)──▶ 領取公休福利，stage + 1，留在排班表
  │
  │ (照常開門營業 / 第 3 關 Boss 強制開門)
  ▼
[playing] 營業結帳中 ──(結帳次數歸零且未達標，無紓困海報)──▶ [gameover] (結算與分享)
  │
  │ (業績達標 / 觸發緊急紓困金)
  ▼
[clear] 下班結算（底薪 + 剩餘次數獎金 + 利息 + 零報廢 + Boss 年終獎 + 下期新聞預告）
  │
  ▼
[shop] 打烊批發商店（先一次兌現 pendingShopPerks 隊列，再進貨/開包/轉賣海報/銷毀卡片）
  │
  └──(前往下一班次排班，stage + 1)──▶ 回到 [schedule]
```

---

## 3. 核心系統設計邏輯

### A. 算分管線 (`js/engine_poster.js` -> `calculateCheckout`)
採「即時預覽 (`commit = false`)」與「正式結算 (`commit = true`)」共用同一套引擎的設計，確保預覽與實際結果一致：
1. **階段一（逐張手牌）**：由左至右掃描選中手牌，依序計算有效單價（受經濟新聞、Boss 降價、玻璃詞條影響）、雙面刃扣款連擊（支援透支額度）、銀河爆發、永久成長、贈品貼紙，並記錄本輪**碎裂 (`brokenUids`)** 與 **可回收 (`recycledUids`)** 的卡片。
2. **階段二（海報牆由左至右）**：跳過被 Boss 封印的海報；先執行海報自帶詞條，再執行本體或 `copy_left` / `copy_right` 複製效果（若複製對象也是複製海報或被封印，則安全跳過避免無窮迴圈）。
3. **階段三（全局修正）**：套用經濟新聞倍率與第 3 關 Boss 最終扣分（如「同業內卷」、「週期縮量重稅」）。

### B. 經典構築與規則防呆
- **一刀流核彈陣型**：裝備【一錘定音】（鎖定 `handsPerStage = 1`、補貨 `+2`）時，唯一的一刀同時滿足【一鼓作氣】(`handsPlayed === 0`) 與【全場結算】(`handsLeft === 1`)，搭配左右聯動複製看板可疊出 300 倍以上倍率。
  - *防呆機制*：裝備【一錘定音】時，若公休領到【加班衝刺券 (+1 結帳)】，`getStageLimits()` 會自動將其轉為 **+3 補貨次數**，避免打破 1 刀條件。
- **透支機制**：【企業信用透支卡】透過 `getMinMoney(state)` 與 `canAfford(state, cost)` 統一控管，商店採購、補貨收費與燒錢詞條皆共用此判定，且賣卡不會將負債歸零洗白。
- **玻璃與可回收優先序**：若同一張卡同時擁有「易碎玻璃」與「可回收」，結算時若判定摔破則直接永久移出 `masterDeck`，不再回手牌。

### C. 門市公休與福利隊列 (`pendingShopPerks`)
- 排班表在每檔期開始時預先骰出第 1、2 關的公休福利與第 3 關 Boss。
- 福利分為**即時/下班次戰力型**（如公關洗白重骰 Boss、現金槓桿、Boss 年終獎）與**商店爆發型**（半價、免費刷新、天降免佔海報等）。
- 玩家可選擇**連休兩關**直接硬扛第 3 關 Boss，期間累積的商店福利會存在 `state.pendingShopPerks` 陣列中，直到打贏 Boss 進入打烊商店時透過 `consumePendingShopPerks()` 一次引爆兌現。

### D. UI/UX 與跨裝置設計
- **統一版面邏輯**：電腦與手機橫向共用「頂部狀態列 → 上排圖示卡槽 → 中排三方塊收銀台 → 下排純手牌」結構；手機直向由 `.rotate-overlay` 提示轉橫。
- **海報拖曳與檢視**：海報牆使用 `Pointer Events` 實作跨裝置拖曳換位（位移 `> 8px` 判定為拖曳，輕點則開啟詳情與轉賣彈窗）。商店與開海報包彈窗內亦嵌入快捷海報列，滿格時可直接點選舊海報轉賣。
- **老闆鍵 (`Esc`)**：切換 `#boss-mode-overlay`（`z-index: 9999`）顯示亮白 ERP 盤點報表並強制靜音。

---

## 4. 給協作者與 AI 的開發指南

### 本地開發方式
因使用 ES Modules 與 `fetch()` 讀取 `./data/*.json`，**請勿直接雙擊 `index.html` 開啟**，需透過本機靜態伺服器執行：
```bash
npx serve .
# 或使用 VS Code Live Server 擴充套件開啟
```

### 如何擴充新內容
- **新增商品卡**：直接編輯 `data/cards_food.json` / `cards_drink.json` / `cards_goods.json`，無需改動 JS。
- **新增海報**：
  1. 在 `data/posters.json` 加入資料並定義新的 `effectType`。
  2. 若為結算型，在 `js/engine_poster.js` 的 `runPosterBody()` 加入對應 `case`。
  3. 若為被動規則型（如上限、折扣、透支），在 `js/state.js` 對應查詢函式中補上判定（務必加上 `isPosterActive(p, state)` 檢查 Boss 封印）。
  4. 若有動態累積數值，記得在 `createPosterInstance()` 與 `normalizeState()` 初始化 `p.runtime`。
- **新增 Boss 規則 / 公休福利**：分別編輯 `data/boss_rules.json` 或 `data/holiday_perks.json`，並於 `state.js` / `engine_poster.js` / `engine_market.js` / `main.js` 對應掛鉤點實作效果。

### 維護注意事項（重要不變量）
1. **存檔向下相容**：所有新增於 `state` 的欄位，都必須在 `js/state.js` 的 `normalizeState()` 中補齊預設值，避免舊玩家載入 `localStorage` (`crazy_store_posx_save_v2`) 時報錯。
2. **安全事件綁定**：`js/main.js` 統一使用 `bindClick(id, fn)` 綁定按鈕，修改 `index.html` ID 時請同步確認 `ui_render.js` 與 `main.js`。
3. **彈窗層級 (`z-index`)**：一般彈窗 `100` → 倉庫庫存 `#modal-deck` `120` → 海報/促銷詳情轉賣 `#modal-inspect` `140` → Toast `5000` → 直向遮罩 `9000` → 老闆鍵 `9999`。

---

## 5. 部署方式
本專案為純靜態網站，直接推送到 GitHub 並連結 **Cloudflare Pages**（Build command 留空，Output directory 設為根目錄 `/`）即可自動部署上線。
