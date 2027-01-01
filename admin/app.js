const $ = (id) => document.getElementById(id);
const TOKEN_KEY = 'citytaxi:admin-token';

const STATUS_RU = {
  searching: 'поиск',
  accepted: 'едет',
  arrived: 'на месте',
  in_progress: 'в пути',
  completed: 'завершён',
  cancelled: 'отменён',
  online: 'на линии',
  offline: 'офлайн',
  busy: 'занят',
  unstable: 'нет GPS',
};

let token = localStorage.getItem(TOKEN_KEY) || '';
let overview = null;
let historyStatus = 'all';
let tab = 'orders';
let timer = 0;

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v) => `${Math.round(Number(v) || 0)} ₽`;
const clock = (ts) => (ts ? new Date(ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '—');

function ago(sec) {
  if (sec == null) return '—';
  if (sec < 60) return `${Math.max(0, Math.round(sec))} с`;
  if (sec < 3600) return `${Math.round(sec / 60)} мин`;
  return `${Math.round(sec / 3600)} ч`;
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', 'x-admin-token': token, ...(opts.headers || {}) },
  });
  if (res.status === 401) {
    logout();
    throw new Error('unauthorized');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
  return data;
}

/* ───────── вход ───────── */

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const value = $('token').value.trim();
  if (!value) return;
  token = value;
  try {
    await api('/api/admin/overview');
    localStorage.setItem(TOKEN_KEY, token);
    boot();
  } catch (err) {
    $('login-err').hidden = false;
    $('login-err').textContent = err.message === 'unauthorized' ? 'Неверный токен' : err.message;
  }
});

$('btn-logout').addEventListener('click', logout);

function logout() {
  localStorage.removeItem(TOKEN_KEY);
  token = '';
  clearInterval(timer);
  $('app').hidden = true;
  $('login').hidden = false;
  $('token').value = '';
}

if (token) boot();

function boot() {
  $('login').hidden = true;
  $('app').hidden = false;
  bindTabs();
  bindFilters();
  refresh();
  clearInterval(timer);
  timer = setInterval(refresh, 5000);
}

/* ───────── табы ───────── */

function bindTabs() {
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      tab = btn.dataset.tab;
      document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('on', b === btn));
      for (const name of ['orders', 'drivers', 'history']) {
        $(`panel-${name}`).hidden = name !== tab;
      }
      if (tab === 'history') loadHistory();
    });
  });
}

function bindFilters() {
  document.querySelectorAll('.filters .chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      historyStatus = btn.dataset.status;
      document.querySelectorAll('.filters .chip').forEach((b) => b.classList.toggle('on', b === btn));
      loadHistory();
    });
  });
}

$('btn-refresh').addEventListener('click', refresh);

/* ───────── данные ───────── */

async function refresh() {
  try {
    overview = await api('/api/admin/overview');
    renderStats();
    renderOrders();
    renderDrivers();
    $('city').textContent = `${overview.city} · сервер ${clock(overview.serverNow)}`;
    $('updated').textContent = new Date().toLocaleTimeString('ru-RU');
  } catch (e) {
    if (e.message !== 'unauthorized') toast(`Ошибка: ${e.message}`);
  }
}

function renderStats() {
  const s = overview.stats;
  const cards = [
    ['На линии', s.driversOnline, 'green'],
    ['Заняты', s.driversBusy, ''],
    ['Активные заказы', s.ordersActive, 'accent'],
    ['Ищут машину', s.ordersSearching, 'accent'],
    ['Завершено сегодня', s.completedToday, ''],
    ['Отменено сегодня', s.cancelledToday, ''],
  ];
  $('stats').innerHTML = cards
    .map(([label, value, cls]) => `<div class="stat ${cls}"><b>${value}</b><span>${label}</span></div>`)
    .join('');
}

function statusBadge(status) {
  return `<span class="badge ${esc(status)}">${STATUS_RU[status] || esc(status)}</span>`;
}

function renderOrders() {
  const rows = overview.activeOrders || [];
  if (!rows.length) {
    $('orders-table').innerHTML = `<table><tbody><tr class="empty-row"><td>Активных заказов нет</td></tr></tbody></table>`;
    return;
  }
  $('orders-table').innerHTML = `
  <table>
    <thead><tr>
      <th>Код</th><th>Статус</th><th>Откуда → Куда</th><th>Цена</th>
      <th>Водитель</th><th>Возраст</th><th>Действие</th>
    </tr></thead>
    <tbody>
      ${rows.map(orderRow).join('')}
    </tbody>
  </table>`;

  $('orders-table').querySelectorAll('tbody tr[data-id]').forEach((tr) => {
    tr.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      openDetail(tr.dataset.id);
    });
  });
  $('orders-table').querySelectorAll('[data-cancel]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!confirm('Снять заказ с линии?')) return;
      await cancelOrder(btn.dataset.cancel);
    });
  });
}

function orderRow(o) {
  const driver = o.driver ? `${esc(o.driver.name)}<div class="sub">${esc(o.driver.plate)}</div>` : '<span class="muted">—</span>';
  const timerBadge =
    o.status === 'arrived' && o.ageSec != null
      ? `<div class="sub">ждал ${ago(o.ageSec)}</div>`
      : '';
  return `
  <tr data-id="${esc(o.orderId)}">
    <td class="num"><b>${esc(o.shortCode)}</b><div class="sub">${clock(o.createdAt)}</div></td>
    <td>${statusBadge(o.status)}${o.urgent ? '<div class="sub" style="color:var(--accent)">срочный</div>' : ''}</td>
    <td>
      <div>${esc(o.from.address)}${o.from.entrance ? ` <span class="muted">· ${esc(o.from.entrance)}</span>` : ''}</div>
      <div class="sub">→ ${esc(o.to.address)}</div>
    </td>
    <td class="num">${money(o.price)}${o.waitingFee ? `<div class="sub">+${money(o.waitingFee)} ожид.</div>` : ''}</td>
    <td>${driver}${timerBadge}</td>
    <td class="num">${ago(o.ageSec)}</td>
    <td><button class="btn-sm danger" data-cancel="${esc(o.orderId)}">Снять</button></td>
  </tr>`;
}

function renderDrivers() {
  const rows = overview.drivers || [];
  if (!rows.length) {
    $('drivers-table').innerHTML = `<table><tbody><tr class="empty-row"><td>Водителей пока нет</td></tr></tbody></table>`;
    return;
  }
  $('drivers-table').innerHTML = `
  <table>
    <thead><tr>
      <th>Водитель</th><th>Авто</th><th>Статус</th><th>Рейтинг</th>
      <th>Поездок</th><th>GPS</th><th>Действия</th>
    </tr></thead>
    <tbody>
      ${rows
        .map(
          (d) => `
        <tr>
          <td><b>${esc(d.name)}</b><div class="sub">${esc(d.phone || '—')}</div></td>
          <td>${esc(d.car || '—')}<div class="sub">${esc(d.plate || '')}</div></td>
          <td>${statusBadge(d.status)}${d.bannedUntil > Date.now() ? '<div class="sub" style="color:#ffb3b3">забанен</div>' : ''}</td>
          <td class="num">${d.rating ?? '—'}</td>
          <td class="num">${d.completed}<div class="sub">отмен ${d.cancelled}</div></td>
          <td class="num">${d.lastSeen == null ? '—' : ago(d.lastSeen)}</td>
          <td>
            <button class="btn-sm" data-offline="${esc(d.deviceId)}">Офлайн</button>
            ${
              d.bannedUntil > Date.now()
                ? `<button class="btn-sm" data-ban="${esc(d.deviceId)}" data-min="0">Разбан</button>`
                : `<button class="btn-sm danger" data-ban="${esc(d.deviceId)}" data-min="60">Бан 1ч</button>`
            }
          </td>
        </tr>`,
        )
        .join('')}
    </tbody>
  </table>`;

  $('drivers-table').querySelectorAll('[data-offline]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Снять водителя с линии?')) return;
      await driverAction(`/api/admin/drivers/${btn.dataset.offline}/offline`, {});
    });
  });
  $('drivers-table').querySelectorAll('[data-ban]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const minutes = Number(btn.dataset.min);
      if (minutes && !confirm(`Забанить на ${minutes} мин?`)) return;
      await driverAction(`/api/admin/drivers/${btn.dataset.ban}/ban`, { minutes });
    });
  });
}

async function driverAction(path, body) {
  try {
    await api(path, { method: 'POST', body: JSON.stringify(body) });
    toast('Готово');
    refresh();
  } catch (e) {
    toast(`Ошибка: ${e.message}`);
  }
}

async function cancelOrder(id) {
  try {
    await api(`/api/admin/orders/${id}/cancel`, { method: 'POST', body: JSON.stringify({ reason: 'admin_cancel' }) });
    toast('Заказ снят');
    refresh();
  } catch (e) {
    toast(`Ошибка: ${e.message}`);
  }
}

/* ───────── история ───────── */

async function loadHistory() {
  try {
    const data = await api(`/api/admin/orders?status=${historyStatus}&limit=80`);
    const rows = data.items || [];
    if (!rows.length) {
      $('history-table').innerHTML = `<table><tbody><tr class="empty-row"><td>Пусто</td></tr></tbody></table>`;
      return;
    }
    $('history-table').innerHTML = `
    <table>
      <thead><tr><th>Код</th><th>Когда</th><th>Статус</th><th>Маршрут</th><th>Сумма</th><th>Водитель</th></tr></thead>
      <tbody>
        ${rows
          .map(
            (o) => `
          <tr data-id="${esc(o.orderId)}">
            <td><b>${esc(o.shortCode)}</b></td>
            <td class="num">${new Date(o.createdAt).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</td>
            <td>${statusBadge(o.status)}${o.cancelReason ? `<div class="sub">${esc(o.cancelReason)}</div>` : ''}</td>
            <td><div>${esc(o.from.address)}</div><div class="sub">→ ${esc(o.to.address)}</div></td>
            <td class="num">${money(o.totalPrice ?? o.price)}</td>
            <td>${o.driver ? esc(o.driver.name) : '<span class="muted">—</span>'}</td>
          </tr>`,
          )
          .join('')}
      </tbody>
    </table>`;
    $('history-table').querySelectorAll('tr[data-id]').forEach((tr) => {
      tr.addEventListener('click', () => openDetail(tr.dataset.id));
    });
  } catch (e) {
    toast(`Ошибка: ${e.message}`);
  }
}

/* ───────── карточка заказа ───────── */

async function openDetail(id) {
  try {
    const data = await api(`/api/admin/orders/${id}`);
    const o = data.order;
    $('d-title').textContent = `Заказ ${o.shortCode} · ${STATUS_RU[o.status] || o.status}`;

    const events = data.events || [];
    const msgs = data.messages || [];
    const active = ['searching', 'accepted', 'arrived', 'in_progress'].includes(o.status);

    $('d-body').innerHTML = `
      <dl class="kv">
        <dt>Откуда</dt><dd>${esc(o.from.address)}${o.from.entrance ? ` · ${esc(o.from.entrance)}` : ''}</dd>
        <dt>Куда</dt><dd>${esc(o.to.address)}</dd>
        <dt>Цена</dt><dd>${money(o.price)}${o.boostTotal ? ` <span class="muted">(включая +${o.boostTotal} ₽)</span>` : ''}${o.waitingFee ? ` + ожидание ${money(o.waitingFee)}` : ''}</dd>
        <dt>Итого</dt><dd>${o.totalPrice ? money(o.totalPrice) : '—'}</dd>
        <dt>Пассажир</dt><dd>${esc(o.passengerContact || o.passengerShort)}</dd>
        <dt>Водитель</dt><dd>${o.driver ? `${esc(o.driver.name)} · ${esc(o.driver.car)} · ${esc(o.driver.plate)}` : '—'}</dd>
        <dt>Создан</dt><dd>${new Date(o.createdAt).toLocaleString('ru-RU')}</dd>
        ${o.cancelReason ? `<dt>Причина отмены</dt><dd>${esc(o.cancelReason)} (${esc(o.cancelledBy || '')})</dd>` : ''}
      </dl>

      ${active ? `<button class="ghost danger" id="d-cancel" style="margin-bottom:14px">Снять заказ с линии</button>` : ''}

      <h3 style="font-size:13px;color:var(--muted);margin:0 0 8px">События</h3>
      <ul class="timeline">
        ${events
          .map(
            (e) => `<li><b>${esc(e.type)}</b> · ${esc(e.actor)}${e.actorDevice ? ` ${esc(e.actorDevice)}` : ''}
                 <div><span>${new Date(e.createdAt).toLocaleTimeString('ru-RU')}</span>
                 ${e.payload ? `<span> · ${esc(JSON.stringify(e.payload)).slice(0, 120)}</span>` : ''}</div></li>`,
          )
          .join('') || '<li>нет событий</li>'}
      </ul>

      <h3 style="font-size:13px;color:var(--muted);margin:16px 0 8px">Чат (${msgs.length})</h3>
      <div class="msgs">
        ${msgs.map((m) => `<div class="msg ${m.from === 'driver' ? 'me' : ''}">${esc(m.text)}</div>`).join('') || '<span class="muted">сообщений нет</span>'}
      </div>
    `;

    if (active) {
      $('d-cancel').addEventListener('click', async () => {
        if (!confirm('Снять заказ?')) return;
        await cancelOrder(o.orderId);
        $('detail').close();
      });
    }

    $('detail').showModal();
  } catch (e) {
    toast(`Ошибка: ${e.message}`);
  }
}

$('d-close').addEventListener('click', () => $('detail').close());

/* ───────── тосты ───────── */

let toastTimer = 0;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 2600);
}
