import {
  uid,
  createCardInstance,
  createPosterInstance,
  getWildcardCount,
  calcTragedyChance
} from './state.js';

const HIGH_RARITIES = ['rare', 'epic', 'legendary'];

const CHEAP_PRODUCT_THEMES = [
  { id: 'food', label: '熟食特賣主題', category: 'food' },
  { id: 'drink', label: '飲品暢飲主題', category: 'drink' },
  { id: 'goods', label: '百貨清倉主題', category: 'goods' }
];

const CHEAP_POSTER_THEMES = [
  { id: 'basic', label: '基礎營運主題', types: ['per_category_mult', 'per_category_chips', 'combo_mult'] },
  { id: 'risk', label: '公關避險主題', types: ['risk_and_chips', 'risk_and_mult'] },
  { id: 'tactical', label: '聯動與廣告主題', types: ['copy_left', 'copy_right', 'burn_mult_mul', 'burn_category_chips'] }
];

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function calcInterest(money, cfg) {
  return Math.min(cfg.maxInterest, Math.floor(Math.max(0, money) / cfg.interestStep));
}

export function calcRoundClearSalary(state, cfg) {
  const base = cfg.baseClearReward;
  const handBonus = state.handsLeft * cfg.rewardPerRemainingHand;
  const interest = calcInterest(state.money, cfg);
  return {
    base,
    handBonus,
    interest,
    total: base + handBonus + interest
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

// 確保「3 關一週期」的卡包庫存與便宜包隨機主題（週期內進商店不重置）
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
  return packCfg.basePrice + bought * (packCfg.priceIncrement || 0);
}

// 取得卡包顯示資訊（便宜包動態帶入本週期的隨機主題與 2/4 選 1）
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

// 生成今日批發特惠單品貨架
export function generateShopSingles(state, db) {
  const cfg = db.config;
  const unlockedProducts = db.allProducts.filter(p => (p.unlockStage || 1) <= state.stage);
  const items = [];

  const pTemplate = pickRandom(db.posters);
  items.push({
    uid: uid('shop'),
    kind: 'poster',
    price: pTemplate.shopPrice,
    sold: false,
    data: createPosterInstance(pTemplate, [])
  });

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

  const promo1 = pickRandom(db.special.promos);
  items.push({
    uid: uid('shop'),
    kind: 'promo',
    price: promo1.shopPrice,
    sold: false,
    data: { uid: uid('promo'), ...promo1 }
  });

  if (Math.random() < 0.5) {
    const promo2 = pickRandom(db.special.promos);
    items.push({
      uid: uid('shop'),
      kind: 'promo',
      price: promo2.shopPrice,
      sold: false,
      data: { uid: uid('promo'), ...promo2 }
    });
  } else {
    const pTemplate2 = pickRandom(db.posters);
    items.push({
      uid: uid('shop'),
      kind: 'poster',
      price: pTemplate2.shopPrice,
      sold: false,
      data: createPosterInstance(pTemplate2, [])
    });
  }

  return items;
}

export function initShopForEvening(state, db) {
  ensurePeriodPacks(state, db);
  state.shop = {
    singles: generateShopSingles(state, db),
    rerollCost: db.config.rerollBaseCost,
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
        // 高級包提高抽到高級卡（可帶倍率詞條）的機率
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

    for (let i = 0; i < count; i++) {
      const tpl = pickRandom(pool);
      const traits = rollPosterTraits(db.traits.posterTraits, isPremium, isPremium ? 0.22 : 0);
      choices.push({
        kind: 'poster',
        item: createPosterInstance(tpl, traits)
      });
    }
  }

  return { meta, choices };
}
