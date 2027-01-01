import { deviceId, profile, saveProfile, hasProfile } from './store.js';
import { beep, vibrate, unlock } from './sound.js';
import { socket, emitAck } from './socket.js';
import { startTracking, stopTracking } from './geo.js';
import { haversine, etaSeconds } from '/shared/geo.js';

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v) => `${Math.round(Number(v) || 0)} ₽`;
const mmss = (s) => {
  const v = Math.max(0, Math.round(s));
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`;
};
const min = (sec) => (Number.isFinite(sec) ? `${Math.max(1, Math.round(sec / 60))} мин` : '—');
const km = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} км` : `${Math.round(m)} м`);

const CANCEL_REASONS = [
  ['car_breakdown', 'Поломка'],
  ['traffic', 'Пробки'],
  ['wrong_address', 'Не нашёл адрес'],
  ['passenger_asked', 'Пассажир попросил'],
  ['other', 'Другое'],
];

const state = {
  status: 'offline',
  profile: profile(),
  stats: { rating: null, completedCount: 0, cancelledCount: 0 },
  order: null,
  feed: [],
  pos: null,
  timer: null,
  chat: [],
  presets: [],
  tab: 'feed',
  cancelAsk: false,
  lastStatus: null,
};

/* ───────────────────────── старт ───────────────────────── */

init();

function init() {
  bindUI();
  bindSocket();

  socket.on('connect', () => {
    banner('', false);
    emitAck('session:hello', { deviceId: deviceId(), role: 'driver', appVersion: '1.0.0' });
  });
  if (socket.connected) emitAck('session:hello', { deviceId: deviceId(), role: 'driver', appVersion: '1.0.0' });

  renderProfile();
  render();
  $('device-line').textContent = `ID устройства: ${deviceId().slice(0, 8)}…`;
}

function bindUI() {
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('btn-status').addEventListener('click', toggleStatus);
  $('btn-profile-top').addEventListener('click', () => switchTab('profile'));
  $('btn-save').addEventListener('click', saveProfileFromForm);

  $('feed-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    unlock();
    const id = btn.dataset.id;
    if (btn.dataset.act === 'accept') acceptOrder(id, btn);
    if (btn.dataset.act === 'hide') hideOrder(id);
  });

  $('view-active').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    unlock();
    const act = btn.dataset.act;
    if (act === 'nav') openNav(btn.dataset.to);
    else if (act === 'arrived') step('driver:arrived');
    else if (act === 'start') step('driver:start_ride');
    else if (act === 'complete') step('driver:complete_ride');
    else if (act === 'cancel-ask') {
      state.cancelAsk = !state.cancelAsk;
      renderActive();
    } else if (act === 'cancel-reason') driverCancel(btn.dataset.reason);
    else if (act === 'no-show') noShow();
    else if (act === 'chat-preset') sendChat({ kind: 'preset', presetKey: btn.dataset.key });
    else if (act === 'chat-send') {
      const input = $('chat-text');
      const text = (input?.value || '').trim();
      if (text) {
        input.value = '';
        sendChat({ kind: 'text', text });
      }
    } else if (act === 'to-feed') {
      state.order = null;
      state.timer = null;
      state.cancelAsk = false;
      switchTab('feed');
      refreshFeed();
    }
  });

  document.addEventListener('click', () => unlock(), { once: true });
  document.addEventListener('touchstart', () => unlock(), { once: true, passive: true });
}

/* ───────────────────────── вкладки ───────────────────────── */

function switchTab(tab) {
  state.tab = tab;
  for (const el of document.querySelectorAll('.view')) el.hidden = el.id !== `view-${tab}`;
  for (const el of document.querySelectorAll('.tab')) el.classList.toggle('on', el.dataset.tab === tab);
  if (tab === 'feed') refreshFeed();
}

/* ───────────────────────── статус ───────────────────────── */

async function toggleStatus() {
  if (state.order) {
    toast('Сначала завершите текущий заказ');
    return;
  }
  if (!hasProfile(state.profile)) {
    switchTab('profile');
    toast('Заполните имя и госномер');
    return;
  }

  const next = state.status === 'online' ? 'offline' : 'online';
  const res = await emitAck('driver:status_set', { status: next });
  if (!res.ok) {
    toast(res.message || 'Не получилось');
    return;
  }
  state.status = res.data.status;
  if (next === 'online') {
    startTracking(sendLocation);
    refreshFeed();
  } else {
    stopTracking();
    state.feed = [];
  }
  render();
}

function sendLocation(loc) {
  state.pos = { lat: loc.lat, lon: loc.lon };
  socket.emit('driver:location', loc);
  renderFeed();
}

/* ───────────────────────── лента ───────────────────────── */

function pickupOf(o) {
  if (!state.pos) return { m: Infinity, s: null };
  const d = Math.round(haversine(state.pos, { lat: o.from.lat, lon: o.from.lon }) * 1.35);
  return { m: d, s: etaSeconds(d) };
}

function refreshFeed() {
  socket.emit('driver:feed_request', {}, (res) => {
    if (res?.ok) {
      state.feed = res.data.items || [];
      render();
    }
  });
}

async function acceptOrder(orderId, btn) {
  if (btn) btn.disabled = true;
  const res = await emitAck('driver:order_accept', { orderId });
  if (!res.ok) {
    if (btn) btn.disabled = false;
    toast(res.message || 'Заказ уже забрали');
    state.feed = state.feed.filter((o) => o.orderId !== orderId);
    renderFeed();
    return;
  }
  state.order = res.data.order;
  state.status = 'busy';
  state.chat = [];
  state.timer = null;
  state.cancelAsk = false;
  startTracking(sendLocation);
  switchTab('active');
  render();
  beep('assigned');
  vibrate([80, 40, 80]);
}

function hideOrder(orderId) {
  socket.emit('driver:order_hide', { orderId, seconds: 180 });
  state.feed = state.feed.filter((o) => o.orderId !== orderId);
  renderFeed();
}

function renderFeed() {
  const items = state.feed
    .map((o) => ({ ...o, _p: pickupOf(o) }))
    .sort((a, b) => a._p.m - b._p.m || Number(b.urgent) - Number(a.urgent));

  $('feed-count').textContent = String(items.length);
  $('feed-hint').hidden = state.status === 'online' || !!state.order;
  $('feed-empty').hidden = items.length > 0;

  $('feed-list').innerHTML = items.map(cardHtml).join('');
}

function cardHtml(o) {
  const p = o._p || pickupOf(o);
  const when = p.m === Infinity ? 'включите GPS' : `${km(p.m)} · ~${min(p.s)}`;
  const age = Math.max(0, Math.round((Date.now() - o.createdAt) / 60000));
  return `
  <article class="order ${o.urgent ? 'urgent' : ''}" data-id="${esc(o.orderId)}">
    <div class="order-head">
      <div class="price">${money(o.price)}</div>
      <div class="pickup">до подачи<br><b>${when}</b></div>
    </div>
    <div class="route">
      <div class="line"><span class="dot a"></span><div>
        <div class="lbl">Откуда</div>
        <div class="val">${esc(o.from.address)}${o.from.entrance ? ` <span class="entrance">· ${esc(o.from.entrance)}</span>` : ''}</div>
      </div></div>
      <div class="line"><span class="dot b"></span><div>
        <div class="lbl">Куда</div>
        <div class="val">${esc(o.to.address)}${o.to.entrance ? ` <span class="entrance">· ${esc(o.to.entrance)}</span>` : ''}</div>
      </div></div>
    </div>
    <div class="meta">
      ${o.route ? `<span>${km(o.route.distanceM)} · ${min(o.route.durationS)} в пути</span>` : ''}
      ${o.boostTotal ? `<span>+${o.boostTotal} ₽ к цене</span>` : ''}
      ${o.urgent ? `<span class="urgent-tag">Срочный${o.requeueCount > 1 ? ` · ${o.requeueCount} раз` : ''}</span>` : ''}
      <span>${age < 1 ? 'только что' : `${age} мин назад`}</span>
    </div>
    ${o.comment ? `<div class="comment">💬 ${esc(o.comment)}</div>` : ''}
    <div class="actions">
      <button class="primary" data-act="accept" data-id="${esc(o.orderId)}">Принять</button>
      <button class="ghost" data-act="hide" data-id="${esc(o.orderId)}">Скрыть</button>
    </div>
  </article>`;
}

/* ───────────────────────── активный заказ ───────────────────────── */

function renderActive() {
  const o = state.order;
  $('active-empty').hidden = !!o;
  const box = $('active');

  if (!o) {
    box.innerHTML = '';
    return;
  }

  const t = state.timer || {};
  const steps = {
    accepted: renderAccepted,
    arrived: renderArrived,
    in_progress: renderRide,
    completed: renderDone,
    cancelled: renderCancelled,
  };
  const fn = steps[o.status] || renderAccepted;
  box.innerHTML = fn(o, t) + chatBlock(o) + (state.cancelAsk ? reasonsBlock() : '');
  scrollChat();
}

function addrBlock(a, b) {
  return `
  <div class="addr">
    <div class="line"><span class="dot a"></span><div>
      <div class="lbl">Откуда</div>
      <div class="val">${esc(a.address)}${a.entrance ? ` <span class="entrance">· ${esc(a.entrance)}</span>` : ''}</div>
    </div></div>
    ${b ? `<div class="line"><span class="dot b"></span><div>
      <div class="lbl">Куда</div>
      <div class="val">${esc(b.address)}</div>
    </div></div>` : ''}
  </div>`;
}

function renderAccepted(o) {
  return `
  <div class="step">
    <div class="step-title">Едем к клиенту</div>
    <div class="step-sub">Подача ${o.driverEtaS ? `~${min(o.driverEtaS)}` : '—'} · ${money(o.price)}</div>
    ${addrBlock(o.from)}
    ${o.comment ? `<div class="comment">💬 ${esc(o.comment)}</div>` : ''}
    <div class="row">
      <button class="soft" data-act="nav" data-to="a">Навигатор</button>
      <button class="primary" data-act="arrived">На месте</button>
    </div>
    <button class="ghost danger" style="width:100%;margin-top:8px" data-act="cancel-ask">
      ${state.cancelAsk ? 'Скрыть причины' : 'Отменить заказ'}
    </button>
  </div>`;
}

function renderArrived(o, t) {
  const paid = (t.waitingFee || 0) > 0;
  const noShow = (t.freeRemainingSec ?? 180) === 0;
  return `
  <div class="step">
    <div class="step-title">Вы на месте</div>
    <div class="step-sub">Ждём пассажира — ${esc(o.from.address)}</div>
    <div class="timer ${paid ? 'paid' : ''}">
      <div><b id="lv-timer">${paid ? mmss(t.paidSeconds || 0) : mmss(t.freeRemainingSec ?? 180)}</b>
        <span>${paid ? 'платное ожидание' : 'бесплатное ожидание'}</span></div>
      <div class="money">ожидание<br><b id="lv-fee">${money(t.waitingFee || 0)}</b></div>
    </div>
    ${o.from.entrance ? `<div class="comment">📍 ${esc(o.from.entrance)}</div>` : ''}
    <div class="row">
      <button class="soft ${noShow ? '' : 'ghost'}" data-act="no-show" ${noShow ? '' : 'disabled'}>
        Пассажир не вышел
      </button>
      <button class="primary" data-act="start">Поехали</button>
    </div>
    <div class="row" style="margin-top:8px">
      <button class="ghost" data-act="nav" data-to="a">Навигатор</button>
      <button class="ghost danger" data-act="cancel-ask">${state.cancelAsk ? 'Скрыть' : 'Отменить'}</button>
    </div>
  </div>`;
}

function renderRide(o, t) {
  const total = Number(o.price || 0) + Number(t.waitingFee || o.waitingFee || 0);
  return `
  <div class="step">
    <div class="step-title">В пути</div>
    <div class="step-sub">До точки Б ${t.etaToDropoffS ? `~${min(t.etaToDropoffS)}` : '—'}</div>
    ${addrBlock(o.from, o.to)}
    <div class="money" style="margin-bottom:12px">
      К оплате <b>${money(total)}</b>${(t.waitingFee || o.waitingFee) ? ` · включая ожидание ${money(t.waitingFee || o.waitingFee)}` : ''}
    </div>
    <div class="row">
      <button class="soft" data-act="nav" data-to="b">Навигатор</button>
      <button class="primary" data-act="complete">Завершить поездку</button>
    </div>
  </div>`;
}

function renderDone(o) {
  const r = state.receipt || {};
  const b = r.breakdown || {};
  return `
  <div class="step">
    <div class="step-title">Поездка завершена</div>
    <div class="step-sub">Заказ ${esc(o.shortCode || '')}</div>
    <div style="margin:12px 0">
      <div class="receipt-row"><span>Поездка</span><span>${money(b.ride ?? o.price)}</span></div>
      ${b.waiting ? `<div class="receipt-row"><span>Ожидание</span><span>${money(b.waiting)}</span></div>` : ''}
      <div class="receipt-row total"><span>Итого</span><span>${money(r.total ?? o.price)}</span></div>
    </div>
    <button class="primary" style="width:100%" data-act="to-feed">В ленту заказов</button>
  </div>`;
}

function renderCancelled(o) {
  return `
  <div class="step">
    <div class="step-title">Заказ отменён</div>
    <div class="step-sub">${esc(o.reason || '')}</div>
    <button class="primary" style="width:100%;margin-top:14px" data-act="to-feed">В ленту заказов</button>
  </div>`;
}

function reasonsBlock() {
  return `
  <div class="step" style="margin-top:10px">
    <div class="step-sub" style="margin-bottom:8px">Причина отмены</div>
    <div class="reasons">
      ${CANCEL_REASONS.map(([k, l]) => `<button class="reason" data-act="cancel-reason" data-reason="${k}">${l}</button>`).join('')}
    </div>
  </div>`;
}

function chatBlock(o) {
  if (!['accepted', 'arrived', 'in_progress'].includes(o.status)) return '';
  return `
  <div class="step" style="margin-top:10px">
    <div class="step-sub">Чат с пассажиром</div>
    <div class="chat">
      <div class="chat-log" id="chat-log">
        ${state.chat.length ? state.chat.map(msgHtml).join('') : `<div class="msg them">Можно написать пассажиру</div>`}
      </div>
      <div class="chat-presets">
        ${(state.presets || []).map((p) => `<button class="preset" data-act="chat-preset" data-key="${esc(p.key)}">${esc(p.text)}</button>`).join('')}
      </div>
      <div class="chat-input">
        <input id="chat-text" maxlength="200" placeholder="Сообщение" autocomplete="off" />
        <button data-act="chat-send">➤</button>
      </div>
    </div>
  </div>`;
}

function msgHtml(m) {
  const cls = m.from === 'driver' ? 'me' : 'them';
  return `<div class="msg ${cls}" data-mid="${m.messageId ?? ''}">${esc(m.text)}</div>`;
}

function scrollChat() {
  const log = $('chat-log');
  if (log) log.scrollTop = log.scrollHeight;
}

/* ───────────────────────── действия по заказу ───────────────────────── */

async function step(event) {
  if (!state.order) return;
  const res = await emitAck(event, { orderId: state.order.orderId });
  if (!res.ok) {
    toast(res.message || 'Не получилось');
    return;
  }
  if (event === 'driver:arrived') {
    state.timer = {
      phase: 'waiting',
      freeRemainingSec: Math.max(0, Math.round((res.data.freeWaitingUntil - Date.now()) / 1000)),
      waitingFee: 0,
    };
  }
  if (event === 'driver:complete_ride') {
    state.receipt = res.data.receipt;
    beep('done');
  }
}

async function driverCancel(reason) {
  if (!state.order) return;
  const res = await emitAck('driver:order_cancel', { orderId: state.order.orderId, reason });
  if (!res.ok) {
    toast(res.message || 'Не получилось');
    return;
  }
  state.order = null;
  state.timer = null;
  state.cancelAsk = false;
  switchTab('feed');
  refreshFeed();
  toast('Заказ вернулся в поиск');
}

async function noShow() {
  if (!state.order) return;
  const res = await emitAck('driver:passenger_no_show', { orderId: state.order.orderId });
  if (!res.ok) {
    toast(res.message || 'Ещё нельзя');
    return;
  }
  state.order = null;
  state.timer = null;
  switchTab('feed');
  toast('Заказ закрыт: пассажир не вышел');
}

function openNav(which) {
  if (!state.order) return;
  const p = which === 'b' ? state.order.to : state.order.from;
  if (!p) return;
  const label = encodeURIComponent(p.address || 'Точка');
  const url = `geo:${p.lat},${p.lon}?q=${p.lat},${p.lon}(${label})`;
  try {
    window.location.href = url;
  } catch {}
  setTimeout(() => toast('Навигатор не открылся? Установите 2ГИС/Яндекс.Карты'), 1500);
}

function sendChat(payload) {
  if (!state.order) return;
  emitAck('driver:chat_send', { orderId: state.order.orderId, ...payload });
}

/* ───────────────────────── профиль ───────────────────────── */

function renderProfile() {
  const p = state.profile;
  $('p-name').value = p.name || '';
  $('p-contact').value = p.contact || '';
  $('p-contact-kind').value = p.contactKind || 'phone';
  $('p-model').value = p.carModel || '';
  $('p-color').value = p.carColor || '';
  $('p-plate').value = p.plate || '';

  const s = state.stats;
  $('stats').innerHTML = `
    <div class="stat"><b>${s.rating ?? '—'}</b><span>рейтинг</span></div>
    <div class="stat"><b>${s.completedCount ?? 0}</b><span>поездок</span></div>
    <div class="stat"><b>${s.cancelledCount ?? 0}</b><span>отмен</span></div>`;
}

async function saveProfileFromForm() {
  const p = {
    name: $('p-name').value.trim(),
    contact: $('p-contact').value.trim(),
    contactKind: $('p-contact-kind').value,
    carModel: $('p-model').value.trim(),
    carColor: $('p-color').value.trim(),
    plate: $('p-plate').value.trim(),
  };
  if (!p.name || !p.plate) {
    toast('Имя и госномер обязательны');
    return;
  }
  const res = await emitAck('driver:profile_save', p);
  if (!res.ok) {
    toast(res.message || 'Не сохранилось');
    return;
  }
  state.profile = p;
  saveProfile(p);
  renderTop();
  renderProfile();
  toast('Профиль сохранён');
}

/* ───────────────────────── верх и статус ───────────────────────── */

function renderTop() {
  const p = state.profile;
  $('brand-name').textContent = p.name || 'Водитель';
  $('brand-car').textContent =
    [p.carColor, p.carModel].filter(Boolean).join(' ') + (p.plate ? ` · ${p.plate}` : '') || 'Заполните профиль';

  const st = state.order ? 'busy' : state.status;
  const labels = { online: 'На линии', offline: 'Офлайн', busy: 'Занят', unstable: 'Нет GPS' };
  $('btn-status').dataset.state = st;
  $('status-label').textContent = labels[st] || 'Офлайн';

  const dot = $('dot');
  dot.className = 'brand-dot';
  if (st === 'online') dot.classList.add('on');
  if (st === 'busy') dot.classList.add('busy');
  if (st === 'unstable') dot.classList.add('warn');

  $('tab-badge').hidden = !state.order;
}

function render() {
  renderTop();
  renderFeed();
  renderActive();
  renderProfile();
}

/* ───────────────────────── сокет ───────────────────────── */

function bindSocket() {
  socket.on('disconnect', () => banner('Нет связи. Переподключаемся…', true));

  socket.on('session:state', (s) => {
    banner('', false);
    if (s.profile) {
      state.profile = { ...state.profile, ...s.profile };
      saveProfile(state.profile);
    }
    state.status = s.status || 'offline';
    state.stats = s.stats || state.stats;
    state.feed = s.feed?.items || [];
    state.order = s.activeOrder || null;
    state.presets = s.activeOrder?.chatPresets || state.presets;
    state.chat = s.activeOrder?.chat?.messages || [];
    state.timer = s.activeOrder?.timer || null;

    if (state.order) {
      state.status = 'busy';
      switchTab('active');
      startTracking(sendLocation);
    } else if (state.status === 'online') {
      startTracking(sendLocation);
    }
    render();
  });

  socket.on('feed:snapshot', (p) => {
    state.feed = p.items || [];
    renderFeed();
  });

  socket.on('feed:order_new', (o) => {
    if (!o || state.order) return;
    if (state.feed.some((x) => x.orderId === o.orderId)) return;
    state.feed.push(o);
    renderFeed();
    beep('new');
    vibrate([60, 40, 60]);
  });

  socket.on('feed:order_updated', (o) => {
    if (!o) return;
    const i = state.feed.findIndex((x) => x.orderId === o.orderId);
    if (i < 0) state.feed.push(o);
    else state.feed[i] = { ...state.feed[i], ...o };
    renderFeed();
    if (o.highlight) beep('new');
  });

  socket.on('feed:order_removed', (p) => {
    state.feed = state.feed.filter((o) => o.orderId !== p.orderId);
    renderFeed();
  });

  socket.on('feed:accepted_by_other', (p) => {
    state.feed = state.feed.filter((o) => o.orderId !== p.orderId);
    renderFeed();
    toast('Заказ уже забрали');
  });

  socket.on('driver:status_changed', (p) => {
    state.status = p.status;
    if (p.status === 'unstable') {
      banner('Нет GPS. Держим заказ 3 минуты.', true);
      vibrate([300, 150, 300]);
      setTimeout(() => banner('', false), 8000);
    } else {
      banner('', false);
    }
    renderTop();
  });

  socket.on('order:assigned', (o) => {
    state.order = o;
    state.presets = o.chatPresets || state.presets;
    state.chat = o.chat?.messages || [];
    state.timer = o.timer || null;
    state.cancelAsk = false;
    state.status = 'busy';
    startTracking(sendLocation);
    switchTab('active');
    render();
    beep('assigned');
  });

  socket.on('order:status', (p) => {
    if (!state.order || p.orderId !== state.order.orderId) return;
    if (p.status === 'searching') {
      state.order = null;
      state.timer = null;
      switchTab('feed');
      toast('Заказ вернулся в поиск');
      refreshFeed();
      render();
      return;
    }
    state.order = { ...state.order, ...p };
    if (p.status === 'arrived') {
      state.timer = {
        phase: 'waiting',
        freeRemainingSec: Math.max(0, Math.round((p.freeWaitingUntil - Date.now()) / 1000)),
        waitingFee: 0,
      };
    }
    if (p.status === 'in_progress') {
      state.timer = { phase: 'ride', etaToDropoffS: state.order.route?.durationS };
    }
    render();
  });

  socket.on('order:timer', (p) => {
    if (!state.order || p.orderId !== state.order.orderId) return;
    state.timer = p;
    const t = $('lv-timer');
    if (t) {
      const paid = (p.waitingFee || 0) > 0;
      t.textContent = paid ? mmss(p.paidSeconds || 0) : mmss(p.freeRemainingSec ?? 0);
      t.closest('.timer')?.classList.toggle('paid', paid);
      const fee = $('lv-fee');
      if (fee) fee.textContent = money(p.waitingFee || 0);
      if (!paid && (p.freeRemainingSec ?? 0) === 0) renderActive();
    }
  });

  socket.on('order:passenger_cancelled', (p) => {
    state.order = null;
    state.timer = null;
    state.cancelAsk = false;
    beep('cancel');
    vibrate([220, 100, 220]);
    toast(p.message || 'Пассажир отменил заказ');
    switchTab('feed');
    refreshFeed();
    render();
  });

  socket.on('order:completed', (p) => {
    if (p?.receipt) state.receipt = p.receipt;
    if (!state.order) return;
    state.order = { ...state.order, status: 'completed' };
    render();
    beep('done');
  });

  socket.on('order:requeued', (p) => {
    state.order = null;
    state.timer = null;
    toast('Заказ вернулся в общий пул');
    switchTab('feed');
    refreshFeed();
    render();
  });

  socket.on('chat:message', (m) => {
    if (!state.order || m.orderId !== state.order.orderId) return;
    if (state.chat.some((x) => x.messageId === m.messageId)) return;
    state.chat.push(m);
    const log = $('chat-log');
    if (log) {
      const sys = log.querySelector('.msg.them:not([data-mid])');
      if (sys) sys.remove();
      log.insertAdjacentHTML('beforeend', msgHtml(m));
      log.scrollTop = log.scrollHeight;
    }
    if (m.from === 'passenger') vibrate(80);
  });

  socket.on('driver:stats_updated', (s) => {
    state.stats = { ...state.stats, ...s };
    renderProfile();
  });

  socket.on('notify:toast', (p) => p?.message && toast(p.message));
}

/* ───────────────────────── мелочи ───────────────────────── */

let toastTimer = 0;
function toast(text, ms = 2600) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, ms);
}

function banner(text, show) {
  const el = $('banner');
  if (!show || !text) {
    el.hidden = true;
    return;
  }
  el.textContent = text;
  el.hidden = false;
}

setInterval(() => {
  if (state.tab === 'feed') renderFeed();
}, 15000);
