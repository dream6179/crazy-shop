import { evaluateCombo, cardHasCategory } from './engine_combo.js';

function isCopyPoster(poster) {
  return poster && (poster.effectType === 'copy_left' || poster.effectType === 'copy_right');
}

// 計算單張商品在「當前經濟新聞」下的實際底價
export function getEffectiveCardPrice(card, news) {
  let price = card.basePrice + (card.bonusPrice || 0);
  const isImmune = card.traits?.some(t => t.effect === 'immune_bad_news');

  if (!news || news.effect === 'none') return Math.max(0, Math.round(price));

  const isBad = news.type === 'bad';
  if (isBad && isImmune) return Math.max(0, Math.round(price));

  if (news.effect === 'all_price_flat') {
    price += news.value;
  } else if (news.effect === 'category_price_mul') {
    if (cardHasCategory(card, news.targetCategory)) {
      price *= news.value;
    }
  }

  return Math.max(0, Math.round(price));
}

/**
 * 完整模擬或執行一次結帳
 * @param {object} state - 遊戲狀態
 * @param {array} selectedCards - 本次選中的手牌陣列（已照左到右排列）
 * @param {object} config - config.json
 * @param {boolean} commit - false 為即時預覽；true 為正式結算（會扣錢與永久成長）
 */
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
      logs: []
    };
  }

  let chips = combo.baseChips;
  let mult = combo.baseMult;
  let simGold = state.money;
  let goldSpent = 0;
  let goldGained = 0;
  const logs = [];
  const news = state.currentNews;

  // ===== 階段一：逐張掃描手牌（由左至右嚴格扣款） =====
  for (const card of selectedCards) {
    const unitPrice = getEffectiveCardPrice(card, news);
    let repeatTimes = 1;

    // 檢查雙面刃「買一送一倒貼」是否付得起錢
    const retriggerTrait = card.traits?.find(t => t.effect === 'burn_retrigger');
    if (retriggerTrait && simGold >= retriggerTrait.goldCost) {
      simGold -= retriggerTrait.goldCost;
      goldSpent += retriggerTrait.goldCost;
      repeatTimes = 2;
      logs.push(`${card.name} 倒貼 -$${retriggerTrait.goldCost}，觸發連擊！`);
    }

    for (let r = 0; r < repeatTimes; r++) {
      chips += unitPrice;

      // 商品詞條
      for (const trait of card.traits || []) {
        if (trait.effect === 'gain_gold') {
          simGold += trait.value;
          goldGained += trait.value;
        } else if (trait.effect === 'add_mult') {
          mult += trait.value;
        } else if (trait.effect === 'burn_mult_mul') {
          if (simGold >= trait.goldCost) {
            simGold -= trait.goldCost;
            goldSpent += trait.goldCost;
            mult *= trait.value;
            logs.push(`${card.name} 賠本搶市 -$${trait.goldCost}，倍率 ×${trait.value}`);
          }
        } else if (trait.effect === 'grow_price' && commit) {
          card.bonusPrice = (card.bonusPrice || 0) + trait.value;
        }
      }

      // 貼附的贈品效果（只在第一次計分時觸發）
      if (r === 0 && card.attachedGift) {
        if (card.attachedGift.multAdd) mult += card.attachedGift.multAdd;
        if (card.attachedGift.multMul) mult *= card.attachedGift.multMul;
      }
    }
  }

  // ===== 階段二：海報牆由左至右依序執行（含左右複製與互指防呆） =====
  const posters = state.posters || [];

  const runPosterBody = (target, sourceName) => {
    if (!target) return;

    switch (target.effectType) {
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
        if (simGold >= target.goldCost) {
          simGold -= target.goldCost;
          goldSpent += target.goldCost;
          mult *= target.multMul;
          logs.push(`${sourceName} 消耗 -$${target.goldCost}，倍率 ×${target.multMul}`);
        }
        break;
      }
      case 'burn_category_chips': {
        const matched = selectedCards.filter(c => cardHasCategory(c, target.targetCategory));
        if (matched.length > 0 && simGold >= target.goldCost) {
          simGold -= target.goldCost;
          goldSpent += target.goldCost;
          const extra = matched.reduce(
            (sum, c) => sum + getEffectiveCardPrice(c, news) * (target.chipsMul - 1),
            0
          );
          chips += Math.round(extra);
          logs.push(`${sourceName} 消耗 -$${target.goldCost}，商品額暴增 +$${Math.round(extra)}`);
        }
        break;
      }
      default:
        break;
    }
  };

  for (let i = 0; i < posters.length; i++) {
    const poster = posters[i];

    // 先執行海報本身附帶的隨機詞條
    for (const trait of poster.traits || []) {
      if (trait.effect === 'add_chips') chips += trait.value;
      if (trait.effect === 'add_mult') mult += trait.value;
      if (trait.effect === 'gain_gold') {
        simGold += trait.value;
        goldGained += trait.value;
      }
    }

    // 處理左右複製海報（互指另一張複製海報則安全空白跳過）
    if (poster.effectType === 'copy_left') {
      const target = posters[i - 1];
      if (target && !isCopyPoster(target)) {
        runPosterBody(target, `${poster.name}➔${target.name}`);
      }
    } else if (poster.effectType === 'copy_right') {
      const target = posters[i + 1];
      if (target && !isCopyPoster(target)) {
        runPosterBody(target, `${poster.name}➔${target.name}`);
      }
    } else {
      runPosterBody(poster, poster.name);
    }
  }

  // ===== 階段三：全局經濟新聞倍率修正 =====
  if (news && news.effect === 'combo_mult_mul' && news.targetCombos?.includes(combo.id)) {
    mult *= news.value;
  }

  let total = Math.round(chips * mult);
  if (news && news.effect === 'final_score_mul') {
    total = Math.round(total * news.value);
  }

  // 正式結算時寫回金幣變動
  if (commit) {
    state.money = Math.max(0, simGold);
  }

  return {
    combo,
    chips: Math.round(chips),
    mult: Number(mult.toFixed(2)),
    total,
    goldSpent,
    goldGained,
    logs
  };
}
