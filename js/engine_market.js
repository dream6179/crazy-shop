import {
  uid,
  createCardInstance,
  createPosterInstance,
  getWildcardCount,
  calcTragedyChance
} from './state.js';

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

  // 若尚未到換檔期（每 3 關換一次），延續當前新聞
  if (state.stage % cfg.periodLength !== 0) {
    state.nextNews = null;
    return {
      isChanging: false,
      remainStages: cfg.periodLength - (state.stage % cfg.periodLength),
      previewText: `目前檔期「${state.currentNews.title}」仍將持續 ${cfg.periodLength - (state.stage % cfg.periodLength)} 關。`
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

// 取得高級卡包當晚累進價格
export function getPackPrice(packType, state, cfg) {
  const packCfg = cfg.packs[packType];
  const bought = state.shop.packBought[packType] || 0;
  return packCfg.basePrice + bought * packCfg.priceIncrement;
}

// 生成今日批發特惠單品貨架（4 格：海報 + 商品/萬能卡 + 促銷券 + 隨機特惠）
export function generateShopSingles(state, db) {
  const cfg = db.config;
  const unlockedProducts = db.allProducts.filter(p => (p.unlockStage || 1) <= state.stage);
  const items = [];

  // 1. 精選海報
  const pTemplate = pickRandom(db.posters);
  items.push({
    uid: uid('shop'),
    kind: 'poster',
    price: pTemplate.shopPrice,
    sold: false,
    data: createPosterInstance(pTemplate, [])
  });

  // 2. 精選商品（低機率出現限量萬能卡）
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

  // 3. 促銷禮券 / 贈品
  const promo1 = pickRandom(db.special.promos);
  items.push({
    uid: uid('shop'),
    kind: 'promo',
    price: promo1.shopPrice,
    sold: false,
    data: { uid: uid('promo'), ...promo1 }
  });

  // 4. 第二張促銷券或特惠海報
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
  state.shop = {
    singles: generateShopSingles(state, db),
    packBought: { product: 0, poster: 0 },
    rerollCost: db.config.rerollBaseCost,
    removeUsed: false
  };
}

// 隨機抽取 1~2 個不重複詞條
function rollTraits(traitPool, secondChance = 0.25) {
  const first = pickRandom(traitPool);
  const list = [{ ...first }];
  if (traitPool.length > 1 && Math.random() < secondChance) {
    const others = traitPool.filter(t => t.id !== first.id);
    list.push({ ...pickRandom(others) });
  }
  return list;
}

// 開啟高級卡包，回傳 3 選 1 選項
export function generatePackChoices(packType, state, db) {
  const cfg = db.config;
  const count = cfg.packs[packType].choices || 3;
  const choices = [];

  if (packType === 'product') {
    const unlocked = db.allProducts.filter(p => (p.unlockStage || 1) <= state.stage);
    const canWild = getWildcardCount(state, db.special.wildcard.id) < cfg.maxWildcards;
    let wildIncluded = false;

    for (let i = 0; i < count; i++) {
      let tpl;
      if (canWild && !wildIncluded && Math.random() < 0.12) {
        tpl = db.special.wildcard;
        wildIncluded = true;
      } else {
        tpl = pickRandom(unlocked);
      }
      const traits = rollTraits(db.traits.cardTraits, 0.28);
      choices.push({
        kind: 'product',
        item: createCardInstance(tpl, traits)
      });
    }
  } else {
    const pool = [...db.posters];
    for (let i = 0; i < count; i++) {
      const idx = Math.floor(Math.random() * pool.length);
      const tpl = pool.splice(idx, 1)[0] || pickRandom(db.posters);
      const traits = rollTraits(db.traits.posterTraits, 0.22);
      choices.push({
        kind: 'poster',
        item: createPosterInstance(tpl, traits)
      });
    }
  }

  return choices;
}
