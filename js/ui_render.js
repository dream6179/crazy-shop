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

function getPosterRuntimeText(p) {
  if (p.effectType === 'decay_mult') {
    const val = p.runtime?.currentMult ?? p.initialMult ?? 0;
    return `目前加成：+${val.toFixed(1)} 倍率`;
  }
  if (p.effectType === 'scale_on_card_add' || p.effectType === 'eat_right_poster') {
    const val = p.runtime?.bonusMult || 0;
    return `已永久累積：+${val.toFixed(2)} 倍率`;
  }
  if (p.effectType === 'scale_on_promo_use') {
    const val = p.runtime?.bonusChips || 0;
    return `已永久累積：+$${val} 商品額`;
  }
  return '';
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
    ? `🔥 考核關${pendingTag}`
    : `檔期剩 ${remainInPeriod} 關${pendingTag}`;

  const moneyEl = document.getElementById('ui-money');
  moneyEl.textContent = state.money;
  moneyEl.style.color = state.money < 0 ? '#dc2626' : '';

  const estInterest = calcInterest(state.money, cfg, state);
  const minMoney = getMinMoney(state);
  const debtHint = minMoney < 0 ? `・透支${minMoney}` : '';
  document.getElementById('ui-interest-preview').textContent = `(+$${estInterest}息${debtHint})`;

  // 2. 更新中排左方塊的「快報」與「Boss」小按鈕狀態
  const newsBtn = document.getElementById('btn-open-news');
  const news = state.currentNews;
  newsBtn.dataset.type = news.type || 'neutral';
  document.getElementById('ui-news-btn-label').textContent =
    news.type === 'good' ? '📈 利多快報' : news.type === 'bad' ? '⚠️ 警報快報' : '📰 市場快報';

  const bossBtn = document.getElementById('btn-open-boss');
  const bossLabel = document.getElementById('ui-boss-btn-label');
  if (state.activeBossRule) {
    bossBtn.dataset.boss = 'active';
    bossLabel.textContent = `🚨 ${state.activeBossRule.name}`;
  } else if (state.periodBossRule) {
    bossBtn.dataset.boss = 'preview';
    bossLabel.textContent = `👑 ${state.periodBossRule.name}`;
  } else {
    bossBtn.dataset.boss = 'preview';
    bossLabel.textContent = '👑 Boss 預告';
  }

  // 3. 上排：海報牆（精簡圖示＋拖曳換位）與促銷槽（精簡圖示）
  renderPosters(state, cfg, handlers);
  renderPromos(state, cfg, uiState, handlers);

  // 4. 中排：三方塊收銀台
  renderRegister(state, cfg);

  // 5. 下排：貨架手牌
  renderHand(state, cfg, uiState, handlers);
}

// ================= 海報牆：精簡圖示 ＋ 滑鼠/觸控通用拖曳換位 =================
function attachPosterDragAndClick(el, fromIdx, wall, handlers) {
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const startX = e.clientX;
    const startY = e.clientY;
    let isDragging = false;
    let overIdx = fromIdx;

    const clearHighlights = () => {
      wall.querySelectorAll('.slot-tile').forEach(node => node.classList.remove('is-drag-over'));
    };

    const onMove = ev => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!isDragging && Math.hypot(dx, dy) > 8) {
        isDragging = true;
        el.classList.add('is-dragging');
      }
      if (!isDragging) return;

      clearHighlights();
      const targetEl = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.slot-tile[data-poster-idx]');
      if (targetEl && wall.contains(targetEl)) {
        const idx = Number(targetEl.dataset.posterIdx);
        if (!Number.isNaN(idx)) {
          overIdx = idx;
          if (idx !== fromIdx) targetEl.classList.add('is-drag-over');
        }
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);

      el.classList.remove('is-dragging');
      clearHighlights();

      if (isDragging) {
        if (overIdx !== fromIdx) {
          handlers.onMovePosterTo(fromIdx, overIdx);
        }
      } else {
        handlers.onInspectPoster(fromIdx);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
}

function renderPosters(state, cfg, handlers) {
  const wall = document.getElementById('poster-wall');
  const occupied = getOccupiedPosterSlots(state);
  const freeCount = state.posters.length - occupied;
  document.getElementById('ui-poster-count').textContent =
    freeCount > 0 ? `${occupied}/${cfg.maxPosterSlots} (+${freeCount}免佔)` : `${occupied}/${cfg.maxPosterSlots}`;

  if (state.posters.length === 0) {
    wall.innerHTML = `<div class="panel-hint" style="margin:auto;">尚未掛上海報</div>`;
    return;
  }

  wall.innerHTML = '';
  state.posters.forEach((p, idx) => {
    const isFree = p.traits?.some(t => t.effect === 'free_slot');
    const isCopy = p.effectType === 'copy_left' || p.effectType === 'copy_right';
    const isSealed = !isPosterActive(p, state);

    const el = document.createElement('div');
    el.className = [
      'slot-tile',
      isFree ? 'is-free-slot' : '',
      isCopy ? 'is-copy' : '',
      isSealed ? 'is-sealed' : ''
    ].join(' ');
    el.dataset.posterIdx = String(idx);
    el.title = `${p.name}（拖曳換位・點擊看詳情）`;

    let badgeHtml = '';
    if (isSealed) {
      badgeHtml = `<span class="slot-corner-badge badge-sealed">🔒</span>`;
    } else if (isFree) {
      badgeHtml = `<span class="slot-corner-badge badge-free">免</span>`;
    } else if (p.traits && p.traits.length > 0) {
      badgeHtml = `<span class="slot-corner-badge">✦</span>`;
    }

    el.innerHTML = `
      ${badgeHtml}
      <div class="slot-icon">${p.icon}</div>
      <div class="slot-mini-name">${p.name}</div>
    `;

    attachPosterDragAndClick(el, idx, wall, handlers);
    wall.appendChild(el);
  });
}

function renderPromos(state, cfg, uiState, handlers) {
  const box = document.getElementById('promo-slots');
  document.getElementById('ui-promo-count').textContent = `${state.promos.length}/${cfg.maxPromoSlots}`;

  if (state.promos.length === 0) {
    box.innerHTML = `<div class="panel-hint" style="margin:auto;">無促銷卡</div>`;
    return;
  }

  box.innerHTML = '';
  state.promos.forEach(p => {
    const active = uiState.activePromoUid === p.uid;
    const el = document.createElement('div');
    el.className = `slot-tile ${active ? 'is-active-promo' : ''}`;
    el.title = `${p.name}（點擊查看並使用）`;

    el.innerHTML = `
      ${active ? `<span class="slot-corner-badge">選牌</span>` : ''}
      <div class="slot-icon">${p.icon}</div>
      <div class="slot-mini-name">${p.name}</div>
    `;

    el.onclick = () => handlers.onInspectPromo(p.uid);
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
  if (preview.goldSpent > 0) warnings.push(`💸 -$${preview.goldSpent}`);
  if (preview.forceZeroScore) warnings.push(`⚠️ 一鼓作氣第2刀歸0`);
  if (preview.bossPenaltyNote) warnings.push(preview.bossPenaltyNote);

  if (warnings.length > 0) {
    warnBox.classList.remove('hidden');
    warnBox.innerHTML = warnings.join(' ｜ ');
  } else {
    warnBox.classList.add('hidden');
  }

  document.getElementById('btn-checkout').disabled =
    selectedCards.length === 0 || state.handsLeft <= 0 || state.phase !== 'playing';

  const restockCost =
    state.activeBossRule?.effect === 'restock_cost' ? (state.activeBossRule.value || 3) : 0;
  document.getElementById('ui-restock-label').textContent =
    restockCost > 0 ? `🔄 換貨 (-$${restockCost})` : '🔄 退貨換貨';

  document.getElementById('btn-restock').disabled =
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
    `${state.drawPile.length}/${state.masterDeck.length}`;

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
      ? `<span title="本關已觸發過回收" style="font-size:0.66rem;opacity:0.6;">♻️已用</span>`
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

// ================= 情報彈窗（快報 / Boss 詳情） =================
export function renderInfoModal(mode, state, db) {
  const cfg = db.config;
  const titleEl = document.getElementById('ui-info-title');
  const bodyEl = document.getElementById('ui-info-body');

  if (mode === 'news') {
    const news = state.currentNews;
    const riskPct = Math.round(calcTragedyChance(state, cfg) * 100);
    const badge = news.type === 'good' ? '📈 景氣利多' : news.type === 'bad' ? '⚠️ 市場警報' : '📰 市場快報';
    titleEl.textContent = `${badge}・${news.title}`;
    bodyEl.innerHTML = `
      <p style="font-size:0.95rem;color:#0f172a;font-weight:700;">${news.desc}</p>
      <div style="padding-top:6px;border-top:1px solid #e2e8f0;font-size:0.84rem;">
        下期市場悲劇發生率：<strong>${riskPct}%</strong>（裝備公關／保險海報可降低）
      </div>
    `;
  } else {
    const boss = state.activeBossRule || state.periodBossRule;
    const isNow = !!state.activeBossRule;
    const bossStageNum = Math.ceil(state.stage / cfg.periodLength) * cfg.periodLength;
    titleEl.textContent = isNow
      ? `🚨 Boss 考核生效中・${boss?.name || ''}`
      : `👑 第 ${bossStageNum} 關 Boss 預告・${boss?.name || ''}`;

    const extraDom =
      isNow && boss?.effect === 'dominant_category_debuff' && state.dominantCategory
        ? `<div style="color:#dc2626;font-weight:800;">目前受影響分類：${CAT_LABELS[state.dominantCategory] || state.dominantCategory}</div>`
        : '';

    bodyEl.innerHTML = boss
      ? `
        <div style="font-size:1.5rem;">${boss.icon} <strong>${boss.name}</strong></div>
        <p style="font-size:0.95rem;color:#0f172a;font-weight:600;">${boss.desc}</p>
        ${extraDom}
        <div style="font-size:0.8rem;color:#64748b;">💡 第 1、2 關公休若遇到「🧼 公關危機洗白」，可直接重骰此 Boss 限制。</div>
      `
      : `<p>目前尚無 Boss 情報。</p>`;
  }
}

// ================= 圖示詳情彈窗（海報 / 促銷卡） =================
export function renderInspectModal(kind, payload, state, uiState, handlers) {
  const titleEl = document.getElementById('ui-inspect-title');
  const bodyEl = document.getElementById('ui-inspect-body');
  const actionsEl = document.getElementById('ui-inspect-actions');
  actionsEl.innerHTML = '';

  if (kind === 'poster') {
    const { poster, idx } = payload;
    const isSealed = !isPosterActive(poster, state);
    const sellPrice = Math.max(2, Math.floor((poster.shopPrice || 6) / 2));
    const runtimeText = getPosterRuntimeText(poster);

    titleEl.textContent = `${poster.icon} ${poster.name}`;
    bodyEl.innerHTML = `
      ${isSealed ? `<div style="color:#dc2626;font-weight:800;background:#fee2e2;padding:6px 10px;border-radius:8px;">🔒 本關已被 Boss 抽查封印失效</div>` : ''}
      <p style="color:#0f172a;font-weight:600;">${poster.desc}</p>
      ${runtimeText ? `<div style="color:#059669;font-weight:800;">${runtimeText}</div>` : ''}
      ${renderTraitBadges(poster.traits)}
      <div style="font-size:0.78rem;color:#64748b;">💡 提示：直接按住海報圖示左右拖曳即可調整陣型順序。</div>
    `;

    const sellBtn = document.createElement('button');
    sellBtn.className = 'btn-danger-outline';
    sellBtn.textContent = `💰 轉賣換現金 (+$${sellPrice})`;
    sellBtn.onclick = () => handlers.onSellPoster(idx, sellPrice);
    actionsEl.appendChild(sellBtn);
  } else if (kind === 'promo') {
    const { promo } = payload;
    const isActive = uiState.activePromoUid === promo.uid;

    titleEl.textContent = `${promo.icon} ${promo.name}`;
    bodyEl.innerHTML = `
      <p style="color:#0f172a;font-weight:600;">${promo.desc}</p>
      <div style="font-size:0.8rem;color:#64748b;">點擊下方使用後，再點選任一張貨架手牌即可套用。</div>
    `;

    const useBtn = document.createElement('button');
    useBtn.className = isActive ? 'btn-outline' : 'btn-primary';
    useBtn.textContent = isActive ? '取消選取狀態' : '✅ 使用這張促銷卡';
    useBtn.onclick = () => handlers.onTogglePromo(promo.uid);
    actionsEl.appendChild(useBtn);
  }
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

// 在商店或開海報包彈窗內顯示目前海報牆（點擊即可開詳情與轉賣）
export function renderMiniPosterBar(containerId, state, handlers) {
  const el = document.getElementById(containerId);
  if (!el) return;

  if (!state.posters || state.posters.length === 0) {
    el.innerHTML = `<div class="panel-hint" style="margin:auto;">目前尚未掛上海報</div>`;
    return;
  }

  el.innerHTML = '';
  state.posters.forEach((p, idx) => {
    const isFree = p.traits?.some(t => t.effect === 'free_slot');
    const isCopy = p.effectType === 'copy_left' || p.effectType === 'copy_right';
    const tile = document.createElement('div');
    tile.className = `slot-tile ${isFree ? 'is-free-slot' : ''} ${isCopy ? 'is-copy' : ''}`;
    tile.title = `${p.name}（點擊查看詳情或轉賣）`;
    tile.innerHTML = `
      ${isFree ? `<span class="slot-corner-badge badge-free">免</span>` : ''}
      <div class="slot-icon">${p.icon}</div>
      <div class="slot-mini-name">${p.name}</div>
    `;
    tile.onclick = () => handlers.onInspectPoster(idx);
    el.appendChild(tile);
  });
}


// ================= 打烊批發商店 =================
export function renderShopModal(state, db, handlers) {
  const cfg = db.config;
  ensurePeriodPacks(state, db);
    const occupied = getOccupiedPosterSlots(state);
  const freeCount = state.posters.length - occupied;
  const shopPosterCountEl = document.getElementById('ui-shop-poster-count');
  if (shopPosterCountEl) {
    shopPosterCountEl.textContent =
      freeCount > 0 ? `${occupied}/${cfg.maxPosterSlots} (+${freeCount}免佔)` : `${occupied}/${cfg.maxPosterSlots}`;
  }
  renderMiniPosterBar('shop-my-posters', state, handlers);


  const minMoney = getMinMoney(state);
  const discountPct = Math.round(getShopDiscountRate(state) * 100);
  const holidayMul = state.shop.holidayDiscountMul ?? 1;
  const walletText = minMoney < 0 ? `${state.money} (可透支至 ${minMoney})` : `${state.money}`;
  document.getElementById('ui-shop-money').textContent = walletText;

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

  const freeRerolls = state.shop.freeRerollsLeft || 0;
  const rerollCost = freeRerolls > 0 ? 0 : state.shop.rerollCost;
  const rerollBtn = document.getElementById('btn-shop-reroll');
  rerollBtn.innerHTML =
    freeRerolls > 0
      ? `🎲 免費刷新 (剩 <span id="ui-reroll-cost">${freeRerolls}</span> 次)`
      : `🎲 刷新貨架 ($<span id="ui-reroll-cost">${rerollCost}</span>)`;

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
