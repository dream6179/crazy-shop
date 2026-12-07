import {
  getOccupiedPosterSlots,
  getWildcardCount,
  calcTragedyChance
} from './state.js';
import { calculateCheckout, getEffectiveCardPrice } from './engine_poster.js';
import { calcInterest, getPackPrice, getPackDisplayMeta, ensurePeriodPacks } from './engine_market.js';

const CAT_LABELS = {
  food: '食物',
  drink: '飲品',
  goods: '商品',
  wildcard: '全能萬能'
};

function renderTraitBadges(traits = []) {
  if (!traits || traits.length === 0) return '';
  return `<div class="trait-list">${traits
    .map(t => {
      const cls =
        t.style === 'cost' ? 'trait-cost' : t.style === 'shield' ? 'trait-shield' : '';
      return `<span class="trait-badge ${cls}" title="${t.name}：${t.desc}">${t.badge}</span>`;
    })
    .join('')}</div>`;
}

export function renderAll(state, db, uiState, handlers) {
  const cfg = db.config;

  // 1. 頂部狀態列
  document.getElementById('ui-stage').textContent = state.stage;
  const remainInPeriod = cfg.periodLength - ((state.stage - 1) % cfg.periodLength);
  document.getElementById('ui-period-countdown').textContent = `檔期剩 ${remainInPeriod} 關`;
  document.getElementById('ui-money').textContent = state.money;
  const estInterest = calcInterest(state.money, cfg);
  document.getElementById('ui-interest-preview').textContent = `(+$${estInterest}息)`;

  // 2. 經濟新聞條
  const newsBar = document.getElementById('ui-news-bar');
  const news = state.currentNews;
  newsBar.dataset.type = news.type || 'neutral';
  document.getElementById('ui-news-badge').textContent =
    news.type === 'good' ? '📈 景氣利多' : news.type === 'bad' ? '⚠️ 市場警報' : '📰 市場快報';
  document.getElementById('ui-news-text').textContent = `【${news.title}】${news.desc}`;
  const riskPct = Math.round(calcTragedyChance(state, cfg) * 100);
  document.getElementById('ui-risk-meter').textContent = `下期悲劇率 ${riskPct}%`;

  // 3. 海報牆（含左右換位與賣出）
  renderPosters(state, cfg, handlers);

  // 4. 促銷卡槽（禮券 / 贈品）
  renderPromos(state, cfg, uiState, handlers);

  // 5. 收銀機即時預覽計分板
  renderRegister(state, cfg);

  // 6. 貨架手牌
  renderHand(state, cfg, uiState, handlers);
}

function renderPosters(state, cfg, handlers) {
  const wall = document.getElementById('poster-wall');
  const occupied = getOccupiedPosterSlots(state);
  const freeCount = state.posters.length - occupied;
  document.getElementById('ui-poster-count').textContent =
    freeCount > 0 ? `${occupied} / ${cfg.maxPosterSlots} (+${freeCount}免佔)` : `${occupied} / ${cfg.maxPosterSlots}`;

  if (state.posters.length === 0) {
    wall.innerHTML = `<div class="panel-hint" style="margin:auto;">尚未掛上海報，打烊後記得到批發商店進貨！</div>`;
    return;
  }

  wall.innerHTML = '';
  state.posters.forEach((p, idx) => {
    const isFree = p.traits?.some(t => t.effect === 'free_slot');
    const isCopy = p.effectType === 'copy_left' || p.effectType === 'copy_right';
    const sellPrice = Math.max(2, Math.floor((p.shopPrice || 6) / 2));

    const el = document.createElement('div');
    el.className = `poster-card ${isFree ? 'is-free-slot' : ''} ${isCopy ? 'is-copy' : ''}`;
    el.title = p.desc;
    el.innerHTML = `
      <div>
        <div style="font-weight:800;font-size:0.86rem;">${p.icon} ${p.name}</div>
        <div style="font-size:0.72rem;color:#475569;margin-top:3px;">${p.desc}</div>
        ${renderTraitBadges(p.traits)}
      </div>
      <div class="poster-controls">
        <button data-act="left" ${idx === 0 ? 'disabled' : ''} title="向左移動">◀</button>
        <button data-act="right" ${idx === state.posters.length - 1 ? 'disabled' : ''} title="向右移動">▶</button>
        <button data-act="sell" title="轉賣換現金">賣$${sellPrice}</button>
      </div>
    `;

    el.querySelector('[data-act="left"]').onclick = () => handlers.onMovePoster(idx, -1);
    el.querySelector('[data-act="right"]').onclick = () => handlers.onMovePoster(idx, 1);
    el.querySelector('[data-act="sell"]').onclick = () => handlers.onSellPoster(idx, sellPrice);
    wall.appendChild(el);
  });
}

function renderPromos(state, cfg, uiState, handlers) {
  const box = document.getElementById('promo-slots');
  document.getElementById('ui-promo-count').textContent = `${state.promos.length} / ${cfg.maxPromoSlots}`;

  if (state.promos.length === 0) {
    box.innerHTML = `<div class="panel-hint" style="margin:auto;">目前無禮券或贈品</div>`;
    return;
  }

  box.innerHTML = '';
  state.promos.forEach(p => {
    const active = uiState.activePromoUid === p.uid;
    const el = document.createElement('div');
    el.className = 'promo-card';
    if (active) {
      el.style.borderColor = '#f97316';
      el.style.background = '#ffedd5';
    }
    el.innerHTML = `
      <div>
        <div style="font-weight:800;">${p.icon} ${p.name}</div>
        <div style="font-size:0.72rem;color:#475569;margin-top:3px;">${p.desc}</div>
      </div>
      <button class="${active ? 'btn-primary' : 'btn-outline'}" style="padding:4px 8px;font-size:0.75rem;">
        ${active ? '👇 請點選一張手牌' : '使用'}
      </button>
    `;
    el.querySelector('button').onclick = () => handlers.onTogglePromo(p.uid);
    box.appendChild(el);
  });
}

function renderRegister(state, cfg) {
  document.getElementById('ui-current-score').textContent = `$${state.score}`;
  document.getElementById('ui-target-score').textContent = `$${state.targetScore}`;
  document.getElementById('ui-hands-left').textContent = state.handsLeft;
  document.getElementById('ui-discards-left').textContent = state.discardsLeft;

  const pct = Math.min(100, Math.round((state.score / state.targetScore) * 100));
  document.getElementById('ui-score-bar').style.width = `${pct}%`;

  // 依據手牌目前順序抓出選中的卡片
  const selectedCards = state.hand.filter(c => state.selectedUids.includes(c.uid));
  const preview = calculateCheckout(state, selectedCards, cfg, false);

  document.getElementById('ui-combo-name').textContent = preview.combo.name;
  document.getElementById('ui-calc-chips').textContent = `$${preview.chips}`;
  document.getElementById('ui-calc-mult').textContent = preview.mult.toFixed(1);

  const warnBox = document.getElementById('ui-cost-warning');
  if (preview.goldSpent > 0) {
    warnBox.classList.remove('hidden');
    document.getElementById('ui-est-cost').textContent = preview.goldSpent;
  } else {
    warnBox.classList.add('hidden');
  }

  document.getElementById('btn-checkout').disabled =
    selectedCards.length === 0 || state.handsLeft <= 0 || state.phase !== 'playing';
  document.getElementById('btn-restock').disabled =
    selectedCards.length === 0 || state.discardsLeft <= 0 || state.phase !== 'playing';
}

function renderHand(state, cfg, uiState, handlers) {
  const container = document.getElementById('hand-container');
  document.getElementById('ui-selected-count').textContent =
    `已選 ${state.selectedUids.length} / ${cfg.maxSelect}`;
  document.getElementById('ui-deck-count').textContent =
    `${state.drawPile.length} / ${state.masterDeck.length}`;

  container.innerHTML = '';
  state.hand.forEach(card => {
    const isSelected = state.selectedUids.includes(card.uid);
    const effPrice = getEffectiveCardPrice(card, state.currentNews);
    const rawPrice = card.basePrice + (card.bonusPrice || 0);
    const priceDiffText =
      effPrice !== rawPrice ? ` <small style="color:#64748b;text-decoration:line-through;">$${rawPrice}</small>` : '';

    const el = document.createElement('div');
    el.className = `game-card cat-${card.category} ${isSelected ? 'selected' : ''}`;
    if (uiState.activePromoUid) {
      el.style.outline = '2px dashed #f97316';
    }

    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span class="card-cat-tag">${CAT_LABELS[card.category] || card.category}</span>
        ${card.attachedGift ? `<span title="已貼附贈品：${card.attachedGift.name}">${card.attachedGift.icon}</span>` : ''}
      </div>
      <div class="card-icon">${card.icon}</div>
      <div class="card-name">${card.name}</div>
      <div class="card-price">$${effPrice}${priceDiffText}</div>
      ${renderTraitBadges(card.traits)}
    `;

    el.onclick = () => handlers.onCardClick(card.uid);
    container.appendChild(el);
  });
}

export function renderShopModal(state, db, handlers) {
  const cfg = db.config;
  ensurePeriodPacks(state, db);

  document.getElementById('ui-shop-money').textContent = state.money;
  document.getElementById('ui-reroll-cost').textContent = state.shop.rerollCost;
  document.getElementById('ui-remove-cost').textContent = cfg.removeCardCost;

  const stagesUntilPackRefresh = cfg.periodLength - ((state.stage - 1) % cfg.periodLength);
  const packTitleEl = document.querySelector('#modal-shop .shop-section h3');
  if (packTitleEl) {
    packTitleEl.innerHTML = `🎁 週期批發卡包 <small>每 ${cfg.periodLength} 關刷新一次（剩 ${stagesUntilPackRefresh} 關補貨）</small>`;
  }

  const hintEl = document.getElementById('ui-shop-news-hint');
  if (state.nextNews) {
    hintEl.textContent = `📺 下期預告：【${state.nextNews.title}】${state.nextNews.desc}`;
  } else {
    hintEl.textContent = `目前檔期：【${state.currentNews.title}】`;
  }

  // 1. 四種週期卡包（貴/便宜 × 商品/海報）
  const packsEl = document.getElementById('shop-packs');
  packsEl.innerHTML = '';
  ['product_premium', 'product_cheap', 'poster_premium', 'poster_cheap'].forEach(packKey => {
    const meta = getPackDisplayMeta(packKey, state, cfg);
    const bought = state.packPeriod.bought[packKey] || 0;
    const remain = meta.limitPerPeriod - bought;
    const price = getPackPrice(packKey, state, cfg);

    const card = document.createElement('div');
    card.className = `shop-item pack-tier-${meta.tier}`;
    card.innerHTML = `
      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
          <span style="font-size:1.3rem;">${meta.icon}</span>
          <span class="pack-tag ${meta.tier === 'premium' ? 'tag-premium' : 'tag-cheap'}">${meta.tagText}</span>
        </div>
        <strong style="font-size:0.92rem;display:block;margin-top:4px;">${meta.displayName}</strong>
        <p style="font-size:0.75rem;color:#475569;margin-top:3px;">${meta.desc}</p>
      </div>
      <div>
        <div style="font-size:0.74rem;color:#64748b;margin-bottom:5px;">本週期剩餘：${remain} / ${meta.limitPerPeriod} 包</div>
        <button class="${meta.tier === 'premium' ? 'btn-primary' : 'btn-secondary'} btn-block" ${remain <= 0 || state.money < price ? 'disabled' : ''}>
          ${remain <= 0 ? '本週期已售罄' : `購買開包 ($${price})`}
        </button>
      </div>
    `;
    card.querySelector('button').onclick = () => handlers.onBuyPack(packKey);
    packsEl.appendChild(card);
  });

  // 2. 今日批發特惠單品
  const singlesEl = document.getElementById('shop-singles');
  singlesEl.innerHTML = '';
  state.shop.singles.forEach(entry => {
    const d = entry.data;
    const kindTag = entry.kind === 'poster' ? '📌海報' : entry.kind === 'promo' ? '🎟️促銷' : '🛒商品';
    const card = document.createElement('div');
    card.className = 'shop-item';
    card.innerHTML = `
      <div>
        <span style="font-size:0.72rem;font-weight:700;color:#f97316;">${kindTag}</span>
        <div style="font-weight:800;margin-top:2px;">${d.icon} ${d.name}</div>
        <p style="font-size:0.76rem;color:#475569;margin-top:4px;">
          ${d.desc || `基礎單價 $${d.basePrice}`}
        </p>
      </div>
      <button class="btn-secondary btn-block" ${entry.sold || state.money < entry.price ? 'disabled' : ''}>
        ${entry.sold ? '已購入' : `購入 ($${entry.price})`}
      </button>
    `;
    card.querySelector('button').onclick = () => handlers.onBuySingle(entry.uid);
    singlesEl.appendChild(card);
  });

  document.getElementById('btn-shop-reroll').disabled = state.money < state.shop.rerollCost;
  document.getElementById('btn-remove-card').disabled =
    state.shop.removeUsed || state.money < cfg.removeCardCost || state.masterDeck.length <= 5;
}

export function renderPackModal(packMeta, choices, onPick) {
  document.getElementById('ui-pack-title').textContent =
    `✨ 開啟【${packMeta.displayName}】(${packMeta.tagText})`;
  const descEl = document.querySelector('#modal-pack .modal-desc');
  if (descEl) {
    descEl.textContent = `請從以下 ${choices.length} 張卡片中挑選 1 張加入庫存：`;
  }

  const box = document.getElementById('pack-choices');
  box.style.gridTemplateColumns = `repeat(${Math.min(choices.length, 4)}, minmax(0, 1fr))`;
  box.innerHTML = '';

  choices.forEach((choice, idx) => {
    const it = choice.item;
    const card = document.createElement('div');
    card.className = 'shop-item';
    card.innerHTML = `
      <div>
        <div style="font-size:1.7rem;text-align:center;">${it.icon}</div>
        <div style="font-weight:800;text-align:center;margin:4px 0;">${it.name}</div>
        <div style="font-size:0.76rem;color:#475569;text-align:center;">
          ${choice.kind === 'product' ? `基礎單價 $${it.basePrice}` : it.desc}
        </div>
        ${renderTraitBadges(it.traits)}
      </div>
      <button class="btn-primary btn-block" style="margin-top:8px;">選擇這張</button>
    `;
    card.querySelector('button').onclick = () => onPick(idx);
    box.appendChild(card);
  });
}

export function renderDeckModal(state, db, removeMode = false, onRemoveCard = null) {
  document.getElementById('ui-wildcard-count').textContent =
    getWildcardCount(state, db.special.wildcard.id);

  const list = document.getElementById('deck-list');
  list.innerHTML = '';

  state.masterDeck.forEach(card => {
    const el = document.createElement('div');
    el.className = `game-card cat-${card.category}`;
    el.style.width = '100%';
    el.style.minHeight = '136px';
    el.innerHTML = `
      <span class="card-cat-tag">${CAT_LABELS[card.category] || card.category}</span>
      <div class="card-icon" style="font-size:1.6rem;">${card.icon}</div>
      <div class="card-name">${card.name}</div>
      <div class="card-price">$${card.basePrice + (card.bonusPrice || 0)}</div>
      ${renderTraitBadges(card.traits)}
      ${removeMode ? `<button class="btn-danger-outline" style="padding:4px;font-size:0.75rem;margin-top:4px;">🗑️ 銷毀</button>` : ''}
    `;
    if (removeMode && onRemoveCard) {
      el.querySelector('button').onclick = () => onRemoveCard(card.uid);
    }
    list.appendChild(el);
  });
}
