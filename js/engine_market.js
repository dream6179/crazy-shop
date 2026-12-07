import {
  uid,
  createCardInstance,
  createPosterInstance,
  getWildcardCount,
  calcTragedyChance,
  getDiscountedPrice,
  getShopExtraSlots,
  hasFreeFirstReroll,
  getInterestMultiplier
} from './state.js';

const HIGH_RARITIES = ['rare', 'epic', 'legendary'];

const CHEAP_PRODUCT_THEMES = [
  { id: 'food', label: '熟食特賣主題', category: 'food' },
  { id: 'drink', label: '飲品暢飲主題', category: 'drink' },
  { id: 'goods', label: '百貨清倉主題', category: 'goods' }
];

const CHEAP_POSTER_THEMES = [
  {
    id: 'basic',
    label: '基礎與養成主題',
    types: ['per_category_mult', 'per_category_chips', 'combo_mult', 'decay_mult', 'random_mult', 'scale_on_card_add', 'scale_on_promo_use']
  },
  {
    id: 'risk',
    label: '金融與避險主題',
    types: ['risk_and_chips', 'risk_and_mult', 'bailout_save', 'zero_discard_bonus', 'overdraft', 'interest_boost', 'money_to_mult', 'low_money_chips']
  },
  {
    id: 'tactical',
    label: '一刀與聯動主題',
    types: ['copy_left', 'copy_right', 'lock_one_hand', 'first_hand_burst', 'last_hand_burst', 'burn_mult_mul', 'burn_category_chips', 'eat_right_poster']
  },
  {
    id: 'license',
    label: '門市營運執照主題',
    types: ['shop_discount', 'hand_size_bonus', 'discard_bonus', 'shop_extra_slot', 'free_first_reroll']
  }
];

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function calcInterest(money, cfg, state = null) {
  const baseSteps = Math.min(cfg.maxInterest, Math.floor(Math.max(0, money) / cfg.interestStep));
  const mul = state ? getInterestMultiplier(state) : 1;
  return baseSteps * mul;
}

export function calcRoundClearSalary(state, cfg) {
  const base = cfg.baseClearReward;
  const handBonus = state.handsLeft * cfg.rewardPerRemainingHand;
  const interest = calcInterest(state.money, cfg, state);

  // 零報廢模範店：本關完全沒用過補貨，依剩餘補貨次數發獎金
  let zeroDiscardBonus = 0;
  if ((state.discardsUsed || 0) === 0 && state.discardsLeft > 0) {
    for (const p of state.posters || []) {
      if (p.effectType === 'zero_discard_bonus') {
        zeroDiscardBonus += state.discardsLeft * (p.goldPerDiscard || 2);
      }
    }
  }

  return {
    base,
    handBonus,
    interest,
    zeroDiscardBonus,
    total: base + handBonus + interest + zeroDiscardBonus
  };
}

// 每 3 關結束時，根據當前悲劇率骰出下一檔期新聞
export function prepareNextPeriodNews(state, db) {
  const cfg = db.config;
  const nextStage = state.stage + 1;

  if (state.stage % cfg.periodLength !== 0) {
    state.nextNews = null;
    const remain = cfg.periodLength - (state.stage % cfg.periodLength);
    return {
      isChanging: false,
      remainStages: remain,
      previewText: `目前檔期「${state.currentNews.title}」仍將持續 ${remain} 關。`
    };
  }

  const eligible = db.news.filter(
    n => n.type !== 'neutral' && (!n.minStage || nextStage >= n.minStage)
  );
  const badPool = eligible.filter(n => n.type === 'bad');
  const goodPool = eligible.filter(n => n.type === 'good');

  const tragedyChance = calcTragedyChance(state, cfg);
  const isBad = Math.random() < tragedyChance;
  const pool = isBad && badPool.length > 0 ? badPool : goodPool;
  const picked = { ...pickRandom(pool.length > 0 ? pool : eligible) };

  state.nextNews = picked;
  const tag = picked.type === 'bad' ? '⚠️ 市場警報' : '📈 景氣利多';
  return {
    isChanging: true,
    news: picked,
    previewText: `${tag}【${picked.title}】${picked.desc}`
  };
}

// 確保「3 關一週期」的卡包庫存與便宜包隨機主題
export function ensurePeriodPacks(state, db) {
  const cfg = db.config;
  const periodIndex = Math.floor((state.stage - 1) / cfg.periodLength);

  if (!state.packPeriod || state.packPeriod.periodIndex !== periodIndex) {
    state.packPeriod = {
      periodIndex,
      bought: {
        product_premium: 0,
        product_cheap: 0,
        poster_premium: 0,
        poster_cheap: 0
      },
      cheapRoll: {
        product: {
          theme: pickRandom(CHEAP_PRODUCT_THEMES),
          choices: Math.random() < 0.5 ? 2 : 4
        },
        poster: {
          theme: pickRandom(CHEAP_POSTER_THEMES),
          choices: Math.random() < 0.5 ? 2 : 4
        }
      }
    };
  }
  return state.packPeriod;
}

export function getPackPrice(packKey, state, cfg) {
  const packCfg = cfg.packs[packKey];
  const bought = state.packPeriod?.bought?.[packKey] || 0;
  const raw = packCfg.basePrice + bought * (packCfg.priceIncrement || 0);
  return getDiscountedPrice(raw, state);
}

export function getSinglePrice(entry, state) {
  return getDiscountedPrice(entry.price, state);
}

export function getRemoveCardCost(state, cfg) {
  return getDiscountedPrice(cfg.removeCardCost, state);
}

export function getPackDisplayMeta(packKey, state, cfg) {
  const packCfg = cfg.packs[packKey];
  if (packCfg.tier === 'cheap') {
    const roll = state.packPeriod?.cheapRoll?.[packCfg.kind];
    const themeLabel = roll?.theme?.label || '隨機主題';
    const choices = roll?.choices || 2;
    return {
      ...packCfg,
      displayName: `${packCfg.name}`,
      tagText: `🎲 ${themeLabel}・${choices} 選 1`,
      choices,
      theme: roll?.theme
    };
  }
  return {
    ...packCfg,
    displayName: packCfg.name,
    tagText: `⭐ 高級精選・${packCfg.choices} 選 1`,
    choices: packCfg.choices,
    theme: null
  };
}

// 生成今日批發特惠單品貨架（支援【黃金陳列專櫃】額外增加欄位）
export function generateShopSingles(state, db) {
  const cfg = db.config;
  const unlockedProducts = db.allProducts.filter(p => (p.unlockStage || 1) <= state.stage);
  const items = [];

  const pushRandomPoster = () => {
    const pTemplate = pickRandom(db.posters);
    items.push({
      uid: uid('shop'),
      kind: 'poster',
      price: pTemplate.shopPrice,
      sold: false,
      data: createPosterInstance(pTemplate, [])
    });
  };

  const pushRandomProduct = () => {
    const canSpawnWild = getWildcardCount(state, db.special.wildcard.id) < cfg.maxWildcards;
    const spawnWild = canSpawnWild && Math.random() < 0.14;
    const prodTemplate = spawnWild ? db.special.wildcard : pickRandom(unlockedProducts);
    items.push({
      uid: uid('shop'),
      kind: 'product',
      price: prodTemplate.shopPrice,
      sold: false,
      data: createCardInstance(prodTemplate, [])
    });
  };

  const pushRandomPromo = () => {
    const promo = pickRandom(db.special.promos);
    items.push({
      uid: uid('shop'),
      kind: 'promo',
      price: promo.shopPrice,
      sold: false,
      data: { uid: uid('promo'), ...promo }
    });
  };

  // 基本 4 格
  pushRandomPoster();
  pushRandomProduct();
  pushRandomPromo();
  if (Math.random() < 0.5) pushRandomPromo();
  else pushRandomPoster();

  // 營運執照【黃金陳列專櫃】追加格位
  const extraSlots = getShopExtraSlots(state);
  for (let i = 0; i < extraSlots; i++) {
    const r = Math.random();
    if (r < 0.5) pushRandomPoster();
    else if (r < 0.85) pushRandomProduct();
    else pushRandomPromo();
  }

  return items;
}

export function initShopForEvening(state, db) {
  ensurePeriodPacks(state, db);
  state.shop = {
    singles: generateShopSingles(state, db),
    rerollCost: db.config.rerollBaseCost,
    freeRerollAvailable: hasFreeFirstReroll(state),
    removeUsed: false
  };
}

// 依據商品稀有度過濾詞條（只有 rare / epic / legendary 高級卡才抽得到倍率詞條）
function rollCardTraits(cardTemplate, allCardTraits, guaranteed = true, secondChance = 0.25) {
  const isHigh = HIGH_RARITIES.includes(cardTemplate.rarity);
  const pool = isHigh
    ? allCardTraits
    : allCardTraits.filter(t => !t.highRarityOnly);

  if (pool.length === 0) return [];
  if (!guaranteed && Math.random() > 0.4) return [];

  const first = pickRandom(pool);
  const list = [{ ...first }];
  if (pool.length > 1 && Math.random() < secondChance) {
    const others = pool.filter(t => t.id !== first.id);
    list.push({ ...pickRandom(others) });
  }
  return list;
}

function rollPosterTraits(traitPool, guaranteed = true, secondChance = 0.22) {
  if (traitPool.length === 0) return [];
  if (!guaranteed && Math.random() > 0.35) return [];

  const first = pickRandom(traitPool);
  const list = [{ ...first }];
  if (traitPool.length > 1 && Math.random() < secondChance) {
    const others = traitPool.filter(t => t.id !== first.id);
    list.push({ ...pickRandom(others) });
  }
  return list;
}

// 開啟卡包（支援貴/便宜 × 商品/海報，以及 2/3/4 選 1）
export function generatePackChoices(packKey, state, db) {
  const cfg = db.config;
  const meta = getPackDisplayMeta(packKey, state, cfg);
  const count = meta.choices;
  const isPremium = meta.tier === 'premium';
  const choices = [];

  if (meta.kind === 'product') {
    let unlocked = db.allProducts.filter(p => (p.unlockStage || 1) <= state.stage);
    if (!isPremium && meta.theme?.category) {
      const themed = unlocked.filter(p => p.category === meta.theme.category);
      if (themed.length > 0) unlocked = themed;
    }

    const highPool = unlocked.filter(p => HIGH_RARITIES.includes(p.rarity));
    const canWild = isPremium && getWildcardCount(state, db.special.wildcard.id) < cfg.maxWildcards;
    let wildIncluded = false;

    for (let i = 0; i < count; i++) {
      let tpl;
      if (canWild && !wildIncluded && Math.random() < 0.14) {
        tpl = db.special.wildcard;
        wildIncluded = true;
      } else if (isPremium && highPool.length > 0 && Math.random() < 0.55) {
        tpl = pickRandom(highPool);
      } else {
        tpl = pickRandom(unlocked);
      }
      const traits = rollCardTraits(tpl, db.traits.cardTraits, isPremium, isPremium ? 0.28 : 0);
      choices.push({
        kind: 'product',
        item: createCardInstance(tpl, traits)
      });
    }
  } else {
    let pool = [...db.posters];
    if (!isPremium && meta.theme?.types) {
      const themed = pool.filter(p => meta.theme.types.includes(p.effectType));
      if (themed.length > 0) pool = themed;
    }

    // 盡量抽不重複的海報選項
    const pickPool = [...pool];
    for (let i = 0; i < count; i++) {
      const src = pickPool.length > 0 ? pickPool : pool;
      const idx = Math.floor(Math.random() * src.length);
      const tpl = src === pickPool ? pickPool.splice(idx, 1)[0] : src[idx];
      const traits = rollPosterTraits(db.traits.posterTraits, isPremium, isPremium ? 0.22 : 0);
      choices.push({
        kind: 'poster',
        item: createPosterInstance(tpl, traits)
      });
    }
  }

  return { meta, choices };
}
