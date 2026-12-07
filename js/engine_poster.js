import { evaluateCombo, cardHasCategory } from './engine_combo.js';
import { getMinMoney, isPosterActive } from './state.js';

const HIGH_RARITIES = ['rare', 'epic', 'legendary'];

function isCopyPoster(poster) {
  return poster && (poster.effectType === 'copy_left' || poster.effectType === 'copy_right');
}

// 計算單張商品在「經濟新聞 ＋ Boss 考核 ＋ 易碎玻璃詞條」下的實際結帳單價
export function getEffectiveCardPrice(card, news, state = null) {
  let price = card.basePrice + (card.bonusPrice || 0);
  const isImmune = card.traits?.some(t => t.effect === 'immune_bad_news');

  // 1. 全局經濟新聞
  if (news && news.effect !== 'none') {
    const isBad = news.type === 'bad';
    if (!(isBad && isImmune)) {
      if (news.effect === 'all_price_flat') {
        price += news.value;
      } else if (news.effect === 'category_price_mul') {
        if (cardHasCategory(card, news.targetCategory)) {
          price *= news.value;
        }
      }
    }
  }

  // 2. 第 3 關 Boss 降價類限制（抗風險詞條免疫）
  const boss = state?.activeBossRule;
  if (boss && !isImmune) {
    if (boss.effect === 'dominant_category_debuff' && state.dominantCategory) {
      if (cardHasCategory(card, state.dominantCategory)) {
        price *= boss.value ?? 0.6;
      }
    } else if (boss.effect === 'high_rarity_halve') {
      if (HIGH_RARITIES.includes(card.rarity)) {
        price *= boss.value ?? 0.5;
      }
    }
  }

  // 3. 易碎玻璃裝：結帳單價 ×2
  const glass = card.traits?.find(t => t.effect === 'glass_fragile');
  if (glass) {
    price *= glass.priceMul || 2;
  }

  return Math.max(0, Math.round(price));
}

// ================= 非結帳階段的海報成長／生命週期鉤子 =================

export function onCardAddedToDeck(state) {
  for (const p of state.posters || []) {
    if (p.effectType === 'scale_on_card_add') {
      if (!p.runtime) p.runtime = { bonusMult: 0 };
      p.runtime.bonusMult = Number(((p.runtime.bonusMult || 0) + (p.multPerCard || 0.15)).toFixed(2));
    }
  }
}

export function onPromoUsed(state) {
  for (const p of state.posters || []) {
    if (p.effectType === 'scale_on_promo_use') {
      if (!p.runtime) p.runtime = { bonusChips: 0 };
      p.runtime.bonusChips = (p.runtime.bonusChips || 0) + (p.chipsPerPromo || 20);
    }
  }
}

export function runStageStartPosterHooks(state) {
  const notices = [];
  const posters = state.posters || [];

  for (let i = 0; i < posters.length; i++) {
    const p = posters[i];
    if (p.effectType === 'eat_right_poster' && posters[i + 1]) {
      const victim = posters.splice(i + 1, 1)[0];
      const gain = Number(((victim.shopPrice || 6) * (p.multPerDollar || 0.15)).toFixed(2));
      if (!p.runtime) p.runtime = { bonusMult: 0 };
      p.runtime.bonusMult = Number(((p.runtime.bonusMult || 0) + gain).toFixed(2));
      notices.push(`🦈 ${p.name} 併購了【${victim.name}】，永久獲得 +${gain} 倍率！`);
    }
  }

  return notices;
}

export function runStageClearPosterHooks(state) {
  const notices = [];
  const kept = [];

  for (const p of state.posters || []) {
    if (p.effectType === 'decay_mult' && isPosterActive(p, state)) {
      if (!p.runtime) p.runtime = { currentMult: p.initialMult ?? 2.5 };
      const nextVal = Number(((p.runtime.currentMult || 0) - (p.decayPerStage || 0.5)).toFixed(2));
      if (nextVal <= 0) {
        notices.push(`📱 【${p.name}】熱潮退燒，已自動下架。`);
        continue;
      }
      p.runtime.currentMult = nextVal;
    }
    kept.push(p);
  }

  state.posters = kept;
  return notices;
}

// ================= 核心結帳計算引擎（預覽與正式結算共用） =================

export function calculateCheckout(state, selectedCards, config, commit = false) {
  const combo = evaluateCombo(selectedCards, config);
  if (combo.id === 'none') {
    return {
      combo,
      chips: 0,
      mult: 1.0,
      total: 0,
      goldSpent: 0,
      goldGained: 0,
      forceZeroScore: false,
      hasRandom: false,
      brokenUids: [],
      recycledUids: [],
      bossPenaltyNote: '',
      logs: []
    };
  }

  let chips = combo.baseChips;
  let mult = combo.baseMult;
  let simGold = state.money;
  const minMoney = getMinMoney(state);
  let goldSpent = 0;
  let goldGained = 0;
  let forceZeroScore = false;
  let hasRandom = false;
  const brokenSet = new Set();
  const recycledSet = new Set();
  const logs = [];
  const news = state.currentNews;
  const boss = state.activeBossRule;

  const trySpendGold = cost => {
    if (simGold - cost >= minMoney) {
      simGold -= cost;
      goldSpent += cost;
      return true;
    }
    return false;
  };

  // ===== 階段一：逐張掃描手牌（由左至右嚴格扣款，支援玻璃/銀河/可回收/多彩） =====
  for (const card of selectedCards) {
    const unitPrice = getEffectiveCardPrice(card, news, state);
    let repeatTimes = 1;
    let galaxyTriggered = false;

    const retriggerTrait = card.traits?.find(t => t.effect === 'burn_retrigger');
    if (retriggerTrait && trySpendGold(retriggerTrait.goldCost)) {
      repeatTimes += 1;
      logs.push(`${card.name} 倒貼 -$${retriggerTrait.goldCost}，觸發連擊！`);
    }

    const galaxyTrait = card.traits?.find(t => t.effect === 'galaxy_burst');
    if (galaxyTrait) {
      hasRandom = true;
      if (commit && Math.random() < (galaxyTrait.triggerChance || 0.25)) {
        repeatTimes += 1;
        galaxyTriggered = true;
        brokenSet.add(card.uid);
        logs.push(`🌌 ${card.name} 觸發銀河超新星連擊 ×${galaxyTrait.multMul || 1.5} 並碎裂！`);
      }
    }

    for (let r = 0; r < repeatTimes; r++) {
      chips += unitPrice;

      for (const trait of card.traits || []) {
        if (trait.effect === 'gain_gold') {
          simGold += trait.value;
          goldGained += trait.value;
        } else if (trait.effect === 'add_mult') {
          mult += trait.value;
        } else if (trait.effect === 'mul_mult') {
          mult *= trait.value;
        } else if (trait.effect === 'burn_mult_mul') {
          if (trySpendGold(trait.goldCost)) {
            mult *= trait.value;
            logs.push(`${card.name} 賠本搶市 -$${trait.goldCost}，倍率 ×${trait.value}`);
          }
        } else if (trait.effect === 'grow_price' && commit) {
          card.bonusPrice = (card.bonusPrice || 0) + trait.value;
        }
      }

      if (r === 0 && card.attachedGift) {
        if (card.attachedGift.multAdd) mult += card.attachedGift.multAdd;
        if (card.attachedGift.multMul) mult *= card.attachedGift.multMul;
      }
    }

    if (galaxyTriggered) {
      mult *= galaxyTrait.multMul || 1.5;
    }

    // 易碎玻璃裝：正式結算後 25% 機率永久損毀
    const glassTrait = card.traits?.find(t => t.effect === 'glass_fragile');
    if (commit && glassTrait && Math.random() < (glassTrait.breakChance || 0.25)) {
      brokenSet.add(card.uid);
      logs.push(`💥 易碎玻璃裝【${card.name}】在結帳時摔破損毀了！`);
    }

    // 可回收包裝：若沒損毀且本關尚未回收過，直接回手牌
    const recycleTrait = card.traits?.find(t => t.effect === 'recycle_once');
    if (commit && recycleTrait && !card.recycledThisStage && !brokenSet.has(card.uid)) {
      recycledSet.add(card.uid);
      logs.push(`♻️ 【${card.name}】觸發可回收包裝，直接回到手牌！`);
    }
  }

  // ===== 階段二：海報牆由左至右依序執行（被封印海報完全跳過且不可被複製） =====
  const posters = state.posters || [];

  const runPosterBody = (target, sourceName) => {
    if (!target || !isPosterActive(target, state)) return;

    switch (target.effectType) {
      case 'first_hand_burst': {
        if ((state.handsPlayed || 0) === 0) {
          mult *= target.multMul || 2.5;
          logs.push(`⚡ ${sourceName} 第 1 刀爆發，倍率 ×${target.multMul || 2.5}`);
        } else if (state.handsPlayed === 1) {
          forceZeroScore = true;
          logs.push(`⚠️ ${sourceName} 第 2 刀力竭，本筆得分歸 0！`);
        }
        break;
      }
      case 'last_hand_burst': {
        if (state.handsLeft === 1) {
          mult *= target.multMul || 2.5;
          logs.push(`🏁 ${sourceName} 最後一刀，倍率 ×${target.multMul || 2.5}`);
        }
        break;
      }
      case 'per_category_mult': {
        const cnt = selectedCards.filter(c => cardHasCategory(c, target.targetCategory)).length;
        if (cnt > 0) mult += cnt * target.value;
        break;
      }
      case 'per_category_chips': {
        const cnt = selectedCards.filter(c => cardHasCategory(c, target.targetCategory)).length;
        if (cnt > 0) chips += cnt * target.value;
        break;
      }
      case 'combo_mult': {
        if (combo.id === target.targetCombo) mult += target.value;
        break;
      }
      case 'risk_and_chips': {
        chips += target.chipsBonus || 0;
        break;
      }
      case 'risk_and_mult': {
        mult += target.multBonus || 0;
        break;
      }
      case 'burn_mult_mul': {
        if (trySpendGold(target.goldCost)) {
          mult *= target.multMul;
          logs.push(`${sourceName} 消耗 -$${target.goldCost}，倍率 ×${target.multMul}`);
        }
        break;
      }
      case 'burn_category_chips': {
        const matched = selectedCards.filter(c => cardHasCategory(c, target.targetCategory));
        if (matched.length > 0 && trySpendGold(target.goldCost)) {
          const extra = matched.reduce(
            (sum, c) => sum + getEffectiveCardPrice(c, news, state) * (target.chipsMul - 1),
            0
          );
          chips += Math.round(extra);
          logs.push(`${sourceName} 消耗 -$${target.goldCost}，商品額暴增 +$${Math.round(extra)}`);
        }
        break;
      }
      case 'money_to_mult': {
        if (simGold > 0) {
          const steps = Math.floor(simGold / (target.goldStep || 10));
          if (steps > 0) mult += steps * (target.multPerStep || 0.5);
        }
        break;
      }
      case 'low_money_chips': {
        if (simGold < (target.maxMoney ?? 10)) {
          chips += selectedCards.length * (target.chipsPerCard || 40);
        }
        break;
      }
      case 'decay_mult': {
        const val = target.runtime?.currentMult ?? target.initialMult ?? 0;
        if (val > 0) mult += val;
        break;
      }
      case 'random_mult': {
        const minM = target.minMult ?? 0;
        const maxM = target.maxMult ?? 3.0;
        hasRandom = true;
        if (commit) {
          const rolled = Math.round((minM + Math.random() * (maxM - minM)) * 10) / 10;
          mult += rolled;
          logs.push(`🎲 ${sourceName} 抽中 +${rolled} 倍率`);
        } else {
          mult += (minM + maxM) / 2;
        }
        break;
      }
      case 'scale_on_card_add':
      case 'eat_right_poster': {
        const bonusM = target.runtime?.bonusMult || 0;
        if (bonusM > 0) mult += bonusM;
        break;
      }
      case 'scale_on_promo_use': {
        const bonusC = target.runtime?.bonusChips || 0;
        if (bonusC > 0) chips += bonusC;
        break;
      }
      default:
        break;
    }
  };

  for (let i = 0; i < posters.length; i++) {
    const poster = posters[i];
    if (!isPosterActive(poster, state)) continue;

    // 先執行海報本身附帶的隨機詞條
    for (const trait of poster.traits || []) {
      if (trait.effect === 'add_chips') chips += trait.value;
      if (trait.effect === 'add_mult') mult += trait.value;
      if (trait.effect === 'mul_mult') mult *= trait.value;
      if (trait.effect === 'gain_gold') {
        simGold += trait.value;
        goldGained += trait.value;
      }
    }

    // 處理左右複製海報（互指另一張複製海報，或對象被 Boss 封印則安全跳過）
    if (poster.effectType === 'copy_left') {
      const target = posters[i - 1];
      if (target && !isCopyPoster(target) && isPosterActive(target, state)) {
        runPosterBody(target, `${poster.name}➔${target.name}`);
      }
    } else if (poster.effectType === 'copy_right') {
      const target = posters[i + 1];
      if (target && !isCopyPoster(target) && isPosterActive(target, state)) {
        runPosterBody(target, `${poster.name}➔${target.name}`);
      }
    } else {
      runPosterBody(poster, poster.name);
    }
  }

  // ===== 階段三：全局經濟新聞與第 3 關 Boss 最終倍率修正 =====
  if (news && news.effect === 'combo_mult_mul' && news.targetCombos?.includes(combo.id)) {
    mult *= news.value;
  }

  let total = forceZeroScore ? 0 : Math.round(chips * mult);
  if (!forceZeroScore && news && news.effect === 'final_score_mul') {
    total = Math.round(total * news.value);
  }

  let bossPenaltyNote = '';
  if (!forceZeroScore && boss) {
    if (boss.effect === 'same_category_penalty') {
      const catCounts = { food: 0, drink: 0, goods: 0 };
      for (const c of selectedCards) {
        if (catCounts[c.category] !== undefined) catCounts[c.category] += 1;
      }
      const dupCount =
        Math.max(0, catCounts.food - 1) +
        Math.max(0, catCounts.drink - 1) +
        Math.max(0, catCounts.goods - 1);

      if (dupCount > 0) {
        const penaltyRate = Math.min(0.5, Number((dupCount * (boss.value || 0.1)).toFixed(2)));
        total = Math.round(total * (1 - penaltyRate));
        bossPenaltyNote = `🌀 同業內卷：重複分類 ${dupCount} 張，總分 -${Math.round(penaltyRate * 100)}%`;
      }
    } else if (boss.effect === 'final_score_mul') {
      const mul = boss.value || 0.75;
      total = Math.round(total * mul);
      bossPenaltyNote = `💸 週期縮量重稅：最終結帳金額 -${Math.round((1 - mul) * 100)}%`;
    }
  }

  if (commit) {
    state.money = simGold;
  }

  return {
    combo,
    chips: Math.round(chips),
    mult: Number(mult.toFixed(2)),
    total,
    goldSpent,
    goldGained,
    forceZeroScore,
    hasRandom,
    brokenUids: [...brokenSet],
    recycledUids: [...recycledSet],
    bossPenaltyNote,
    logs
  };
}
