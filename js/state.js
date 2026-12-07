const SAVE_KEY = 'crazy_store_posx_save_v2';

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function calcStageTarget(config, stage) {
  const { base, growthRate } = config.stageTargetFormula;
  return Math.round((base * Math.pow(growthRate, stage - 1)) / 10) * 10;
}

// 建立一張實體商品卡（包含獨立永久加價、詞條與當輪贈品貼紙）
export function createCardInstance(template, traits = []) {
  return {
    uid: uid('card'),
    id: template.id,
    name: template.name,
    icon: template.icon,
    category: template.category,
    countsAs: template.countsAs ? [...template.countsAs] : [template.category],
    basePrice: template.basePrice,
    bonusPrice: 0,
    traits: traits.map(t => ({ ...t })),
    attachedGift: null
  };
}

// 建立一張實體海報（包含詞條與動態成長/倒數欄位 runtime）
export function createPosterInstance(template, traits = []) {
  const runtime = {};
  if (template.effectType === 'decay_mult') {
    runtime.currentMult = template.initialMult ?? 2.5;
  }
  if (template.effectType === 'scale_on_card_add' || template.effectType === 'eat_right_poster') {
    runtime.bonusMult = 0;
  }
  if (template.effectType === 'scale_on_promo_use') {
    runtime.bonusChips = 0;
  }

  return {
    uid: uid('poster'),
    ...template,
    traits: traits.map(t => ({ ...t })),
    runtime
  };
}

// ================= 動態營運規則查詢（匯總所有被動海報） =================

export function getMinMoney(state) {
  let debt = 0;
  for (const p of state.posters || []) {
    if (p.effectType === 'overdraft') {
      debt += p.debtLimit || 20;
    }
  }
  return -debt;
}

export function canAfford(state, cost) {
  return (state.money - cost) >= getMinMoney(state);
}

export function getStageLimits(state, cfg) {
  let handSize = cfg.handSize;
  let discards = cfg.discardsPerStage;
  let lockOneHand = false;

  for (const p of state.posters || []) {
    if (p.effectType === 'hand_size_bonus') {
      handSize += p.value || 1;
    } else if (p.effectType === 'discard_bonus') {
      discards += p.value || 1;
    } else if (p.effectType === 'lock_one_hand') {
      lockOneHand = true;
      discards += p.discardBonus || 2;
    }
  }

  return {
    handSize,
    handsPerStage: lockOneHand ? 1 : cfg.handsPerStage,
    discardsPerStage: discards,
    lockOneHand
  };
}

export function getShopDiscountRate(state) {
  let rate = 0;
  for (const p of state.posters || []) {
    if (p.effectType === 'shop_discount') {
      rate += p.discountRate || 0.2;
    }
  }
  return Math.min(0.6, Number(rate.toFixed(2)));
}

export function getDiscountedPrice(rawPrice, state) {
  const rate = getShopDiscountRate(state);
  if (rate <= 0) return rawPrice;
  return Math.max(1, Math.round(rawPrice * (1 - rate)));
}

export function getShopExtraSlots(state) {
  let extra = 0;
  for (const p of state.posters || []) {
    if (p.effectType === 'shop_extra_slot') {
      extra += p.value || 1;
    }
  }
  return extra;
}

export function hasFreeFirstReroll(state) {
  return (state.posters || []).some(p => p.effectType === 'free_first_reroll');
}

export function getInterestMultiplier(state) {
  let mul = 1;
  for (const p of state.posters || []) {
    if (p.effectType === 'interest_boost') {
      mul *= p.interestMul || 2;
    }
  }
  return mul;
}

// ================= 狀態初始化與舊存檔自動相容 =================

export function normalizeState(state, db) {
  if (!state) return null;
  if (typeof state.handsPlayed !== 'number') state.handsPlayed = 0;
  if (typeof state.discardsUsed !== 'number') state.discardsUsed = 0;
  if (!Array.isArray(state.posters)) state.posters = [];

  for (const p of state.posters) {
    if (!p.runtime) p.runtime = {};
    if (p.effectType === 'decay_mult' && typeof p.runtime.currentMult !== 'number') {
      p.runtime.currentMult = p.initialMult ?? 2.5;
    }
    if (
      (p.effectType === 'scale_on_card_add' || p.effectType === 'eat_right_poster') &&
      typeof p.runtime.bonusMult !== 'number'
    ) {
      p.runtime.bonusMult = 0;
    }
    if (p.effectType === 'scale_on_promo_use' && typeof p.runtime.bonusChips !== 'number') {
      p.runtime.bonusChips = 0;
    }
  }

  if (state.shop && typeof state.shop.freeRerollAvailable !== 'boolean') {
    state.shop.freeRerollAvailable = false;
  }
  return state;
}

export function createInitialState(db) {
  const cfg = db.config;
  const masterDeck = [];

  for (const prod of db.allProducts) {
    const count = prod.starterCount || 0;
    for (let i = 0; i < count; i++) {
      masterDeck.push(createCardInstance(prod));
    }
  }

  const openingNews = db.news.find(n => n.id === 'news_opening') || db.news[0];

  const state = {
    stage: 1,
    money: cfg.initialMoney,
    score: 0,
    targetScore: calcStageTarget(cfg, 1),
    handsLeft: cfg.handsPerStage,
    handsPlayed: 0,
    discardsLeft: cfg.discardsPerStage,
    discardsUsed: 0,

    // 牌庫與手牌
    masterDeck,
    drawPile: [],
    hand: [],
    discardPile: [],
    selectedUids: [],

    // 海報牆與促銷消耗品
    posters: [],
    promos: [
      { uid: uid('promo'), ...db.special.promos[0] },
      { uid: uid('promo'), ...db.special.promos[2] }
    ],

    // 每 3 關一循環的市場檔期與預告
    currentNews: { ...openingNews },
    nextNews: null,

    // 商店狀態（每晚重置）
    shop: {
      singles: [],
      rerollCost: cfg.rerollBaseCost,
      freeRerollAvailable: false,
      removeUsed: false
    },

    phase: 'playing' // 'playing' | 'clear' | 'shop' | 'gameover'
  };

  startStageDeck(state, cfg);
  return state;
}

// 開始新關卡時重置牌庫、當輪贈品貼紙與動態回合限制
export function startStageDeck(state, cfg) {
  const limits = getStageLimits(state, cfg);
  state.score = 0;
  state.targetScore = calcStageTarget(cfg, state.stage);
  state.handsLeft = limits.handsPerStage;
  state.handsPlayed = 0;
  state.discardsLeft = limits.discardsPerStage;
  state.discardsUsed = 0;
  state.selectedUids = [];

  state.masterDeck.forEach(c => { c.attachedGift = null; });
  state.drawPile = shuffle(state.masterDeck);
  state.discardPile = [];
  state.hand = [];
  drawToHand(state, limits.handSize);
}

export function drawToHand(state, handSize) {
  while (state.hand.length < handSize) {
    if (state.drawPile.length === 0) {
      if (state.discardPile.length === 0) break;
      state.drawPile = shuffle(state.discardPile);
      state.discardPile = [];
    }
    state.hand.push(state.drawPile.pop());
  }
}

// 計算目前佔用幾格海報位（排除「免佔格」詞條）
export function getOccupiedPosterSlots(state) {
  return state.posters.filter(
    p => !p.traits?.some(t => t.effect === 'free_slot')
  ).length;
}

// 計算目前持有幾張萬能卡（全場上限 2 張）
export function getWildcardCount(state, wildcardId = 'wild_all_in_one') {
  return state.masterDeck.filter(c => c.id === wildcardId).length;
}

// 計算當前的悲劇新聞發生率（扣除保險海報與公關詞條）
export function calcTragedyChance(state, cfg) {
  let reduction = 0;
  for (const p of state.posters) {
    if (p.riskReduction) reduction += p.riskReduction;
    for (const t of p.traits || []) {
      if (t.effect === 'risk_reduction') reduction += t.value;
    }
  }
  return Math.max(cfg.minTragedyChance, Number((cfg.baseTragedyChance - reduction).toFixed(2)));
}

export function saveState(state) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(state));
  } catch (e) {
    console.warn('存檔失敗：', e);
  }
}

export function loadState() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

export function clearSave() {
  localStorage.removeItem(SAVE_KEY);
}
