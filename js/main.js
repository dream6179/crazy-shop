import { loadGameData } from './loader.js';
import { audio } from './audio.js';
import {
  createInitialState,
  startStageDeck,
  drawToHand,
  getOccupiedPosterSlots,
  saveState,
  loadState,
  clearSave
} from './state.js';
import { calculateCheckout } from './engine_poster.js';
import {
  calcRoundClearSalary,
  prepareNextPeriodNews,
  getPackPrice,
  initShopForEvening,
  generateShopSingles,
  generatePackChoices
} from './engine_market.js';
import {
  renderAll,
  renderShopModal,
  renderPackModal,
  renderDeckModal
} from './ui_render.js';

let db = null;
let state = null;
const uiState = {
  activePromoUid: null,
  currentPackChoices: [],
  bossMode: false
};

const showModal = id => document.getElementById(id).classList.remove('hidden');
const hideModal = id => document.getElementById(id).classList.add('hidden');

function syncUI() {
  saveState(state);
  renderAll(state, db, uiState, handlers);
}

// ================= 核心互動處理 =================
const handlers = {
  onCardClick(cardUid) {
    if (state.phase !== 'playing') return;

    // 若正處於「使用禮券/贈品」模式，將促銷卡套用到這張手牌上
    if (uiState.activePromoUid) {
      const promoIdx = state.promos.findIndex(p => p.uid === uiState.activePromoUid);
      const card = state.hand.find(c => c.uid === cardUid);
      if (promoIdx !== -1 && card) {
        const promo = state.promos[promoIdx];
        if (promo.type === 'voucher') {
          card.bonusPrice = (card.bonusPrice || 0) + promo.valueBonus;
        } else if (promo.type === 'gift') {
          card.attachedGift = { ...promo };
        }
        state.promos.splice(promoIdx, 1);
        uiState.activePromoUid = null;
        audio.playCashRegister();
        syncUI();
      }
      return;
    }

    // 一般選取／取消選取手牌（最多 5 張）
    const idx = state.selectedUids.indexOf(cardUid);
    if (idx !== -1) {
      state.selectedUids.splice(idx, 1);
      audio.playClick();
    } else if (state.selectedUids.length < db.config.maxSelect) {
      state.selectedUids.push(cardUid);
      audio.playScan(state.selectedUids.length);
    } else {
      audio.playError();
    }
    syncUI();
  },

  onTogglePromo(promoUid) {
    if (state.phase !== 'playing') return;
    uiState.activePromoUid = uiState.activePromoUid === promoUid ? null : promoUid;
    audio.playClick();
    syncUI();
  },

  onMovePoster(idx, dir) {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= state.posters.length) return;
    const temp = state.posters[idx];
    state.posters[idx] = state.posters[targetIdx];
    state.posters[targetIdx] = temp;
    audio.playClick();
    syncUI();
  },

  onSellPoster(idx, sellPrice) {
    state.posters.splice(idx, 1);
    state.money += sellPrice;
    audio.playCashRegister();
    syncUI();
  },

  onBuySingle(shopUid) {
    const item = state.shop.singles.find(s => s.uid === shopUid);
    if (!item || item.sold || state.money < item.price) return;

    if (item.kind === 'poster') {
      const isFree = item.data.traits?.some(t => t.effect === 'free_slot');
      if (!isFree && getOccupiedPosterSlots(state) >= db.config.maxPosterSlots) {
        audio.playError();
        alert('海報牆已滿！請先轉賣一張舊海報，或抽自帶「免佔格」詞條的海報。');
        return;
      }
      state.posters.push(item.data);
    } else if (item.kind === 'promo') {
      if (state.promos.length >= db.config.maxPromoSlots) {
        audio.playError();
        alert('促銷卡槽已滿（上限 3 張）！');
        return;
      }
      state.promos.push(item.data);
    } else if (item.kind === 'product') {
      state.masterDeck.push(item.data);
    }

    state.money -= item.price;
    item.sold = true;
    audio.playCashRegister();
    syncUI();
    renderShopModal(state, db, handlers);
  },

  onBuyPack(packType) {
    const cfg = db.config;
    const bought = state.shop.packBought[packType] || 0;
    const price = getPackPrice(packType, state, cfg);
    if (bought >= cfg.packs[packType].limitPerShop || state.money < price) return;

    state.money -= price;
    state.shop.packBought[packType] = bought + 1;
    uiState.currentPackChoices = generatePackChoices(packType, state, db);

    audio.playCashRegister();
    syncUI();
    renderShopModal(state, db, handlers);

    renderPackModal(packType, uiState.currentPackChoices, cfg, pickIdx => {
      const picked = uiState.currentPackChoices[pickIdx];
      if (!picked) return;

      if (picked.kind === 'poster') {
        const isFree = picked.item.traits?.some(t => t.effect === 'free_slot');
        if (!isFree && getOccupiedPosterSlots(state) >= cfg.maxPosterSlots) {
          audio.playError();
          alert('海報牆已滿（這張沒有免佔格詞條），請改選其他海報或放棄領取。');
          return;
        }
        state.posters.push(picked.item);
      } else {
        state.masterDeck.push(picked.item);
      }

      audio.playClear();
      hideModal('modal-pack');
      syncUI();
      renderShopModal(state, db, handlers);
    });
    showModal('modal-pack');
  }
};

// ================= 結帳與補貨動作 =================
function handleCheckout() {
  if (state.phase !== 'playing' || state.handsLeft <= 0 || state.selectedUids.length === 0) return;

  const selectedCards = state.hand.filter(c => state.selectedUids.includes(c.uid));
  const result = calculateCheckout(state, selectedCards, db.config, true);

  // 數字彈跳與音效回饋
  audio.playCashRegister();
  const chipsEl = document.getElementById('ui-calc-chips');
  const multEl = document.getElementById('ui-calc-mult');
  chipsEl.classList.remove('score-pop');
  multEl.classList.remove('score-pop');
  void chipsEl.offsetWidth;
  chipsEl.classList.add('score-pop');
  multEl.classList.add('score-pop');

  state.score += result.total;
  state.handsLeft -= 1;

  // 將打出的手牌清掉當輪贈品貼紙後送進棄牌堆
  const usedSet = new Set(state.selectedUids);
  const remainingHand = [];
  for (const c of state.hand) {
    if (usedSet.has(c.uid)) {
      c.attachedGift = null;
      state.discardPile.push(c);
    } else {
      remainingHand.push(c);
    }
  }
  state.hand = remainingHand;
  state.selectedUids = [];
  uiState.activePromoUid = null;

  // 判定達標、繼續抽牌或失敗
  if (state.score >= state.targetScore) {
    handleStageClear();
  } else if (state.handsLeft <= 0) {
    state.phase = 'gameover';
    document.getElementById('ui-gameover-summary').textContent =
      `本次營運止步於第 ${state.stage} 關（業績 $${state.score} / 目標 $${state.targetScore}）。`;
    audio.playError();
    syncUI();
    showModal('modal-gameover');
  } else {
    drawToHand(state, db.config.handSize);
    syncUI();
  }
}

function handleRestock() {
  if (state.phase !== 'playing' || state.discardsLeft <= 0 || state.selectedUids.length === 0) return;

  const discardSet = new Set(state.selectedUids);
  const keep = [];
  for (const c of state.hand) {
    if (discardSet.has(c.uid)) {
      c.attachedGift = null;
      state.discardPile.push(c);
    } else {
      keep.push(c);
    }
  }
  state.hand = keep;
  state.selectedUids = [];
  state.discardsLeft -= 1;
  uiState.activePromoUid = null;

  drawToHand(state, db.config.handSize);
  audio.playClick();
  syncUI();
}

function handleStageClear() {
  state.phase = 'clear';
  audio.playClear();

  const salary = calcRoundClearSalary(state, db.config);
  state.money += salary.total;

  const forecast = prepareNextPeriodNews(state, db);

  document.getElementById('ui-salary-breakdown').innerHTML = `
    <div style="display:flex;justify-content:space-between;"><span>本班次底薪</span><strong>+$${salary.base}</strong></div>
    <div style="display:flex;justify-content:space-between;"><span>剩餘結帳次數獎金 (${state.handsLeft} 次)</span><strong>+$${salary.handBonus}</strong></div>
    <div style="display:flex;justify-content:space-between;color:#10b981;"><span>營運準備金利息 (每 $5 給 $1，上限 $5)</span><strong>+$${salary.interest}</strong></div>
    <hr style="border:none;border-top:1px solid #e2e8f0;margin:4px 0;">
    <div style="display:flex;justify-content:space-between;font-size:1.1rem;"><span>總計入帳</span><strong style="color:#ea580c;">+$${salary.total}</strong></div>
  `;
  document.getElementById('ui-next-news-preview').textContent = forecast.previewText;

  syncUI();
  showModal('modal-round-clear');
}

// ================= 老闆鍵一鍵偽裝 =================
function toggleBossMode(force) {
  uiState.bossMode = typeof force === 'boolean' ? force : !uiState.bossMode;
  const overlay = document.getElementById('boss-mode-overlay');
  if (uiState.bossMode) {
    overlay.classList.remove('hidden');
    audio.setMuted(true);
    document.getElementById('btn-sound').textContent = '🔇';
  } else {
    overlay.classList.add('hidden');
  }
}

// ================= 按鈕綁定與初始化 =================
function bindEvents() {
  document.getElementById('btn-checkout').onclick = handleCheckout;
  document.getElementById('btn-restock').onclick = handleRestock;

  document.getElementById('btn-sort-cat').onclick = () => {
    const order = { food: 1, drink: 2, goods: 3, wildcard: 4 };
    state.hand.sort((a, b) => (order[a.category] || 9) - (order[b.category] || 9));
    audio.playClick();
    syncUI();
  };

  document.getElementById('btn-sort-price').onclick = () => {
    state.hand.sort((a, b) => (b.basePrice + b.bonusPrice) - (a.basePrice + a.bonusPrice));
    audio.playClick();
    syncUI();
  };

  document.getElementById('btn-view-deck').onclick = () => {
    renderDeckModal(state, db, false);
    showModal('modal-deck');
  };
  document.getElementById('btn-close-deck').onclick = () => hideModal('modal-deck');

  document.getElementById('btn-enter-shop').onclick = () => {
    hideModal('modal-round-clear');
    state.phase = 'shop';
    initShopForEvening(state, db);
    syncUI();
    renderShopModal(state, db, handlers);
    showModal('modal-shop');
  };

  document.getElementById('btn-shop-reroll').onclick = () => {
    if (state.money < state.shop.rerollCost) return;
    state.money -= state.shop.rerollCost;
    state.shop.rerollCost += 1;
    state.shop.singles = generateShopSingles(state, db);
    audio.playClick();
    syncUI();
    renderShopModal(state, db, handlers);
  };

  document.getElementById('btn-remove-card').onclick = () => {
    const cost = db.config.removeCardCost;
    if (state.shop.removeUsed || state.money < cost || state.masterDeck.length <= 5) return;
    renderDeckModal(state, db, true, cardUid => {
      const idx = state.masterDeck.findIndex(c => c.uid === cardUid);
      if (idx !== -1) {
        state.masterDeck.splice(idx, 1);
        state.money -= cost;
        state.shop.removeUsed = true;
        audio.playCashRegister();
        hideModal('modal-deck');
        syncUI();
        renderShopModal(state, db, handlers);
      }
    });
    showModal('modal-deck');
  };

  document.getElementById('btn-pack-skip').onclick = () => hideModal('modal-pack');

  document.getElementById('btn-next-stage').onclick = () => {
    hideModal('modal-shop');
    state.stage += 1;
    if (state.nextNews) {
      state.currentNews = state.nextNews;
      state.nextNews = null;
    }
    state.phase = 'playing';
    startStageDeck(state, db.config);
    audio.playClick();
    syncUI();
  };

  document.getElementById('btn-restart').onclick = () => {
    hideModal('modal-gameover');
    clearSave();
    state = createInitialState(db);
    syncUI();
  };

  document.getElementById('btn-sound').onclick = () => {
    const muted = audio.toggleMute();
    document.getElementById('btn-sound').textContent = muted ? '🔇' : '🔊';
  };

  document.getElementById('btn-rules').onclick = () => {
    alert(
      '【瘋狂商店 // POS-X 快速指南】\n\n' +
      '1. 挑選 1~5 張商品刷條碼湊組合：超值套餐（食+飲）、箱購大單（3同類）、活動特餐（食+贈品）、全店大禮包（食+飲+商+贈品）。\n' +
      '2. 禮券可永久提高商品底價；贈品貼在手牌上當輪生效。\n' +
      '3. 每存 $5 過關領 $1 利息（上限 $5）；每 3 關更換經濟新聞，買保險海報可降悲劇率。\n' +
      '4. 海報可按 ◀ ▶ 排陣型，將主力海報夾在「左右聯動看板」中間可觸發 3 重連擊！\n' +
      '5. 上班隨時按 Esc 可一鍵切換為亮白 ERP 盤點報表並靜音。'
    );
  };

  document.getElementById('btn-boss-key').onclick = () => toggleBossMode(true);
  document.getElementById('btn-exit-boss').onclick = () => toggleBossMode(false);
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') toggleBossMode();
  });
}

async function bootstrap() {
  try {
    db = await loadGameData();
    const saved = loadState();
    state = saved && saved.masterDeck ? saved : createInitialState(db);

    bindEvents();
    syncUI();

    // 若重整頁面時正好停在商店或結算畫面，自動把對應彈窗補回來
    if (state.phase === 'shop') {
      renderShopModal(state, db, handlers);
      showModal('modal-shop');
    } else if (state.phase === 'gameover') {
      showModal('modal-gameover');
    }
  } catch (err) {
    console.error(err);
    document.body.innerHTML = `
      <div style="padding:32px;font-family:sans-serif;max-width:600px;margin:auto;">
        <h2>⚠️ 無法載入遊戲設定檔</h2>
        <p style="margin-top:8px;color:#475569;">請透過本機開發伺服器（如 VS Code Live Server / <code>npx serve</code>）或部署到 Cloudflare Pages 開啟，勿直接雙擊 HTML 檔案。</p>
        <pre style="margin-top:12px;background:#f1f5f9;padding:12px;border-radius:8px;">${err.message}</pre>
      </div>
    `;
  }
}

bootstrap();
