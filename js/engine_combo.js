const BASIC_CATS = ['food', 'drink', 'goods'];

export function cardHasCategory(card, category) {
  if (card.category === category) return true;
  if (BASIC_CATS.includes(category) && card.traits?.some(t => t.effect === 'counts_as_all')) {
    return true;
  }
  return Array.isArray(card.countsAs) && card.countsAs.includes(category);
}

export function evaluateCombo(selectedCards, config) {
  const comboMap = new Map(config.combos.map(c => [c.id, c]));

  if (!selectedCards || selectedCards.length === 0) {
    return {
      id: 'none',
      name: '請挑選商品刷條碼',
      baseChips: 0,
      baseMult: 1.0
    };
  }

  const count = selectedCards.length;
  const hasGift = selectedCards.some(c => !!c.attachedGift);

  let foodCount = 0;
  let drinkCount = 0;
  let goodsCount = 0;

  for (const c of selectedCards) {
    if (cardHasCategory(c, 'food')) foodCount++;
    if (cardHasCategory(c, 'drink')) drinkCount++;
    if (cardHasCategory(c, 'goods')) goodsCount++;
  }

  // 1. 全店豪華大禮包：同時含 食物 + 飲品 + 商品 + 贈品（至少出 2 張卡）
  if (count >= 2 && foodCount > 0 && drinkCount > 0 && goodsCount > 0 && hasGift) {
    return comboMap.get('grand_bundle');
  }

  // 2. 活動限定特餐：食物 + 贈品
  if (foodCount > 0 && hasGift) {
    return comboMap.get('event_meal');
  }

  // 3. 箱購大單：3 張以上同分類
  if (foodCount >= 3 || drinkCount >= 3 || goodsCount >= 3) {
    return comboMap.get('bulk_order');
  }

  // 4. 超值套餐：食物 + 飲品（至少出 2 張卡）
  if (count >= 2 && foodCount > 0 && drinkCount > 0) {
    return comboMap.get('value_meal');
  }

  // 5. 銅板加購：飲品 + 任意其他卡片
  if (count >= 2 && drinkCount > 0) {
    return comboMap.get('drink_addon');
  }

  // 6. 單品零買
  return comboMap.get('single');
}
