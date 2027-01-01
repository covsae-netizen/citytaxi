/** Экраны активного заказа: поиск, водитель, ожидание, поездка, чек, оценка. */

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const money = (v) => `${Math.round(Number(v) || 0)} ₽`;

function mmss(sec) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function minutes(sec) {
  if (!Number.isFinite(sec)) return '—';
  const m = Math.round(sec / 60);
  return m <= 1 ? '1 мин' : `${m} мин`;
}

const REASONS = [
  ['changed_plans', 'Передумал(а)'],
  ['long_wait', 'Долго ищут машину'],
  ['mistake', 'Ошибся адресом'],
  ['found_other', 'Уехал(а) другим способом'],
  ['driver_asked', 'Водитель попросил отменить'],
];

function driverCard(d) {
  if (!d) return '';
  const title = [d.carColor, d.carModel].filter(Boolean).join(' ') || 'Автомобиль';
  return `
  <div class="driver-card">
    <div class="avatar">🚕</div>
    <div class="driver-main">
      <div class="driver-name">${esc(d.name || 'Водитель')}${d.rating ? ` <span style="color:var(--muted);font-weight:400">★ ${d.rating}</span>` : ''}</div>
      <div class="driver-car">${esc(title)}</div>
      <div class="plate">${esc(d.plate || '—')}</div>
    </div>
    <div class="driver-actions">
      ${d.contact ? `<button class="round" data-act="call" aria-label="Позвонить">✆</button>` : ''}
      <button class="round neutral" data-act="chat-focus" aria-label="Написать">✉</button>
    </div>
  </div>`;
}

function chatBlock(s) {
  const msgs = s.chat || [];
  const presets = s.presets || [];
  return `
  <div class="chat">
    <div class="chat-log" id="chat-log">
      ${msgs.length ? msgs.map((m) => renderMsg(m)).join('') : `<div class="msg sys">Можно написать водителю</div>`}
    </div>
    <div class="chat-presets">
      ${presets.map((p) => `<button class="preset" data-act="chat-preset" data-key="${esc(p.key)}">${esc(p.text)}</button>`).join('')}
    </div>
    <div class="chat-input">
      <input id="chat-text" maxlength="200" placeholder="Сообщение" autocomplete="off" />
      <button data-act="chat-send" aria-label="Отправить">➤</button>
    </div>
  </div>`;
}

export function renderMsg(m) {
  const cls = m.from === 'passenger' ? 'me' : m.from === 'system' ? 'sys' : 'them';
  return `<div class="msg ${cls}" data-mid="${m.messageId ?? ''}">${esc(m.text)}</div>`;
}

function cancelReasons(s) {
  if (!s.cancelAsk) return '';
  return `
  <div class="note warn" style="margin-top:10px">
    <div style="margin-bottom:8px">Почему отменяем?</div>
    <div class="tags">
      ${REASONS.map(([k, label]) => `<button class="tag" data-act="cancel-reason" data-reason="${k}">${label}</button>`).join('')}
    </div>
    <button class="link-btn" data-act="cancel-back">Не отменять</button>
  </div>`;
}

function timerBlock(s) {
  const t = s.timer || {};
  const paid = (t.waitingFee || 0) > 0;
  return `
  <div class="timer ${paid ? 'paid' : ''}">
    <div>
      <b id="lv-timer">${paid ? mmss(t.paidSeconds || 0) : mmss(t.freeRemainingSec ?? 180)}</b>
      <span>${paid ? 'платное ожидание' : 'бесплатное ожидание'}</span>
    </div>
    <div style="text-align:right">
      <b style="font-size:16px" id="lv-fee">${money(t.waitingFee || 0)}</b>
      <span style="display:block;font-size:11px;color:var(--muted)">ожидание</span>
    </div>
  </div>`;
}

function ratingBlock(s) {
  const r = s.rating || { value: 0, tags: [] };
  if (s.rated) return `<div class="note">Спасибо за оценку!</div>`;
  const tags = r.value === 1
    ? [['clean_car', 'Чисто'], ['polite', 'Вежливый'], ['fast', 'Быстро'], ['helped_luggage', 'Помог с багажом']]
    : r.value === -1
      ? [['rude', 'Грубость'], ['dirty', 'Грязно'], ['late', 'Опоздал'], ['bad_driving', 'Опасное вождение']]
      : [];
  return `
  <div style="margin-top:14px">
    <div class="live-sub" style="margin-bottom:6px">Оцените поездку</div>
    <div class="rate">
      <button data-act="rate" data-v="1" class="${r.value === 1 ? 'on' : ''}" aria-label="Понравилось">👍</button>
      <button data-act="rate" data-v="-1" class="${r.value === -1 ? 'on' : ''}" aria-label="Не понравилось">👎</button>
    </div>
    ${tags.length ? `<div class="tags">${tags.map(([k, l]) => `<button class="tag ${r.tags.includes(k) ? 'on' : ''}" data-act="rate-tag" data-key="${k}">${l}</button>`).join('')}</div>` : ''}
    ${r.value ? `<button class="primary" style="margin-top:12px" data-act="rate-send">Отправить оценку</button>` : ''}
  </div>`;
}

function receiptBlock(s) {
  const r = s.receipt || {};
  const b = r.breakdown || {};
  return `
  <div class="receipt">
    <div class="receipt-row"><span>Поездка</span><span>${money(b.ride)}</span></div>
    ${b.waiting ? `<div class="receipt-row"><span>Ожидание</span><span>${money(b.waiting)}</span></div>` : ''}
    ${b.cancelFee ? `<div class="receipt-row"><span>Отмена</span><span>${money(b.cancelFee)}</span></div>` : ''}
    <div class="receipt-row total"><span>Итого</span><span>${money(r.total)}</span></div>
  </div>
  <p class="hint">Оплата водителю наличными или переводом</p>`;
}

export function renderLive(el, s, actions) {
  el.innerHTML = html(s);
  bind(el, s, actions);
}

function html(s) {
  const o = s.order || {};
  const st = s.status;

  if (st === 'searching') {
    const sec = s.stats?.searchedSec || 0;
    return `
      <div class="live-head">
        <div class="live-title">Ищем машину…</div>
        <div class="live-sub">${mmss(sec)} · ${money(s.price || o.price)}${s.boost ? ` · <span style="color:var(--accent)">+${s.boost} ₽ к цене</span>` : ''}</div>
      </div>
      <div class="radar"><span class="ring"></span><span class="ring"></span><span class="ring"></span><span class="core">🚕</span></div>
      <div class="stats">
        <div class="stat"><b>${s.stats?.driversNearby ?? '—'}</b><span>рядом</span></div>
        <div class="stat"><b>${s.stats?.driversOnline ?? '—'}</b><span>на линии</span></div>
        <div class="stat"><b>${s.stats?.avgPickupSec ? minutes(s.stats.avgPickupSec) : '—'}</b><span>подача</span></div>
      </div>
      <button class="primary" style="margin-top:12px;background:#2c3d33;color:var(--text);box-shadow:none" data-act="boost">Увеличить цену +20 ₽</button>
      <button class="link-btn" data-act="cancel-ask">Отменить заказ</button>
      ${cancelReasons(s)}`;
  }

  if (st === 'accepted' || st === 'arrived' || st === 'in_progress') {
    const title = st === 'accepted' ? 'Водитель едет к вам' : st === 'arrived' ? 'Водитель на месте' : 'В пути';
    const sub = st === 'accepted'
      ? `Подача ${o.driverEtaS ? `~${minutes(o.driverEtaS)}` : '…'}`
      : st === 'arrived'
        ? 'Выходите — водитель ждёт'
        : `До точки Б ${s.timer?.etaToDropoffS ? `~${minutes(s.timer.etaToDropoffS)}` : '…'}`;
    return `
      <div class="live-head">
        <div class="live-title">${title}</div>
        <div class="live-sub" id="lv-sub">${sub}</div>
      </div>
      ${driverCard(s.driver)}
      ${st === 'arrived' ? timerBlock(s) : ''}
      ${st === 'in_progress' ? `
        <div class="timer">
          <div><b id="lv-eta">${s.timer?.etaToDropoffS ? mmss(s.timer.etaToDropoffS) : '—'}</b><span>до точки Б</span></div>
          <div style="text-align:right"><b style="font-size:16px">${money(s.price || o.price)}</b><span style="display:block;font-size:11px;color:var(--muted)">к оплате</span></div>
        </div>` : ''}
      ${st === 'accepted' ? `<div class="note">Водитель уже в пути · ${s.driver?.carColor ? esc(s.driver.carColor) : ''}</div>` : ''}
      ${st === 'arrived' ? `<button class="primary" style="margin-bottom:8px" data-act="chat-preset" data-key="coming_out">Я выхожу</button>` : ''}
      ${chatBlock(s)}
      ${st !== 'in_progress' ? `<button class="link-btn" data-act="cancel-ask" style="margin-top:6px">Отменить заказ</button>` : ''}
      ${cancelReasons(s)}`;
  }

  if (st === 'completed') {
    return `
      <div class="live-head">
        <div class="live-title">Поездка завершена</div>
        <div class="live-sub">${esc(o.shortCode ? `Заказ ${o.shortCode}` : '')}</div>
      </div>
      ${receiptBlock(s)}
      ${ratingBlock(s)}
      <button class="primary" style="margin-top:14px" data-act="new-order">Готово</button>`;
  }

  if (st === 'cancelled') {
    const msg = s.cancelMessage || 'Заказ отменён';
    const fee = s.cancelFee || 0;
    return `
      <div class="live-head">
        <div class="live-title">Заказ отменён</div>
        <div class="live-sub">${esc(msg)}</div>
      </div>
      ${fee ? `<div class="note warn">К оплате за отмену: ${money(fee)}</div>` : ''}
      <button class="primary" style="margin-top:10px" data-act="new-order">Заказать снова</button>`;
  }

  return `<div class="live-head"><div class="live-title">…</div></div>`;
}

function bind(el, s, actions) {
  el.querySelectorAll('[data-act]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const act = btn.dataset.act;
      if (act === 'call') return actions.call();
      if (act === 'chat-focus') {
        const input = el.querySelector('#chat-text');
        input?.focus();
        input?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        return;
      }
      if (act === 'chat-preset') return actions.chatPreset(btn.dataset.key);
      if (act === 'chat-send') {
        const input = el.querySelector('#chat-text');
        const text = (input?.value || '').trim();
        if (text) {
          input.value = '';
          actions.chatSend(text);
        }
        return;
      }
      if (act === 'rate') return actions.rate(Number(btn.dataset.v));
      if (act === 'rate-tag') return actions.rateTag(btn.dataset.key);
      if (act === 'rate-send') return actions.rateSend();
      if (act === 'cancel-ask') return actions.cancelAsk(true);
      if (act === 'cancel-back') return actions.cancelAsk(false);
      if (act === 'cancel-reason') return actions.cancel(btn.dataset.reason);
      if (act === 'boost') return actions.boost(20);
      if (act === 'new-order') return actions.newOrder();
    });
  });

  const chatInput = el.querySelector('#chat-text');
  if (chatInput) {
    chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const text = chatInput.value.trim();
        if (text) {
          chatInput.value = '';
          actions.chatSend(text);
        }
      }
    });
  }

  const log = el.querySelector('#chat-log');
  if (log) log.scrollTop = log.scrollHeight;
}

/** Дописать сообщение без полной перерисовки (чтобы не сбивать ввод). */
export function appendMessage(el, m) {
  const log = el.querySelector('#chat-log');
  if (!log) return;
  const sys = log.querySelector('.msg.sys');
  if (sys && !sys.dataset.mid) sys.remove();
  log.insertAdjacentHTML('beforeend', renderMsg(m));
  log.scrollTop = log.scrollHeight;
}

/** Точечное обновление таймеров/ETA. */
export function updateLiveBits(el, s) {
  const t = s.timer || {};
  const timerEl = el.querySelector('#lv-timer');
  if (timerEl) {
    const paid = (t.waitingFee || 0) > 0;
    timerEl.textContent = paid ? mmss(t.paidSeconds || 0) : mmss(t.freeRemainingSec ?? 0);
    const box = timerEl.closest('.timer');
    if (box) box.classList.toggle('paid', paid);
    const fee = el.querySelector('#lv-fee');
    if (fee) fee.textContent = money(t.waitingFee || 0);
  }
  const eta = el.querySelector('#lv-eta');
  if (eta && Number.isFinite(t.etaToDropoffS)) eta.textContent = mmss(t.etaToDropoffS);
}
