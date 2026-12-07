import {
  uid,
  createCardInstance,
  createPosterInstance,
  getWildcardCount,
  calcTragedyChance,
  getDiscountedPrice,
  getShopExtraSlots,
  hasFreeFirstReroll,
  getInterestMultiplier,
  rerollPeriodBossRule
} from './state.js';
import { onCardAddedToDeck } from './engine_poster.js';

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

export function calcRoundClearSalary(state, cfg, isBossStage = false) {
  const base = cfg.baseClearReward;
  const handBonus = state.handsLeft * cfg.rewardPerRemainingHand;
  const interest = calcInterest(state.money, cfg, state);

  let zeroDiscardBonus = 0;
  if ((state.discardsUsed || 0) === 0 && state.discardsLeft > 0) {
    for (const p of state.posters || []) {
      if (p.effectType === 'zero_discard_bonus') {
        zeroDiscardBonus += state.discardsLeft * (p.goldPerDiscard || 2);
      }
    }
  }

  // 公休懸賞【結算年終獎】：打贏第 3 關 Boss 時一口氣發放
  const bossBounty = isBossStage ? (state.bossBountyBonus || 0) : 0;

  return {
    base,
    handBonus,
    interest,
    zeroDiscardBonus,
    bossBounty,
    total: base + handBonus + interest + zeroDiscardBonus + bossBounty
  };
}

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
  if ((state.shop?.freeRemoveUses || 0) > 0) return 0;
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

  pushRandomPoster();
  pushRandomProduct();
  pushRandomPromo();
  if (Math.random() < 0.5) pushRandomPromo();
  else pushRandomPoster();

  const extraSlots = getShopExtraSlots(state);
  for (let i = 0; i < extraSlots; i++) {
    const r = Math.random();
    if (r < 0.5) pushRandomPoster();
    else if (r < 0.85) pushRandomProduct();
    else pushRandomPromo();
  }

  return items;
}

// 依據商品稀有度過濾詞條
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

// ================= 門市公休福利：領取與進商店一次兌現 =================

export function applyHolidayPerk(perk, state, db) {
  if (!perk) return '本日門市公休。';

  if (perk.effect === 'double_next_perk') {
    state.doubleNextPerk = true;
    return '✨ 已啟動【福利加倍券】：本週期下一次公休福利效果翻倍！';
  }

  const times = state.doubleNextPerk ? 2 : 1;
  state.doubleNextPerk = false;
  const doubleTag = times > 1 ? '（✨加倍×2！）' : '';

  // 1. 商店爆發型：全部存入 pendingShopPerks 隊列，進下一家商店一次引爆
  if (perk.category === 'shop') {
    if (!Array.isArray(state.pendingShopPerks)) state.pendingShopPerks = [];
    for (let i = 0; i < times; i++) {
      state.pendingShopPerks.push({ ...perk });
    }
    return `🏖️ 公休領取【${perk.name}】${doubleTag}，將於下次進入打烊商店時兌現！`;
  }

  // 2. 即時／下班次戰力型
  switch (perk.effect) {
    case 'reroll_boss': {
      const nextBoss = rerollPeriodBossRule(state, db);
      if (times > 1) {
        state.nextStageBuffs.bossTargetReduction = Number(
          ((state.nextStageBuffs.bossTargetReduction || 0) + 0.15).toFixed(2)
        );
      }
      const extraText = times > 1 ? '，且加倍使 Boss 目標 -15%！' : '！';
      return `🧼 公關洗白成功！本週期 Boss 已換為【${nextBoss?.name || '未知'}】${extraText}`;
    }
    case 'leverage_cash': {
      let totalGain = 0;
      for (let i = 0; i < times; i++) {
        const gain = Math.min(
          perk.maxGain || 35,
          Math.max(perk.minGain || 8, Math.floor(Math.max(0, state.money)))
        );
        state.money += gain;
        totalGain += gain;
      }
      return `💵 現金槓桿融資到帳 +$${totalGain}${doubleTag}！`;
    }
    case 'boss_bounty': {
      const add = (perk.value || 25) * times;
      state.bossBountyBonus = (state.bossBountyBonus || 0) + add;
      return `🏆 已簽下 Boss 懸賞${doubleTag}：打贏第 3 關額外領 +$${state.bossBountyBonus}！`;
    }
    case 'extra_hand': {
      const add = (perk.value || 1) * times;
      state.nextStageBuffs.extraHands = (state.nextStageBuffs.extraHands || 0) + add;
      return `⚡ 加班衝刺券就緒${doubleTag}：下一關結帳次數 +${add}（一錘定音則轉補貨 +${add * 3}）！`;
    }
    case 'extra_hand_size': {
      const add = (perk.value || 2) * times;
      state.nextStageBuffs.extraHandSize = (state.nextStageBuffs.extraHandSize || 0) + add;
      return `📦 臨時大貨架就緒${doubleTag}：下一關手牌上限 +${add}！`;
    }
    default:
      return `🏖️ 已領取公休福利【${perk.name}】！`;
  }
}

// 進入打烊商店時，一次兌現所有累積的公休商店福利（支援連休兩關大爆發）
function consumePendingShopPerks(state, db) {
  const queue = state.pendingShopPerks || [];
  const logs = [];
  if (queue.length === 0) return logs;

  const freeSlotTrait =
    db.traits.posterTraits.find(t => t.effect === 'free_slot') || {
      id: 'ptrait_free_slot',
      name: '懸掛免佔位',
      badge: '📌免佔格',
      style: 'shield',
      effect: 'free_slot',
      desc: '這張海報不佔用 5 格海報牆上限！'
    };

  for (const perk of queue) {
    switch (perk.effect) {
      case 'half_price': {
        state.shop.holidayDiscountMul = Number((state.shop.holidayDiscountMul * 0.5).toFixed(2));
        const pct = Math.round(state.shop.holidayDiscountMul * 100);
        logs.push(`🏷️ 跳樓大拍賣生效（目前公休折扣為原價 ${pct}%）`);
        break;
      }
      case 'free_reroll': {
        const add = perk.value || 2;
        state.shop.freeRerollsLeft += add;
        logs.push(`🚚 免運刷新券：免費刷新次數 +${add}`);
        break;
      }
      case 'free_remove': {
        state.shop.freeRemoveUses += 1;
        state.shop.removeLeft = Math.max(state.shop.removeLeft, state.shop.freeRemoveUses);
        logs.push(`🗑️ 免費報廢清倉：獲得 1 次 $0 銷毀滯銷商品`);
        break;
      }
      case 'free_slot_poster': {
        const tpl = pickRandom(db.posters);
        const poster = createPosterInstance(tpl, [{ ...freeSlotTrait }]);
        state.posters.push(poster);
        if (poster.effectType === 'free_first_reroll') {
          state.shop.freeRerollsLeft += 1;
        }
        logs.push(`📌 天降免佔海報：免費獲得【${poster.name}（免佔格）】`);
        break;
      }
      case 'trait_product': {
        const unlocked = db.allProducts.filter(p => (p.unlockStage || 1) <= Math.max(2, state.stage));
        const highPool = unlocked.filter(p => HIGH_RARITIES.includes(p.rarity));
        const tpl = pickRandom(highPool.length > 0 ? highPool : unlocked);
        const traits = rollCardTraits(tpl, db.traits.cardTraits, true, 0.45);
        const card = createCardInstance(tpl, traits);
        state.masterDeck.push(card);
        onCardAddedToDeck(state);
        logs.push(`🌈 天降高檔貨：免費入庫【${card.name}】`);
        break;
      }
      default:
        break;
    }
  }

  state.pendingShopPerks = [];
  return logs;
}

export function initShopForEvening(state, db) {
  ensurePeriodPacks(state, db);
  state.shop = {
    singles: [],
    rerollCost: db.config.rerollBaseCost,
    freeRerollsLeft: hasFreeFirstReroll(state) ? 1 : 0,
    holidayDiscountMul: 1,
    freeRemoveUses: 0,
    removeLeft: 1,
    appliedPerksLog: []
  };

  // 先兌現所有公休福利（若空降免佔【黃金陳列專櫃】或【貴賓證】，下面生成的單品就會直接吃得到！）
  state.shop.appliedPerksLog = consumePendingShopPerks(state, db);
  state.shop.singles = generateShopSingles(state, db);
}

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
