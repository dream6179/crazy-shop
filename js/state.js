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

export function createCardInstance(template, traits = []) {
  return {
    uid: uid('card'),
    id: template.id,
    name: template.name,
    icon: template.icon,
    category: template.category,
    rarity: template.rarity || 'common',
    countsAs: template.countsAs ? [...template.countsAs] : [template.category],
    basePrice: template.basePrice,
    bonusPrice: 0,
    traits: traits.map(t => ({ ...t })),
    attachedGift: null,
    recycledThisStage: false
  };
}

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

// ================= 海報封印檢核與動態營運規則查詢 =================

export function isPosterActive(poster, state) {
  if (!poster) return false;
  if (state?.activeBossRule && state.sealedPosterUid && poster.uid === state.sealedPosterUid) {
    return false;
  }
  return true;
}

export function getMinMoney(state) {
  let debt = 0;
  for (const p of state.posters || []) {
    if (!isPosterActive(p, state)) continue;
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
  const temp = state.stageTempBuffs || {};
  let handSize = cfg.handSize + (temp.extraHandSize || 0);
  let discards = cfg.discardsPerStage;
  let hands = cfg.handsPerStage;
  let lockOneHand = false;

  for (const p of state.posters || []) {
    if (!isPosterActive(p, state)) continue;
    if (p.effectType === 'hand_size_bonus') {
      handSize += p.value || 1;
    } else if (p.effectType === 'discard_bonus') {
      discards += p.value || 1;
    } else if (p.effectType === 'lock_one_hand') {
      lockOneHand = true;
      discards += p.discardBonus || 2;
    }
  }

  const extraHands = temp.extraHands || 0;
  if (lockOneHand) {
    // 防破陣型：裝備「一錘定音」時，加班衝刺券自動轉成 +3 補貨次數，不打破 1 刀規則
    hands = 1;
    discards += extraHands * 3;
  } else {
    hands += extraHands;
  }

  return {
    handSize,
    handsPerStage: hands,
    discardsPerStage: discards,
    lockOneHand
  };
}

export function getShopDiscountRate(state) {
  let rate = 0;
  for (const p of state.posters || []) {
    if (!isPosterActive(p, state)) continue;
    if (p.effectType === 'shop_discount') {
      rate += p.discountRate || 0.2;
    }
  }
  return Math.min(0.6, Number(rate.toFixed(2)));
}

export function getDiscountedPrice(rawPrice, state) {
  const rate = getShopDiscountRate(state);
  const holidayMul = state.shop?.holidayDiscountMul ?? 1;
  if (rate <= 0 && holidayMul === 1) return rawPrice;
  return Math.max(1, Math.round(rawPrice * (1 - rate) * holidayMul));
}

export function getShopExtraSlots(state) {
  let extra = 0;
  for (const p of state.posters || []) {
    if (!isPosterActive(p, state)) continue;
    if (p.effectType === 'shop_extra_slot') {
      extra += p.value || 1;
    }
  }
  return extra;
}

export function hasFreeFirstReroll(state) {
  return (state.posters || []).some(p => isPosterActive(p, state) && p.effectType === 'free_first_reroll');
}

export function getInterestMultiplier(state) {
  let mul = 1;
  for (const p of state.posters || []) {
    if (!isPosterActive(p, state)) continue;
    if (p.effectType === 'interest_boost') {
      mul *= p.interestMul || 2;
    }
  }
  return mul;
}

// ================= 第 3 關 Boss 與 3 關排班表生成 =================

export function ensurePeriodBossRule(state, db) {
  const cfg = db.config;
  const periodIndex = Math.floor((state.stage - 1) / cfg.periodLength);

  if (!state.periodBossRule || state.bossPeriodIndex !== periodIndex) {
    const pool = db.bossRules || [];
    if (pool.length > 0) {
      const picked = pool[Math.floor(Math.random() * pool.length)];
      state.periodBossRule = { ...picked };
    } else {
      state.periodBossRule = null;
    }
    state.bossPeriodIndex = periodIndex;
  }
  return state.periodBossRule;
}

export function rerollPeriodBossRule(state, db) {
  const pool = (db.bossRules || []).filter(b => b.id !== state.periodBossRule?.id);
  const src = pool.length > 0 ? pool : (db.bossRules || []);
  if (src.length === 0) return null;
  state.periodBossRule = { ...src[Math.floor(Math.random() * src.length)] };
  return state.periodBossRule;
}

// 確保本週期（3 關）的排班表與第 1、2 關公休福利預告
export function ensurePeriodSchedule(state, db) {
  const cfg = db.config;
  const periodIndex = Math.floor((state.stage - 1) / cfg.periodLength);
  ensurePeriodBossRule(state, db);

  if (!state.periodSchedule || state.periodSchedule.periodIndex !== periodIndex) {
    const baseStage = periodIndex * cfg.periodLength + 1;
    const allPerks = db.holidayPerks || [];
    const usedIds = new Set();

    const rollPerk = offset => {
      const pool = allPerks.filter(
        p => !usedIds.has(p.id) && (offset === 0 || !p.firstStageOnly)
      );
      const src = pool.length > 0 ? pool : allPerks;
      if (src.length === 0) return null;
      const picked = src[Math.floor(Math.random() * src.length)];
      usedIds.add(picked.id);
      return { ...picked };
    };

    const stages = [];
    for (let offset = 0; offset < cfg.periodLength; offset++) {
      const stageNum = baseStage + offset;
      const isBoss = offset === cfg.periodLength - 1;
      stages.push({
        offset,
        stageNum,
        isBoss,
        status: stageNum < state.stage ? 'cleared' : 'pending',
        perk: isBoss ? null : rollPerk(offset)
      });
    }

    state.periodSchedule = {
      periodIndex,
      stages
    };
  }

  return state.periodSchedule;
}

export function markScheduleStageStatus(state, stageNum, status) {
  const item = state.periodSchedule?.stages?.find(s => s.stageNum === stageNum);
  if (item) item.status = status;
}

function getDominantBasicCategory(masterDeck) {
  const counts = { food: 0, drink: 0, goods: 0 };
  for (const c of masterDeck || []) {
    if (counts[c.category] !== undefined) counts[c.category] += 1;
  }
  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  return sorted[0][0];
}

// ================= 狀態初始化與舊存檔自動相容 =================

export function normalizeState(state, db) {
  if (!state) return null;
  if (typeof state.handsPlayed !== 'number') state.handsPlayed = 0;
  if (typeof state.discardsUsed !== 'number') state.discardsUsed = 0;
  if (!Array.isArray(state.posters)) state.posters = [];

  if (!Array.isArray(state.pendingShopPerks)) state.pendingShopPerks = [];
  if (!state.nextStageBuffs) {
    state.nextStageBuffs = { extraHands: 0, extraHandSize: 0, bossTargetReduction: 0 };
  }
  if (!state.stageTempBuffs) {
    state.stageTempBuffs = { extraHands: 0, extraHandSize: 0, bossTargetReduction: 0 };
  }
  if (typeof state.bossBountyBonus !== 'number') state.bossBountyBonus = 0;
  if (typeof state.doubleNextPerk !== 'boolean') state.doubleNextPerk = false;

  const fixCards = list => {
    for (const c of list || []) {
      if (!c.rarity) {
        c.rarity = db.productMap?.get(c.id)?.rarity || 'common';
      }
      if (typeof c.recycledThisStage !== 'boolean') {
        c.recycledThisStage = false;
      }
    }
  };
  fixCards(state.masterDeck);
  fixCards(state.hand);
  fixCards(state.drawPile);
  fixCards(state.discardPile);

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

  if (state.shop) {
    if (typeof state.shop.freeRerollsLeft !== 'number') {
      state.shop.freeRerollsLeft = state.shop.freeRerollAvailable ? 1 : 0;
    }
    if (typeof state.shop.holidayDiscountMul !== 'number') {
      state.shop.holidayDiscountMul = 1;
    }
    if (typeof state.shop.freeRemoveUses !== 'number') {
      state.shop.freeRemoveUses = 0;
    }
    if (typeof state.shop.removeLeft !== 'number') {
      state.shop.removeLeft = state.shop.removeUsed ? 0 : 1;
    }
    if (!Array.isArray(state.shop.appliedPerksLog)) {
      state.shop.appliedPerksLog = [];
    }
  }

  ensurePeriodSchedule(state, db);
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

    // 每 3 關市場檔期、Boss 考核與排班表
    currentNews: { ...openingNews },
    nextNews: null,
    bossPeriodIndex: -1,
    periodBossRule: null,
    activeBossRule: null,
    sealedPosterUid: null,
    dominantCategory: null,
    periodSchedule: null,

    // 門市公休累積福利與單關增益
    pendingShopPerks: [],
    nextStageBuffs: { extraHands: 0, extraHandSize: 0, bossTargetReduction: 0 },
    stageTempBuffs: { extraHands: 0, extraHandSize: 0, bossTargetReduction: 0 },
    bossBountyBonus: 0,
    doubleNextPerk: false,

    // 商店狀態（每晚重置）
    shop: {
      singles: [],
      rerollCost: cfg.rerollBaseCost,
      freeRerollsLeft: 0,
      holidayDiscountMul: 1,
      freeRemoveUses: 0,
      removeLeft: 1,
      appliedPerksLog: []
    },

    phase: 'schedule' // 新局先進入「3 關排班表」讓店長決定是否公休
  };

  ensurePeriodSchedule(state, db);
  return state;
}

// 開始新關卡時重置牌庫、搬入單關公休增益，並在每第 3 關啟動 Boss 考核
export function startStageDeck(state, cfg, db = null) {
  if (db) ensurePeriodSchedule(state, db);

  // 將累積給下一班次的臨時增益搬入本關，並清空預備槽
  state.stageTempBuffs = {
    extraHands: state.nextStageBuffs?.extraHands || 0,
    extraHandSize: state.nextStageBuffs?.extraHandSize || 0,
    bossTargetReduction: state.nextStageBuffs?.bossTargetReduction || 0
  };
  state.nextStageBuffs = { extraHands: 0, extraHandSize: 0, bossTargetReduction: 0 };

  const isBossStage = state.stage % cfg.periodLength === 0;
  state.activeBossRule = isBossStage && state.periodBossRule ? { ...state.periodBossRule } : null;
  state.sealedPosterUid = null;
  state.dominantCategory = null;

  let extraTargetMul = 1;
  if (state.activeBossRule) {
    if (state.activeBossRule.effect === 'seal_random_poster') {
      if (state.posters.length > 0) {
        const picked = state.posters[Math.floor(Math.random() * state.posters.length)];
        state.sealedPosterUid = picked.uid;
      } else {
        extraTargetMul = 1.15;
      }
    } else if (state.activeBossRule.effect === 'dominant_category_debuff') {
      state.dominantCategory = getDominantBasicCategory(state.masterDeck);
    } else if (state.activeBossRule.effect === 'target_mul') {
      extraTargetMul = state.activeBossRule.value || 1.4;
    }

    if (state.stageTempBuffs.bossTargetReduction > 0) {
      extraTargetMul *= Math.max(0.5, 1 - state.stageTempBuffs.bossTargetReduction);
    }
  }

  const limits = getStageLimits(state, cfg);
  state.score = 0;
  state.targetScore = Math.round((calcStageTarget(cfg, state.stage) * extraTargetMul) / 10) * 10;
  state.handsLeft = limits.handsPerStage;
  state.handsPlayed = 0;
  state.discardsLeft = limits.discardsPerStage;
  state.discardsUsed = 0;
  state.selectedUids = [];

  state.masterDeck.forEach(c => {
    c.attachedGift = null;
    c.recycledThisStage = false;
  });
  state.drawPile = shuffle(state.masterDeck);
  state.discardPile = [];
  state.hand = [];
  drawToHand(state, limits.handSize);
}

export function drawToHand(state, handSize, maxDraw = Infinity) {
  let drawn = 0;
  while (state.hand.length < handSize && drawn < maxDraw) {
    if (state.drawPile.length === 0) {
      if (state.discardPile.length === 0) break;
      state.drawPile = shuffle(state.discardPile);
      state.discardPile = [];
    }
    state.hand.push(state.drawPile.pop());
    drawn += 1;
  }
}

export function getOccupiedPosterSlots(state) {
  return state.posters.filter(
    p => !p.traits?.some(t => t.effect === 'free_slot')
  ).length;
}

export function getWildcardCount(state, wildcardId = 'wild_all_in_one') {
  return state.masterDeck.filter(c => c.id === wildcardId).length;
}

export function calcTragedyChance(state, cfg) {
  let reduction = 0;
  for (const p of state.posters) {
    if (!isPosterActive(p, state)) continue;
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
