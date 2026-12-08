import { loadGameData } from './loader.js';
import { audio } from './audio.js';
import {
  createInitialState,
  normalizeState,
  startStageDeck,
  drawToHand,
  getStageLimits,
  getOccupiedPosterSlots,
  canAfford,
  isPosterActive,
  ensurePeriodSchedule,
  markScheduleStageStatus,
  saveState,
  loadState,
  clearSave
} from './state.js';
import {
  calculateCheckout,
  runStageStartPosterHooks,
  runStageClearPosterHooks,
  onCardAddedToDeck,
  onPromoUsed
} from './engine_poster.js';
import {
  calcRoundClearSalary,
  prepareNextPeriodNews,
  getPackPrice,
  getSinglePrice,
  getRemoveCardCost,
  initShopForEvening,
  generateShopSingles,
  generatePackChoices,
  applyHolidayPerk
} from './engine_market.js';
import {
  renderAll,
  renderInfoModal,
  renderInspectModal,
  renderMiniPosterBar,
  renderScheduleModal,
  renderShopModal,
  renderPackModal,
  renderDeckModal,
  showToast
} from './ui_render.js';

const SETTINGS_KEY = 'crazy_store_posx_settings_v1';
const SHARE_URL = 'https://crazy-shop.x778888778.com/';

let db = null;
let state = null;
let settings = {
  soundEnabled: true,
  bossEscEnabled: true
};

const uiState = {
  view: 'home', // 'home' | 'game'
  activePromoUid: null,
  currentPackChoices: [],
  bossMode: false
};

const showModal = id => document.getElementById(id)?.classList.remove('hidden');
const hideModal = id => document.getElementById(id)?.classList.add('hidden');
const bindClick = (id, fn) => {
  const el = document.getElementById(id);
  if (el) el.onclick = fn;
};
const hideAllGameModals = () => {
  [
    'modal-info',
    'modal-inspect',
    'modal-schedule',
    'modal-round-clear',
    'modal-shop',
    'modal-pack',
    'modal-deck',
    'modal-gameover'
  ].forEach(hideModal);
};

// ================= 內置分享功能 =================
async function shareGame(mode = 'home') {
  let text = '我發現一款超毒的收銀結帳 Roguelike《瘋狂商店 // POS-X》，排海報陣型、連休兩關硬扛 Boss，來看看你能撐到第幾關！';

  if (mode === 'gameover' && state) {
    text = `我在《瘋狂商店 // POS-X》撐到了第 ${state.stage} 關（最終業績 $${state.score}）！海報倍率刷到停不下來，換你來挑戰：`;
  } else if (mode === 'ingame' && state) {
    text = `我正在《瘋狂商店 // POS-X》衝刺第 ${state.stage} 關（目前資金 $${state.money}，海報 ${state.posters?.length || 0} 張），快來一起刷爆條碼！`;
  }

  if (navigator.share) {
    try {
      await navigator.share({
        title: '瘋狂商店 // POS-X',
        text,
        url: SHARE_URL
      });
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }

  const fullText = `${text}\n${SHARE_URL}`;
  try {
    await navigator.clipboard.writeText(fullText);
    showToast('📋 已複製分享文案與連結，快貼給朋友吧！', 'good');
  } catch {
    prompt('請手動複製以下分享連結：', fullText);
  }
}

// ================= 系統設定讀寫 =================
function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) settings = { ...settings, ...JSON.parse(raw) };
  } catch (e) {
    console.warn('讀取設定失敗', e);
  }
  applySettingsToUI();
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (e) {
    console.warn('儲存設定失敗', e);
  }
}

function applySettingsToUI() {
  audio.setMuted(!settings.soundEnabled);
  const btnSound = document.getElementById('btn-sound');
  if (btnSound) btnSound.textContent = settings.soundEnabled ? '🔊' : '🔇';
  const optSound = document.getElementById('opt-sound');
  if (optSound) optSound.checked = settings.soundEnabled;
  const optBoss = document.getElementById('opt-boss-esc');
  if (optBoss) optBoss.checked = settings.bossEscEnabled;
}

// ================= 首頁與遊戲畫面切換 =================
function hasActiveSave() {
  const saved = loadState();
  return !!(saved && saved.masterDeck && saved.phase !== 'gameover');
}

function refreshHomeMenu() {
  const btnContinue = document.getElementById('btn-home-continue');
  const btnNew = document.getElementById('btn-home-new');
  const preview = document.getElementById('ui-save-preview');

  if (hasActiveSave()) {
    const saved = loadState();
    btnContinue?.classList.remove('hidden');
    if (preview) preview.textContent = `第 ${saved.stage} 關・資金 $${saved.money}・海報 ${saved.posters?.length || 0} 張`;
    if (btnNew) btnNew.className = 'btn-outline btn-lg menu-btn';
  } else {
    btnContinue?.classList.add('hidden');
    if (btnNew) btnNew.className = 'btn-primary btn-lg menu-btn';
  }
}

function showHomeScreen() {
  uiState.view = 'home';
  hideAllGameModals();
  document.getElementById('app')?.classList.add('hidden');
  document.getElementById('home-screen')?.classList.remove('hidden');
  refreshHomeMenu();
}

function openScheduleModal() {
  ensurePeriodSchedule(state, db);
  state.phase = 'schedule';
  syncUI();
  renderScheduleModal(state, db, handlers);
  showModal('modal-schedule');
}

function enterGameScreen(loadedState) {
  state = normalizeState(loadedState, db);
  uiState.view = 'game';
  uiState.activePromoUid = null;

  document.getElementById('home-screen')?.classList.add('hidden');
  document.getElementById('app')?.classList.remove('hidden');
  hideAllGameModals();

  if (state.phase === 'clear') {
    state.phase = 'shop';
    initShopForEvening(state, db);
  }

  syncUI();

  if (state.phase === 'schedule') {
    renderScheduleModal(state, db, handlers);
    showModal('modal-schedule');
  } else if (state.phase === 'shop') {
    renderShopModal(state, db, handlers);
    showModal('modal-shop');
  } else if (state.phase === 'gameover') {
    showModal('modal-gameover');
  }
}

function syncUI() {
  if (!state) return;
  saveState(state);
  renderAll(state, db, uiState, handlers);
}

// ================= 核心互動處理 =================
const handlers = {
  onScheduleStartStage() {
    if (state.phase !== 'schedule') return;
    hideModal('modal-schedule');

    const startNotices = runStageStartPosterHooks(state);
    state.phase = 'playing';
    startStageDeck(state, db.config, db);
    audio.playClick();
    syncUI();

    if (state.activeBossRule) {
      showToast(`🚨 進入 Boss 關：【${state.activeBossRule.name}】`, 'bad');
    } else if (startNotices.length > 0) {
      showToast(startNotices[0], 'info');
    } else if ((state.stageTempBuffs?.extraHands || 0) > 0 || (state.stageTempBuffs?.extraHandSize || 0) > 0) {
      showToast('⚡ 公休臨時戰力增益已在本班次生效！', 'good');
    }
  },

  onScheduleSkipStage() {
    if (state.phase !== 'schedule') return;
    const schedule = ensurePeriodSchedule(state, db);
    const current = schedule.stages.find(s => s.stageNum === state.stage);
    if (!current || current.isBoss) {
      audio.playError();
      showToast('🔒 週期考核 Boss 關不可公休！', 'bad');
      return;
    }

    markScheduleStageStatus(state, state.stage, 'skipped');
    const msg = applyHolidayPerk(current.perk, state, db);
    state.stage += 1;
    ensurePeriodSchedule(state, db);

    audio.playCashRegister();
    syncUI();
    renderScheduleModal(state, db, handlers);
    showToast(msg, 'good');
  },

  onMovePosterTo(fromIdx, toIdx) {
    if (fromIdx === toIdx) return;
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= state.posters.length || toIdx >= state.posters.length) return;
    const [moved] = state.posters.splice(fromIdx, 1);
    state.posters.splice(toIdx, 0, moved);
    audio.playClick();
    syncUI();
  },

  onInspectPoster(idx) {
    const poster = state.posters[idx];
    if (!poster) return;
    audio.playClick();
    renderInspectModal('poster', { poster, idx }, state, uiState, handlers);
    showModal('modal-inspect');
  },

  onInspectPromo(promoUid) {
    const promo = state.promos.find(p => p.uid === promoUid);
    if (!promo) return;
    audio.playClick();
    renderInspectModal('promo', { promo }, state, uiState, handlers);
    showModal('modal-inspect');
  },

  onTogglePromo(promoUid) {
    if (state.phase !== 'playing') return;
    uiState.activePromoUid = uiState.activePromoUid === promoUid ? null : promoUid;
    hideModal('modal-inspect');
    audio.playClick();
    syncUI();
    if (uiState.activePromoUid) {
      showToast('👇 請點選一張貨架手牌套用此促銷卡！', 'info');
    }
  },

  onSellPoster(idx, sellPrice) {
    state.posters.splice(idx, 1);
    state.money += sellPrice;
    hideModal('modal-inspect');
    audio.playCashRegister();
    syncUI();
    if (state.phase === 'shop') {
      renderShopModal(state, db, handlers);
      renderMiniPosterBar('pack-my-posters', state, handlers);
    }
  },

  onCardClick(cardUid) {
    if (state.phase !== 'playing') return;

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
        onPromoUsed(state);
        audio.playCashRegister();
        syncUI();
      }
      return;
    }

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

  onBuySingle(shopUid) {
    const item = state.shop.singles.find(s => s.uid === shopUid);
    if (!item || item.sold) return;
    const price = getSinglePrice(item, state);
    if (!canAfford(state, price)) return;

    if (item.kind === 'poster') {
      const isFree = item.data.traits?.some(t => t.effect === 'free_slot');
      if (!isFree && getOccupiedPosterSlots(state) >= db.config.maxPosterSlots) {
        audio.playError();
        showToast('海報牆已滿！請先點擊上方海報圖示轉賣騰出格位。', 'bad');
        return;
      }
      state.posters.push(item.data);
      if (item.data.effectType === 'free_first_reroll') {
        state.shop.freeRerollsLeft = (state.shop.freeRerollsLeft || 0) + 1;
      }
    } else if (item.kind === 'promo') {
      if (state.promos.length >= db.config.maxPromoSlots) {
        audio.playError();
        showToast('促銷卡槽已滿（上限 3 張）！', 'bad');
        return;
      }
      state.promos.push(item.data);
    } else if (item.kind === 'product') {
      state.masterDeck.push(item.data);
      onCardAddedToDeck(state);
    }

    state.money -= price;
    item.sold = true;
    audio.playCashRegister();
    syncUI();
    renderShopModal(state, db, handlers);
  },

  onBuyPack(packKey) {
    const cfg = db.config;
    const packCfg = cfg.packs[packKey];
    const bought = state.packPeriod?.bought?.[packKey] || 0;
    const price = getPackPrice(packKey, state, cfg);
    if (bought >= packCfg.limitPerPeriod || !canAfford(state, price)) return;

    state.money -= price;
    state.packPeriod.bought[packKey] = bought + 1;
    const { meta, choices } = generatePackChoices(packKey, state, db);
    uiState.currentPackChoices = choices;

    audio.playCashRegister();
    syncUI();
    renderShopModal(state, db, handlers);

    renderPackModal(meta, choices, pickIdx => {
      const picked = uiState.currentPackChoices[pickIdx];
      if (!picked) return;

      if (picked.kind === 'poster') {
        const isFree = picked.item.traits?.some(t => t.effect === 'free_slot');
        if (!isFree && getOccupiedPosterSlots(state) >= cfg.maxPosterSlots) {
          audio.playError();
          showToast('海報牆已滿！請先點擊上方舊海報轉賣騰出空間。', 'bad');
          return;
        }
        state.posters.push(picked.item);
        if (picked.item.effectType === 'free_first_reroll') {
          state.shop.freeRerollsLeft = (state.shop.freeRerollsLeft || 0) + 1;
        }
      } else {
        state.masterDeck.push(picked.item);
        onCardAddedToDeck(state);
      }

      audio.playClear();
      hideModal('modal-pack');
      syncUI();
      renderShopModal(state, db, handlers);
    });

    const packPosterWrap = document.getElementById('pack-my-posters-wrap');
    if (packPosterWrap) {
      if (meta.kind === 'poster') {
        packPosterWrap.classList.remove('hidden');
        renderMiniPosterBar('pack-my-posters', state, handlers);
      } else {
        packPosterWrap.classList.add('hidden');
      }
    }

    showModal('modal-pack');
  }
};

// ================= 結帳與補貨動作 =================
function handleCheckout() {
  if (state.phase !== 'playing' || state.handsLeft <= 0 || state.selectedUids.length === 0) return;

  const selectedCards = state.hand.filter(c => state.selectedUids.includes(c.uid));
  const result = calculateCheckout(state, selectedCards, db.config, true);

  audio.playCashRegister();
  const chipsEl = document.getElementById('ui-calc-chips');
  const multEl = document.getElementById('ui-calc-mult');
  if (chipsEl && multEl) {
    chipsEl.classList.remove('score-pop');
    multEl.classList.remove('score-pop');
    void chipsEl.offsetWidth;
    chipsEl.classList.add('score-pop');
    multEl.classList.add('score-pop');
  }

  state.score += result.total;
  state.handsPlayed = (state.handsPlayed || 0) + 1;
  state.handsLeft -= 1;

  const usedSet = new Set(state.selectedUids);
  const brokenSet = new Set(result.brokenUids || []);
  const recycledSet = new Set(result.recycledUids || []);

  if (brokenSet.size > 0) {
    state.masterDeck = state.masterDeck.filter(c => !brokenSet.has(c.uid));
  }

  const remainingHand = [];
  for (const c of state.hand) {
    if (usedSet.has(c.uid)) {
      c.attachedGift = null;
      if (brokenSet.has(c.uid)) {
        continue;
      } else if (recycledSet.has(c.uid)) {
        c.recycledThisStage = true;
        remainingHand.push(c);
      } else {
        state.discardPile.push(c);
      }
    } else {
      remainingHand.push(c);
    }
  }
  state.hand = remainingHand;
  state.selectedUids = [];
  uiState.activePromoUid = null;

  if (result.forceZeroScore) {
    showToast('⚠️ 一鼓作氣第 2 刀力竭，本筆得分歸 0！', 'bad');
  } else if (brokenSet.size > 0) {
    const breakLog = result.logs.find(l => l.includes('碎裂') || l.includes('摔破'));
    showToast(breakLog || `💥 有 ${brokenSet.size} 張易碎商品卡永久損毀！`, 'bad');
  } else if (result.mult >= 50) {
    showToast(`🔥 瘋狂結算！×${result.mult} 轟出 $${result.total}！`, 'good');
  } else if (recycledSet.size > 0) {
    showToast(`♻️ 可回收包裝發動，${recycledSet.size} 張商品直接回到手牌！`, 'good');
  }

  if (state.score >= state.targetScore) {
    handleStageClear();
  } else if (state.handsLeft <= 0) {
    const bailoutIdx = state.posters.findIndex(
      p =>
        isPosterActive(p, state) &&
        p.effectType === 'bailout_save' &&
        state.score >= state.targetScore * (p.minRatio || 0.25)
    );
    if (bailoutIdx !== -1) {
      const usedBailout = state.posters.splice(bailoutIdx, 1)[0];
      showToast(`🚑 觸發【${usedBailout.name}】強制過關並消耗此海報！`, 'good');
      handleStageClear(true);
      return;
    }

    state.phase = 'gameover';
    const summaryEl = document.getElementById('ui-gameover-summary');
    if (summaryEl) {
      summaryEl.textContent = `本次營運止步於第 ${state.stage} 關（業績 $${state.score} / 目標 $${state.targetScore}）。`;
    }
    audio.playError();
    syncUI();
    showModal('modal-gameover');
  } else {
    if (state.activeBossRule?.effect === 'discard_after_checkout' && state.hand.length > 0) {
      const count = state.activeBossRule.value || 1;
      for (let k = 0; k < count && state.hand.length > 0; k++) {
        const randIdx = Math.floor(Math.random() * state.hand.length);
        const victim = state.hand.splice(randIdx, 1)[0];
        victim.attachedGift = null;
        state.discardPile.push(victim);
        showToast(`👾 異象侵擾抽檢：強制移除了手牌【${victim.name}】！`, 'bad');
      }
    }

    const maxDraw =
      state.activeBossRule?.effect === 'fixed_draw' ? (state.activeBossRule.value || 3) : Infinity;
    drawToHand(state, getStageLimits(state, db.config).handSize, maxDraw);
    syncUI();
  }
}

function handleRestock() {
  if (state.phase !== 'playing' || state.discardsLeft <= 0 || state.selectedUids.length === 0) return;

  const restockCost =
    state.activeBossRule?.effect === 'restock_cost' ? (state.activeBossRule.value || 3) : 0;
  if (restockCost > 0) {
    if (!canAfford(state, restockCost)) {
      audio.playError();
      showToast(`🚧 過路收費不足 $${restockCost}，無法退貨換貨！`, 'bad');
      return;
    }
    state.money -= restockCost;
  }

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
  state.discardsUsed = (state.discardsUsed || 0) + 1;
  uiState.activePromoUid = null;

  const maxDraw =
    state.activeBossRule?.effect === 'fixed_draw' ? (state.activeBossRule.value || 3) : Infinity;
  drawToHand(state, getStageLimits(state, db.config).handSize, maxDraw);
  audio.playClick();
  syncUI();
}

function handleStageClear(viaBailout = false) {
  state.phase = 'clear';
  audio.playClear();

  const wasBossStage = !!state.activeBossRule;
  markScheduleStageStatus(state, state.stage, 'cleared');

  const salary = calcRoundClearSalary(state, db.config, wasBossStage);
  state.money += salary.total;

  if (wasBossStage) {
    state.bossBountyBonus = 0;
    state.doubleNextPerk = false;
  }

  state.activeBossRule = null;
  state.sealedPosterUid = null;
  state.dominantCategory = null;

  const clearNotices = runStageClearPosterHooks(state);
  if (clearNotices.length > 0 && !viaBailout) {
    showToast(clearNotices[0], 'info');
  }

  const forecast = prepareNextPeriodNews(state, db);

  const zeroRow = salary.zeroDiscardBonus > 0
    ? `<div style="display:flex;justify-content:space-between;color:#0284c7;"><span>♻️ 零報廢模範店獎金</span><strong>+$${salary.zeroDiscardBonus}</strong></div>`
    : '';
  const bountyRow = salary.bossBounty > 0
    ? `<div style="display:flex;justify-content:space-between;color:#d97706;"><span>🏆 公休懸賞・Boss 年終獎</span><strong>+$${salary.bossBounty}</strong></div>`
    : '';
  const bailoutRow = viaBailout
    ? `<div style="color:#d97706;font-size:0.84rem;font-weight:700;">🚑 本關已啟動總部緊急紓困保命過關</div>`
    : '';
  const bossClearRow = wasBossStage
    ? `<div style="color:#059669;font-size:0.84rem;font-weight:800;">👑 恭喜通過本週期 Boss 考核！</div>`
    : '';
  const pendingHint =
    (state.pendingShopPerks?.length || 0) > 0
      ? `<div style="color:#ea580c;font-size:0.84rem;font-weight:800;">🎁 進打烊商店將一次兌現 ${state.pendingShopPerks.length} 項囤積的公休福利！</div>`
      : '';

  const breakdownEl = document.getElementById('ui-salary-breakdown');
  if (breakdownEl) {
    breakdownEl.innerHTML = `
      ${bossClearRow}
      ${bailoutRow}
      ${pendingHint}
      <div style="display:flex;justify-content:space-between;"><span>本班次底薪</span><strong>+$${salary.base}</strong></div>
      <div style="display:flex;justify-content:space-between;"><span>剩餘結帳次數獎金 (${state.handsLeft} 次)</span><strong>+$${salary.handBonus}</strong></div>
      <div style="display:flex;justify-content:space-between;color:#10b981;"><span>營運準備金利息</span><strong>+$${salary.interest}</strong></div>
      ${zeroRow}
      ${bountyRow}
      <hr style="border:none;border-top:1px solid #e2e8f0;margin:4px 0;">
      <div style="display:flex;justify-content:space-between;font-size:1.1rem;"><span>總計入帳</span><strong style="color:#ea580c;">+$${salary.total}</strong></div>
    `;
  }
  const previewEl = document.getElementById('ui-next-news-preview');
  if (previewEl) previewEl.textContent = forecast.previewText;

  syncUI();
  showModal('modal-round-clear');
}

// ================= 老闆鍵一鍵偽裝 =================
function toggleBossMode(force) {
  uiState.bossMode = typeof force === 'boolean' ? force : !uiState.bossMode;
  const overlay = document.getElementById('boss-mode-overlay');
  if (!overlay) return;
  if (uiState.bossMode) {
    overlay.classList.remove('hidden');
    audio.setMuted(true);
    const btnSound = document.getElementById('btn-sound');
    if (btnSound) btnSound.textContent = '🔇';
  } else {
    overlay.classList.add('hidden');
    applySettingsToUI();
  }
}

// ================= 事件綁定 =================
function bindEvents() {
  bindClick('btn-home-continue', () => {
    const saved = loadState();
    if (!saved) return;
    audio.playClick();
    enterGameScreen(saved);
  });

  bindClick('btn-home-new', () => {
    if (hasActiveSave()) {
      const ok = confirm('偵測到進行中的門市進度，開始新遊戲將會覆蓋舊存檔，確定要重新開張嗎？');
      if (!ok) return;
    }
    audio.playCashRegister();
    clearSave();
    enterGameScreen(createInitialState(db));
  });

  bindClick('btn-home-tutorial', () => {
    audio.playClick();
    showModal('modal-tutorial');
  });

  bindClick('btn-home-settings', () => {
    audio.playClick();
    showModal('modal-settings');
  });

  bindClick('btn-home-share', () => {
    audio.playClick();
    shareGame('home');
  });

  bindClick('btn-game-share', () => {
    audio.playClick();
    shareGame('ingame');
  });

  bindClick('btn-gameover-share', () => {
    audio.playClick();
    shareGame('gameover');
  });

  bindClick('btn-close-tutorial', () => {
    audio.playClick();
    hideModal('modal-tutorial');
  });

  bindClick('btn-close-settings', () => {
    audio.playClick();
    hideModal('modal-settings');
  });

  bindClick('btn-open-news', () => {
    if (!state) return;
    audio.playClick();
    renderInfoModal('news', state, db);
    showModal('modal-info');
  });

  bindClick('btn-open-boss', () => {
    if (!state) return;
    audio.playClick();
    renderInfoModal('boss', state, db);
    showModal('modal-info');
  });

  bindClick('btn-close-info', () => {
    audio.playClick();
    hideModal('modal-info');
  });

  bindClick('btn-close-inspect', () => {
    audio.playClick();
    hideModal('modal-inspect');
  });

  const optSound = document.getElementById('opt-sound');
  if (optSound) {
    optSound.onchange = e => {
      settings.soundEnabled = e.target.checked;
      saveSettings();
      applySettingsToUI();
      if (settings.soundEnabled) audio.playClick();
    };
  }

  const optBoss = document.getElementById('opt-boss-esc');
  if (optBoss) {
    optBoss.onchange = e => {
      settings.bossEscEnabled = e.target.checked;
      saveSettings();
    };
  }

  bindClick('btn-settings-clear-save', () => {
    if (!confirm('確定要清除所有本機遊戲進度嗎？此操作無法復原。')) return;
    clearSave();
    state = null;
    audio.playClick();
    hideModal('modal-settings');
    showHomeScreen();
  });

  bindClick('btn-schedule-deck', () => {
    renderDeckModal(state, db, false);
    showModal('modal-deck');
  });

  bindClick('btn-schedule-home', () => {
    audio.playClick();
    showHomeScreen();
  });

  bindClick('btn-back-home', () => {
    audio.playClick();
    showHomeScreen();
  });

  bindClick('btn-rules', () => {
    audio.playClick();
    showModal('modal-tutorial');
  });

  bindClick('btn-game-settings', () => {
    audio.playClick();
    showModal('modal-settings');
  });

  bindClick('btn-sound', () => {
    settings.soundEnabled = !settings.soundEnabled;
    saveSettings();
    applySettingsToUI();
    if (settings.soundEnabled) audio.playClick();
  });

  bindClick('btn-checkout', handleCheckout);
  bindClick('btn-restock', handleRestock);

  bindClick('btn-sort-cat', () => {
    const order = { food: 1, drink: 2, goods: 3, wildcard: 4 };
    state.hand.sort((a, b) => (order[a.category] || 9) - (order[b.category] || 9));
    audio.playClick();
    syncUI();
  });

  bindClick('btn-sort-price', () => {
    state.hand.sort((a, b) => (b.basePrice + b.bonusPrice) - (a.basePrice + a.bonusPrice));
    audio.playClick();
    syncUI();
  });

  bindClick('btn-view-deck', () => {
    renderDeckModal(state, db, false);
    showModal('modal-deck');
  });
  bindClick('btn-close-deck', () => hideModal('modal-deck'));

  bindClick('btn-enter-shop', () => {
    hideModal('modal-round-clear');
    state.phase = 'shop';
    initShopForEvening(state, db);
    syncUI();
    renderShopModal(state, db, handlers);
    showModal('modal-shop');

    if ((state.shop.appliedPerksLog?.length || 0) > 0) {
      showToast(`🎉 已兌現 ${state.shop.appliedPerksLog.length} 項公休商店福利！`, 'good');
    }
  });

  bindClick('btn-shop-reroll', () => {
    const freeLeft = state.shop.freeRerollsLeft || 0;
    const cost = freeLeft > 0 ? 0 : state.shop.rerollCost;
    if (!canAfford(state, cost)) return;

    if (freeLeft > 0) {
      state.shop.freeRerollsLeft = freeLeft - 1;
    } else {
      state.money -= cost;
      state.shop.rerollCost += 1;
    }

    state.shop.singles = generateShopSingles(state, db);
    audio.playClick();
    syncUI();
    renderShopModal(state, db, handlers);
  });

  bindClick('btn-remove-card', () => {
    const cost = getRemoveCardCost(state, db.config);
    const removeLeft = state.shop.removeLeft ?? 0;
    if (removeLeft <= 0 || !canAfford(state, cost) || state.masterDeck.length <= 5) return;

    renderDeckModal(state, db, true, cardUid => {
      const idx = state.masterDeck.findIndex(c => c.uid === cardUid);
      if (idx !== -1) {
        state.masterDeck.splice(idx, 1);
        if ((state.shop.freeRemoveUses || 0) > 0) {
          state.shop.freeRemoveUses -= 1;
        } else {
          state.money -= cost;
        }
        state.shop.removeLeft = Math.max(0, (state.shop.removeLeft || 1) - 1);
        audio.playCashRegister();
        hideModal('modal-deck');
        syncUI();
        renderShopModal(state, db, handlers);
      }
    });
    showModal('modal-deck');
  });

  bindClick('btn-pack-skip', () => hideModal('modal-pack'));

  bindClick('btn-next-stage', () => {
    hideModal('modal-shop');
    state.stage += 1;
    if (state.nextNews) {
      state.currentNews = state.nextNews;
      state.nextNews = null;
    }
    audio.playClick();
    openScheduleModal();
  });

  bindClick('btn-restart', () => {
    hideModal('modal-gameover');
    clearSave();
    enterGameScreen(createInitialState(db));
  });

  bindClick('btn-gameover-home', () => {
    clearSave();
    state = null;
    showHomeScreen();
  });

  bindClick('btn-boss-key', () => toggleBossMode(true));
  bindClick('btn-exit-boss', () => toggleBossMode(false));
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && (settings.bossEscEnabled || uiState.bossMode)) {
      toggleBossMode();
    }
  });
}

async function bootstrap() {
  try {
    db = await loadGameData();
    loadSettings();
    bindEvents();
    showHomeScreen();
  } catch (err) {
    console.error(err);
    document.body.innerHTML = `
      <div style="padding:32px;font-family:sans-serif;max-width:600px;margin:auto;">
        <h2>⚠️ 遊戲初始化失敗</h2>
        <p style="margin-top:8px;color:#475569;">請確認所有設定檔已正確上傳，並透過本機伺服器或 Cloudflare Pages 開啟。</p>
        <pre style="margin-top:12px;background:#f1f5f9;padding:12px;border-radius:8px;">${err.message}</pre>
      </div>
    `;
  }
}

bootstrap();
