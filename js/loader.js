export async function loadGameData() {
  const files = {
    config: './data/config.json',
    food: './data/cards_food.json',
    drink: './data/cards_drink.json',
    goods: './data/cards_goods.json',
    special: './data/cards_special.json',
    posters: './data/posters.json',
    traits: './data/traits.json',
    news: './data/news_events.json',
    bossRules: './data/boss_rules.json',
    holidayPerks: './data/holiday_perks.json'
  };

  const entries = Object.entries(files);
  const results = await Promise.all(
    entries.map(async ([key, url]) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`無法載入設定檔：${url} (${res.status})`);
      return [key, await res.json()];
    })
  );

  const db = Object.fromEntries(results);

  db.allProducts = [...db.food, ...db.drink, ...db.goods];
  db.productMap = new Map(db.allProducts.map(c => [c.id, c]));
  db.productMap.set(db.special.wildcard.id, db.special.wildcard);

  db.posterMap = new Map(db.posters.map(p => [p.id, p]));
  db.promoMap = new Map(db.special.promos.map(p => [p.id, p]));
  db.newsMap = new Map(db.news.map(n => [n.id, n]));
  db.bossRuleMap = new Map(db.bossRules.map(b => [b.id, b]));
  db.holidayPerkMap = new Map(db.holidayPerks.map(h => [h.id, h]));

  return db;
}
