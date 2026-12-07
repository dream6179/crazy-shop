import {
  calcStageTarget,
  getOccupiedPosterSlots,
  getWildcardCount,
  calcTragedyChance,
  getMinMoney,
  canAfford,
  getShopDiscountRate,
  isPosterActive,
  ensurePeriodSchedule
} from './state.js';
import { calculateCheckout, getEffectiveCardPrice } from './engine_poster.js';
import {
  calcInterest,
  getPackPrice,
  getSinglePrice,
  getRemoveCardCost,
  getPackDisplayMeta,
  ensurePeriodPacks
} from './engine_market.js';

const CAT_LABELS = {
  food: '食物',
  drink: '飲品',
  goods: '商品',
  wildcard: '全能萬能'
};

let toastTimer = null;
export function showToast(message, type = 'info') {
  let el = document.getElementById('pos-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'pos-toast';
    Object.assign(el.style, {
      position: 'fixed',
      bottom: '20px',
      left: '50%',
      transform: 'translateX(-50%)',
      padding: '10px 18px',
      borderRadius: '999px',
      fontWeight: '700',
      fontSize: '0.9rem',
      zIndex: '5000',
      boxShadow: '0 10px 25px rgba(15,23,42,0.2)',
      transition: 'opacity 0.25s ease',
      pointerEvents: 'none',
      maxWidth: '90vw',
      textAlign: 'center'
    });
    document.body.appendChild(el);
  }

  el.textContent = message;
  el.style.background =
    type === 'bad' ? '#dc2626' : type === 'good' ? '#059669' : '#0f172a';
  el.style.color = '#ffffff';
  el.style.opacity = '1';

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.style.opacity = '0';
  }, 3000);
}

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

function getPosterRuntimeBadge(p) {
  if (p.effectType === 'decay_mult') {
    const val = p.runtime?.currentMult ?? p.initialMult ?? 0;
    return `<div style="font-size:0.72rem;font-weight:800;color:#ea580c;margin-top:2px;">目前 +${val.toFixed(1)} 倍</div>`;
  }
  if (p.effectType === 'scale_on_card_add' || p.effectType === 'eat_right_poster') {
    const val = p.runtime?.bonusMult || 0;
    return `<div style="font-size:0.72rem;font-weight:800;color:#059669;margin-top:2px;">已累積 +${val.toFixed(2)} 倍</div>`;
  }
  if (p.effectType === 'scale_on_promo_use') {
    const val = p.runtime?.bonusChips || 0;
    return `<div style="font-size:0.72rem;font-weight:800;color:#0284c7;margin-top:2px;">已累積 +$${val}</div>`;
  }
  return '';
}

function renderBossBanner(state, cfg) {
  const newsBar = document.getElementById('ui-news-bar');
  if (!newsBar) return;

  let banner = document.getElementById('ui-boss-bar');
  if (!banner) {
    banner = document.createElement('section');
    banner.id = 'ui-boss-bar';
    Object.assign(banner.style, {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
      padding: '5px 12px',
      borderRadius: '10px',
      fontSize: '0.8rem',
      fontWeight: '700',
      flexShrink: '0'
    });
    newsBar.insertAdjacentElement('afterend', banner);
  }

  const activeBoss = state.activeBossRule;
  const previewBoss = state.periodBossRule;

  if (activeBoss) {
    banner.style.display = 'flex';
    banner.style.background = '#fef2f2';
    banner.style.border = '1.5px solid #ef4444';
    banner.style.color = '#991b1b';

    const extraDom =
      activeBoss.effect === 'dominant_category_debuff' && state.dominantCategory
        ? `（目前受影響分類：${CAT_LABELS[state.dominantCategory] || state.dominantCategory}）`
        : '';

    banner.innerHTML = `
      <span style="background:#dc2626;color:#fff;padding:2px 8px;border-radius:6px;white-space:nowrap;">
        🚨 Boss 考核生效中
      </span>
      <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${activeBoss.desc}${extraDom}">
        ${activeBoss.icon}【${activeBoss.name}】${activeBoss.desc}${extraDom}
      </span>
    `;
  } else if (previewBoss) {
    const bossStageNum = Math.ceil(state.stage / cfg.periodLength) * cfg.periodLength;
    banner.style.display = 'flex';
    banner.style.background = '#f8fafc';
    banner.style.border = '1px dashed #94a3b8';
    banner.style.color = '#475569';
    banner.innerHTML = `
      <span style="background:#475569;color:#fff;padding:2px 8px;border-radius:6px;white-space:nowrap;">
        👑 第 ${bossStageNum} 關 Boss 預告
      </span>
      <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${previewBoss.desc}">
        ${previewBoss.icon}【${previewBoss.name}】${previewBoss.desc}
      </span>
    `;
  } else {
    banner.style.display = 'none';
  }
}

export function renderAll(state, db, uiState, handlers) {
  const cfg = db.config;

  // 1. 頂部狀態列
  const isBossStage = !!state.activeBossRule;
  document.getElementById('ui-stage').textContent = isBossStage ? `${state.stage} (BOSS)` : state.stage;
  const remainInPeriod = cfg.periodLength - ((state.stage - 1) % cfg.periodLength);
  const pendingCount = state.pendingShopPerks?.length || 0;
  const pendingTag = pendingCount > 0 ? `・🎁待兌×${pendingCount}` : '';
  document.getElementById('ui-period-countdown').textContent = isBossStage
    ? `🔥 週期考核關${pendingTag}`
    : `檔期剩 ${remainInPeriod} 關${pendingTag}`;

  const moneyEl = document.getElementById('ui-money');
  moneyEl.textContent = state.money;
  moneyEl.style.color = state.money < 0 ? '#dc2626' : '';

  const estInterest = calcInterest(state.money, cfg, state);
  const minMoney = getMinMoney(state);
  const debtHint = minMoney < 0 ? `・透支${minMoney}` : '';
  document.getElementById('ui-interest-preview').textContent = `(+$${estInterest}息${debtHint})`;

  // 2. 經濟新聞條 ＋ Boss 考核條
  const newsBar = document.getElementById('ui-news-bar');
  const news = state.currentNews;
  newsBar.dataset.type = news.type || 'neutral';
  document.getElementById('ui-news-badge').textContent =
    news.type === 'good' ? '📈 景氣利多' : news.type === 'bad' ? '⚠️ 市場警報' : '📰 市場快報';
  document.getElementById('ui-news-text').textContent = `【${news.title}】${news.desc}`;
  const riskPct = Math.round(calcTragedyChance(state, cfg) * 100);
  document.getElementById('ui-risk-meter').textContent = `下期悲劇率 ${riskPct}%`;

  renderBossBanner(state, cfg);

  // 3. 海報牆
  renderPosters(state, cfg, handlers);

  // 4. 促銷卡槽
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
    const isSealed = !isPosterActive(p, state);
    const sellPrice = Math.max(2, Math.floor((p.shopPrice || 6) / 2));

    const el = document.createElement('div');
    el.className = `poster-card ${isFree ? 'is-free-slot' : ''} ${isCopy ? 'is-copy' : ''}`;
    el.title = isSealed ? `【本關被 Boss 封印失效】${p.desc}` : p.desc;

    if (isSealed) {
      el.style.opacity = '0.58';
      el.style.filter = 'grayscale(0.75)';
      el.style.borderColor = '#dc2626';
      el.style.background = '#fef2f2';
    }

    const sealedTag = isSealed
      ? `<div style="font-size:0.7rem;font-weight:800;color:#dc2626;background:#fee2e2;padding:2px 5px;border-radius:4px;margin-top:3px;text-align:center;">🔒 抽查封印失效</div>`
      : '';

    el.innerHTML = `
      <div>
        <div style="font-weight:800;font-size:0.84rem;">${p.icon} ${p.name}</div>
        ${sealedTag}
        <div style="font-size:0.71rem;color:#475569;margin-top:2px;">${p.desc}</div>
        ${getPosterRuntimeBadge(p)}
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

  const selectedCards = state.hand.filter(c => state.selectedUids.includes(c.uid));
  const preview = calculateCheckout(state, selectedCards, cfg, false);

  document.getElementById('ui-combo-name').textContent = preview.combo.name;
  document.getElementById('ui-calc-chips').textContent = `$${preview.chips}`;
  document.getElementById('ui-calc-mult').textContent = preview.forceZeroScore
    ? '0.0'
    : `${preview.hasRandom ? '~' : ''}${preview.mult.toFixed(1)}`;

  const warnBox = document.getElementById('ui-cost-warning');
  const warnings = [];
  if (preview.goldSpent > 0) warnings.push(`💸 預計消耗 -$${preview.goldSpent}`);
  if (preview.forceZeroScore) warnings.push(`⚠️ 【一鼓作氣】第 2 刀副作用：本筆得分歸 0！`);
  if (preview.bossPenaltyNote) warnings.push(preview.bossPenaltyNote);

  if (warnings.length > 0) {
    warnBox.classList.remove('hidden');
    warnBox.innerHTML = warnings.join(' ｜ ');
  } else {
    warnBox.classList.add('hidden');
  }

  document.getElementById('btn-checkout').disabled =
    selectedCards.length === 0 || state.handsLeft <= 0 || state.phase !== 'playing';

  const restockBtn = document.getElementById('btn-restock');
  const restockCost =
    state.activeBossRule?.effect === 'restock_cost' ? (state.activeBossRule.value || 3) : 0;
  restockBtn.textContent = restockCost > 0 ? `🔄 退貨補貨 (-$${restockCost})` : '🔄 退貨補貨';
  restockBtn.disabled =
    selectedCards.length === 0 ||
    state.discardsLeft <= 0 ||
    state.phase !== 'playing' ||
    (restockCost > 0 && !canAfford(state, restockCost));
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
    const effPrice = getEffectiveCardPrice(card, state.currentNews, state);
    const rawPrice = card.basePrice + (card.bonusPrice || 0);
    const priceDiffText =
      effPrice !== rawPrice ? ` <small style="color:#64748b;text-decoration:line-through;">$${rawPrice}</small>` : '';

    const el = document.createElement('div');
    el.className = `game-card cat-${card.category} ${isSelected ? 'selected' : ''}`;
    if (uiState.activePromoUid) {
      el.style.outline = '2px dashed #f97316';
    }

    const recycledTag = card.recycledThisStage
      ? `<span title="本關已觸發過回收" style="font-size:0.68rem;opacity:0.6;">♻️已用</span>`
      : '';

    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span class="card-cat-tag">${CAT_LABELS[card.category] || card.category}</span>
        <span>${recycledTag}${card.attachedGift ? `<span title="已貼附贈品：${card.attachedGift.name}">${card.attachedGift.icon}</span>` : ''}</span>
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

// ================= 3 關排班表（門市公休決策視窗） =================

export function renderScheduleModal(state, db, handlers) {
  const cfg = db.config;
  const schedule = ensurePeriodSchedule(state, db);
  const periodNum = schedule.periodIndex + 1;
  const startNum = schedule.stages[0].stageNum;
  const endNum = schedule.stages[schedule.stages.length - 1].stageNum;

  document.getElementById('ui-schedule-period').textContent =
    `📅 第 ${periodNum} 檔期排班表（第 ${startNum} ～ ${endNum} 關）`;
  document.getElementById('ui-schedule-money').textContent = state.money;
  document.getElementById('ui-schedule-news').textContent =
    `📰 本檔期市場：【${state.currentNews.title}】${state.currentNews.desc}`;

  // 顯示已累積的公休商店福利與臨時戰力
  const pendingBar = document.getElementById('ui-schedule-pending');
  const pills = [];
  for (const perk of state.pendingShopPerks || []) {
    pills.push(`${perk.icon} ${perk.name}（下家商店兌現）`);
  }
  if (state.doubleNextPerk) pills.push('✨ 下次公休福利翻倍 ×2');
  if ((state.bossBountyBonus || 0) > 0) pills.push(`🏆 Boss 懸賞 +$${state.bossBountyBonus}`);
  if ((state.nextStageBuffs?.extraHands || 0) > 0) {
    pills.push(`⚡ 下關結帳 +${state.nextStageBuffs.extraHands}`);
  }
  if ((state.nextStageBuffs?.extraHandSize || 0) > 0) {
    pills.push(`📦 下關手牌 +${state.nextStageBuffs.extraHandSize}`);
  }
  if ((state.nextStageBuffs?.bossTargetReduction || 0) > 0) {
    pills.push(`🧼 Boss 目標 -${Math.round(state.nextStageBuffs.bossTargetReduction * 100)}%`);
  }

  if (pills.length > 0) {
    pendingBar.classList.remove('hidden');
    pendingBar.innerHTML =
      `<span>🎁 已累積公休福利：</span>` +
      pills.map(t => `<span class="pending-pill">${t}</span>`).join('');
  } else {
    pendingBar.classList.add('hidden');
  }

  // 渲染 3 關排班卡片
  const grid = document.getElementById('schedule-grid');
  grid.innerHTML = '';
  const boss = state.periodBossRule;

  schedule.stages.forEach(entry => {
    const isCurrent = entry.stageNum === state.stage;
    const baseTarget = calcStageTarget(cfg, entry.stageNum);
    let estTarget = baseTarget;
    if (entry.isBoss && boss) {
      let mul = boss.effect === 'target_mul' ? (boss.value || 1.4) : 1;
      if (state.nextStageBuffs?.bossTargetReduction > 0) {
        mul *= Math.max(0.5, 1 - state.nextStageBuffs.bossTargetReduction);
      }
      estTarget = Math.round((baseTarget * mul) / 10) * 10;
    }

    const statusText =
      entry.status === 'cleared'
        ? '✅ 已營業達標'
        : entry.status === 'skipped'
          ? '🏖️ 已公休跳關'
          : isCurrent
            ? (entry.isBoss ? '🚨 強制開門考核' : '👉 當前班次')
            : '⏳ 待排班';

    const card = document.createElement('div');
    card.className = [
      'schedule-card',
      isCurrent ? 'is-current' : '',
      entry.isBoss ? 'is-boss' : '',
      entry.status === 'cleared' ? 'is-done' : '',
      entry.status === 'skipped' ? 'is-skipped' : ''
    ].join(' ');

    const bodyHtml = entry.isBoss
      ? `
        <div class="perk-preview-box is-boss-box">
          <div style="font-weight:900;margin-bottom:3px;">
            ${boss ? `${boss.icon} Boss：${boss.name}` : '👑 週期結算考核'}
          </div>
          <div>${boss ? boss.desc : '強制開門迎戰本週期總結算！'}</div>
          <div style="margin-top:4px;font-weight:800;color:#b91c1c;">🔒 週期考核不可公休，打贏後兌現所有商店福利！</div>
        </div>
      `
      : `
        <div class="perk-preview-box">
          <div style="font-weight:900;margin-bottom:3px;">
            🏖️ 本關公休福利：${entry.perk ? `${entry.perk.icon} ${entry.perk.name}` : '無'}
          </div>
          <div>${entry.perk ? entry.perk.desc : ''}</div>
        </div>
      `;

    let actionsHtml = '';
    if (isCurrent) {
      actionsHtml = `
        <div class="schedule-actions">
          <button class="btn-primary btn-block" data-act="open">
            ${entry.isBoss ? '🔥 開門迎戰 Boss' : '🏪 照常開門營業'}
          </button>
          ${
            entry.isBoss
              ? ''
              : `<button class="btn-secondary btn-block" data-act="skip">🏖️ 門市公休（跳關領福利）</button>`
          }
        </div>
      `;
    } else {
      actionsHtml = `<div style="font-size:0.75rem;color:#94a3b8;text-align:center;">${statusText}</div>`;
    }

    card.innerHTML = `
      <div>
        <div class="schedule-head">
          <span class="schedule-stage-label">${entry.isBoss ? '👑 ' : ''}第 ${entry.stageNum} 關</span>
          <span class="schedule-status-badge">${statusText}</span>
        </div>
        <div class="schedule-target" style="margin:6px 0;">
          營業額目標：<strong>$${estTarget}</strong>
        </div>
        ${bodyHtml}
      </div>
      ${actionsHtml}
    `;

    const btnOpen = card.querySelector('[data-act="open"]');
    const btnSkip = card.querySelector('[data-act="skip"]');
    if (btnOpen) btnOpen.onclick = () => handlers.onScheduleStartStage();
    if (btnSkip) btnSkip.onclick = () => handlers.onScheduleSkipStage();

    grid.appendChild(card);
  });
}

// ================= 打烊批發商店 =================

export function renderShopModal(state, db, handlers) {
  const cfg = db.config;
  ensurePeriodPacks(state, db);

  const minMoney = getMinMoney(state);
  const discountPct = Math.round(getShopDiscountRate(state) * 100);
  const holidayMul = state.shop.holidayDiscountMul ?? 1;
  const walletText = minMoney < 0 ? `${state.money} (可透支至 ${minMoney})` : `${state.money}`;
  document.getElementById('ui-shop-money').textContent = walletText;

  // 顯示公休福利一次兌現看板
  const perksBanner = document.getElementById('shop-perks-banner');
  if (perksBanner) {
    const logs = state.shop.appliedPerksLog || [];
    if (logs.length > 0) {
      perksBanner.classList.remove('hidden');
      perksBanner.innerHTML =
        `<strong>🎉 公休福利已在本商店爆發兌現：</strong>` +
        logs.map(l => `<div>• ${l}</div>`).join('');
    } else {
      perksBanner.classList.add('hidden');
    }
  }

  // 刷新貨架按鈕（支援多次免費刷新）
  const freeRerolls = state.shop.freeRerollsLeft || 0;
  const rerollCost = freeRerolls > 0 ? 0 : state.shop.rerollCost;
  const rerollBtn = document.getElementById('btn-shop-reroll');
  rerollBtn.innerHTML =
    freeRerolls > 0
      ? `🎲 免費刷新 (剩 <span id="ui-reroll-cost">${freeRerolls}</span> 次)`
      : `🎲 刷新貨架 ($<span id="ui-reroll-cost">${rerollCost}</span>)`;

  // 銷毀滯銷商品按鈕（支援免費清倉與多次疊加）
  const removeCost = getRemoveCardCost(state, cfg);
  const removeLeft = state.shop.removeLeft ?? 0;
  const removeBtn = document.getElementById('btn-remove-card');
  removeBtn.innerHTML =
    removeLeft <= 0
      ? `🗑️ 今晚已銷毀 (<span id="ui-remove-cost">0</span>)`
      : removeCost === 0
        ? `🗑️ 免費銷毀商品 ($<span id="ui-remove-cost">0</span>・剩${removeLeft}次)`
        : `🗑️ 銷毀滯銷商品 ($<span id="ui-remove-cost">${removeCost}</span>)`;

  const stagesUntilPackRefresh = cfg.periodLength - ((state.stage - 1) % cfg.periodLength);
  const packTitleEl = document.querySelector('#modal-shop .shop-section h3');
  if (packTitleEl) {
    const tags = [];
    if (discountPct > 0) tags.push(`🏷️ 貴賓 -${discountPct}%`);
    if (holidayMul < 1) tags.push(`🔥 公休特賣 ${Math.round(holidayMul * 100)}%`);
    const tagStr = tags.length > 0 ? `・${tags.join(' / ')}` : '';
    packTitleEl.innerHTML = `🎁 週期批發卡包 <small>每 ${cfg.periodLength} 關刷新一次（剩 ${stagesUntilPackRefresh} 關補貨${tagStr}）</small>`;
  }

  const hintEl = document.getElementById('ui-shop-news-hint');
  const nextIsBoss = (state.stage + 1) % cfg.periodLength === 0;
  if (nextIsBoss && state.periodBossRule) {
    hintEl.textContent = `🚨 下一關是週期 Boss 考核：【${state.periodBossRule.name}】${state.periodBossRule.desc}`;
  } else if (state.nextNews) {
    hintEl.textContent = `📺 下期預告：【${state.nextNews.title}】${state.nextNews.desc}`;
  } else {
    hintEl.textContent = `目前檔期：【${state.currentNews.title}】`;
  }

  // 1. 四種週期卡包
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
        <button class="${meta.tier === 'premium' ? 'btn-primary' : 'btn-secondary'} btn-block" ${remain <= 0 || !canAfford(state, price) ? 'disabled' : ''}>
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
    const price = getSinglePrice(entry, state);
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
      <button class="btn-secondary btn-block" ${entry.sold || !canAfford(state, price) ? 'disabled' : ''}>
        ${entry.sold ? '已購入' : `購入 ($${price})`}
      </button>
    `;
    card.querySelector('button').onclick = () => handlers.onBuySingle(entry.uid);
    singlesEl.appendChild(card);
  });

  rerollBtn.disabled = !canAfford(state, rerollCost);
  removeBtn.disabled =
    removeLeft <= 0 || !canAfford(state, removeCost) || state.masterDeck.length <= 5;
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
