import { deviceId, prefs, savePrefs, rememberAddress } from './store.js';
import { unlock, beep, vibrate } from './sound.js';
import {
  initMap, onMoveEnd, pointAtScreen, flyTo, setA, setB, clearB,
  setRoute, fitRoute, setCar, clearCar, pickOnMap, cancelPick, setMe,
} from './map.js';
import { initSearch, openSearch, closeSearch } from './search.js';
import { renderLive, appendMessage, updateLiveBits } from './order.js';
import { socket, emitAck } from './socket.js';
import { calcSuggested } from '/shared/tariffs.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const state = {
  cfg: null,
  a: null,
  b: null,
  route: null,
  boost: 0,
  suggested: 0,
  price: 0,
  status: 'idle',
  order: null,
  driver: null,
  driverPos: null,
  timer: null,
  stats: null,
  chat: [],
  presets: [],
  receipt: null,
  rated: false,
  rating: { value: 0, tags: [] },
  cancelAsk: false,
  cancelMessage: '',
  cancelFee: 0,
  pickMode: 'none', // none | to | from
};

/* ───────────────────────── boot ───────────────────────── */

init().catch((e) => {
  console.error(e);
  banner(`Не удалось запустить приложение: ${e.message}`);
});

async function init() {
  const cfg = await fetch('/api/config').then((r) => r.json());
  state.cfg = cfg;
  state.presets = cfg.chatPresets.passenger;

  restorePrefs();

  // обработчики — до первой загрузки карты, иначе можно пропустить session:state
  bindSocket();
  if (socket.connected) hello();

  try {
    await initMap(cfg);
    $('pin').hidden = false;
    if (state.order) adopt(state.order);
  } catch (e) {
    banner('Карта не загрузилась. Проверьте интернет.');
    console.error(e);
  }

  bindIdle();
  bindSheetDrag();
  bindSearch();

  updatePinPosition();
  window.addEventListener('resize', updatePinPosition);
  window.addEventListener('orientationchange', () => setTimeout(updatePinPosition, 300));

  startGeolocation();
  updateOnlineCount();
  setTimeout(() => {
    if (!state.geoFirst) reverseFromCenter();
  }, 1500);
}

/** Пин стоит в центре свободной части карты над шторкой. */
function pinY() {
  const sheet = $('sheet-idle');
  const h = sheet && !sheet.hidden ? sheet.getBoundingClientRect().height : 0;
  const visible = window.innerHeight - Math.max(0, h - sheetOffsets.idle);
  return Math.max(120, Math.round(visible / 2));
}

function updatePinPosition() {
  const pin = $('pin');
  if (!pin) return;
  pin.style.top = `${pinY()}px`;
  // пин нужен только когда точка А выбирается картой:
  // либо Б ещё нет, либо идёт уточнение точки подачи
  pin.hidden = !!state.b && state.pickMode === 'none';
}

/* ───────────────────── форма заказа ───────────────────── */

function restorePrefs() {
  const p = prefs();
  $('contact').value = p.contact || '';
  $('contact-kind').value = p.contactKind || 'phone';
  $('comment').value = p.comment || '';
  $('entrance-from').value = p.entranceFrom || '';
}

function bindIdle() {
  $('btn-from').addEventListener('click', () => {
    unlock();
    openSearch('from');
  });

  $('btn-to').addEventListener('click', () => {
    unlock();
    openSearch('to');
  });

  $('btn-to-map').addEventListener('click', () => startPick('to'));
  $('btn-from-map').addEventListener('click', () => {
    toast('Тапните по карте, чтобы поставить точку подачи');
    startPick('from');
  });

  $('btn-locate').addEventListener('click', () => {
    unlock();
    locateMe();
  });

  for (const sel of ['#entrance-from', '#entrance-to', '#comment', '#contact', '#contact-kind']) {
    $(sel.slice(1)).addEventListener('change', persistForm);
  }
  $('entrance-from').addEventListener('input', (e) => {
    if (state.a) state.a.entrance = e.target.value.trim() || null;
  });
  $('entrance-to').addEventListener('input', (e) => {
    if (state.b) state.b.entrance = e.target.value.trim() || null;
  });

  document.querySelectorAll('[data-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.toggle;
      const panel = $(`panel-${key}`);
      const open = panel.hidden;
      panel.hidden = !open;
      btn.classList.toggle('on', open);
      if (open) {
        panel.querySelector('textarea, input')?.focus();
      } else if (document.activeElement && panel.contains(document.activeElement)) {
        document.activeElement.blur();
      }
      requestAnimationFrame(updatePinPosition);
    });
  });

  document.querySelectorAll('[data-boost]').forEach((btn) => {
    btn.addEventListener('click', () => {
      unlock();
      const delta = Number(btn.dataset.boost);
      changeBoost(delta);
    });
  });

  $('btn-order').addEventListener('click', placeOrder);

  onMoveEnd(() => {
    if (state.pickMode !== 'none') return;
    if (document.body.dataset.screen !== 'idle') return;
    debounceReverse();
  });

  $('banner').addEventListener('click', () => {
    if (state.pickMode !== 'none') stopPick();
  });
}

function persistForm() {
  savePrefs({
    contact: $('contact').value.trim(),
    contactKind: $('contact-kind').value,
    comment: $('comment').value.trim(),
    entranceFrom: $('entrance-from').value.trim(),
  });
}

function bindSearch() {
  initSearch({
    onPick: (p, mode) => {
      if (mode === 'from') applyPointA(p);
      else setPointB(p);
    },
    onPickOnMap: (mode) => startPick(mode === 'from' ? 'from' : 'to'),
    getAnchor: () => state.a || getCenter(),
  });
}

/** Точка подачи, выбранная из подсказок: двигаем карту так, чтобы пин попал на неё. */
function applyPointA(p) {
  state.a = { lat: p.lat, lon: p.lon, address: p.address, entrance: $('entrance-from').value.trim() || null };
  $('addr-from').textContent = p.address;
  $('addr-from').classList.remove('empty');
  setA(state.a);
  flyTo(p.lat, p.lon, 16.5, pinY() - window.innerHeight / 2);
  if (state.b) updateRoute();
  updatePinPosition();
}

let reverseTimer = 0;
function debounceReverse() {
  clearTimeout(reverseTimer);
  reverseTimer = setTimeout(reverseFromCenter, 350);
}

async function reverseFromCenter() {
  const c = pointAtScreen(window.innerWidth / 2, pinY());
  if (!c) return;  try {
    const res = await fetch(`/api/geo/reverse?lat=${c.lat}&lon=${c.lon}&_=${Date.now()}`).then((r) => r.json());
    const place = res.place || {};
    state.a = {
      lat: c.lat,
      lon: c.lon,
      address: place.address || `${c.lat.toFixed(5)}, ${c.lon.toFixed(5)}`,
      entrance: $('entrance-from').value.trim() || null,
    };
    $('addr-from').textContent = state.a.address;
    $('addr-from').classList.remove('empty');
    setA(state.a);
    if (state.b) updateRoute();
  } catch {
    $('addr-from').textContent = 'Не удалось определить адрес';
  }
}

function setPointB(p) {
  state.b = { ...p, entrance: $('entrance-to').value.trim() || null };
  $('addr-to').textContent = p.address || 'Точка на карте';
  $('addr-to').classList.remove('empty');
  setB(state.b);
  stopPick();
  updatePinPosition();
  updateRoute();
}

async function updateRoute() {
  if (!state.a || !state.b) return;
  try {
    const res = await fetch('/api/geo/route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: { lat: state.a.lat, lon: state.a.lon },
        to: { lat: state.b.lat, lon: state.b.lon },
      }),
    }).then((r) => r.json());

    if (!res.ok) {
      toast('Не удалось построить маршрут');
      return;
    }
    state.route = res.route;
    setRoute(res.route.geometry);
    fitRoute(res.route.geometry);

    const km = res.route.distanceM / 1000;
    const min = Math.round(res.route.durationS / 60);
    $('route-info').hidden = false;
    $('route-km').textContent = `${km < 1 ? Math.round(res.route.distanceM) + ' м' : km.toFixed(1) + ' км'}`;
    $('route-min').textContent = `${min} мин`;

    recalcPrice();
  } catch {
    toast('Маршрут недоступен');
  }
}

function recalcPrice() {
  if (!state.route || !state.cfg) return;
  state.suggested = calcSuggested(
    { distanceM: state.route.distanceM, durationS: state.route.durationS },
    state.cfg.tariff,
  );
  state.boost = clampBoostClient(state.boost, state.suggested);
  state.price = state.suggested + state.boost;
  paintPrice();
  $('btn-order').disabled = false;
  updatePinPosition();
}

function clampBoostClient(value, suggested) {
  const t = state.cfg.tariff;
  const min = Math.max(-t.boost.floorBelowSuggested, t.minimumFare - suggested);
  return clamp(Math.round(value), min, t.boost.max);
}

function changeBoost(delta) {
  if (!state.suggested) return;
  const next = clampBoostClient(state.boost + delta, state.suggested);
  if (next === state.boost) {
    toast(delta > 0 ? 'Выше максимума уже нельзя' : 'Ниже минимальной цены нельзя');
    return;
  }
  state.boost = next;
  state.price = state.suggested + next;
  paintPrice();
}

function paintPrice() {
  $('price').textContent = state.price || '—';
  if (!state.boost) {
    $('price-note').textContent = 'цена по маршруту';
  } else if (state.boost > 0) {
    $('price-note').textContent = `расчёт ${state.suggested} ₽ + ${state.boost} ₽ за срочность`;
  } else {
    $('price-note').textContent = `расчёт ${state.suggested} ₽ − ${-state.boost} ₽`;
  }
  document.querySelectorAll('[data-boost]').forEach((b) => {
    const d = Number(b.dataset.boost);
    const next = clampBoostClient(state.boost + d, state.suggested || 1);
    b.disabled = !state.suggested || next === state.boost;
  });
}

function startPick(kind) {
  if (state.pickMode === kind) return stopPick();
  state.pickMode = kind;
  $('pin').hidden = true;
  if (window.innerWidth < 700) {
    const sheet = $('sheet-idle');
    sheet.style.transform = 'translateX(-50%) translateY(100%)';
  }
  banner('Тапните по карте · нажмите, чтобы отменить', true);
  pickOnMap(async (ll) => {
    const address = await reverseAt(ll.lat, ll.lon);
    if (state.pickMode === 'from') {
      state.a = { ...ll, address, entrance: $('entrance-from').value.trim() || null };
      $('addr-from').textContent = address;
      setA(state.a);
      stopPick();
      if (state.b) updateRoute();
    } else {
      setPointB({ ...ll, address });
    }
  });
}

function stopPick() {
  if (state.pickMode === 'none') return;
  state.pickMode = 'none';
  cancelPick();
  banner('', false);
  const sheet = $('sheet-idle');
  sheet.style.transform = '';
  updatePinPosition();
}

async function reverseAt(lat, lon) {
  try {
    const res = await fetch(`/api/geo/reverse?lat=${lat}&lon=${lon}&_=${Date.now()}`).then((r) => r.json());
    return res.place?.address || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  } catch {
    return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  }
}

/** Реальный GPS: watchPosition на всё время работы + первая точка задаёт «Откуда». */
let geoWatch = null;

function startGeolocation() {
  if (!('geolocation' in navigator)) {
    banner('Браузер не поддерживает геолокацию — точку подачи выбирайте на карте', true);
    return;
  }
  if (geoWatch != null) return;
  geoWatch = navigator.geolocation.watchPosition(onGeoFix, onGeoError, {
    enableHighAccuracy: true,
    maximumAge: 3000,
    timeout: 20000,
  });
}

function onGeoFix(pos) {
  const { latitude: lat, longitude: lon, accuracy } = pos.coords;
  state.me = { lat, lon, accuracy };
  setMe(state.me);

  if (state.geoFirst) return;
  state.geoFirst = true;
  applyGpsPoint(lat, lon);
}

async function applyGpsPoint(lat, lon) {
  const address = await reverseAt(lat, lon);
  applyPointA({ lat, lon, address });
  flyTo(lat, lon, 17, pinY() - window.innerHeight / 2);
  $('addr-from').classList.remove('empty');
}

function onGeoError(err) {
  if (state.geoFirst) return;
  state.geoFirst = true;

  if (err.code === 1) {
    banner('Нет доступа к геолокации. Разрешите её в настройках сайта — иначе точка подачи берётся по карте', true);
    setTimeout(() => banner('', false), 7000);
    reverseFromCenter();
  } else {
    toast('Не удалось поймать GPS, берём центр карты');
    reverseFromCenter();
  }
}

function locateMe() {
  if (!navigator.geolocation) return toast('Геолокация недоступна');
  toast('Определяем местоположение…', 1500);
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const { latitude: lat, longitude: lon } = pos.coords;
      state.me = { lat, lon };
      setMe(state.me);
      applyGpsPoint(lat, lon);
    },
    () => toast('GPS недоступен. Проверьте разрешение на геолокацию'),
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
  );
}

async function placeOrder() {
  if (!state.a || !state.b) {
    toast('Укажите точки А и Б');
    return;
  }
  persistForm();
  const btn = $('btn-order');
  btn.disabled = true;
  btn.textContent = 'Отправляем…';

  const res = await emitAck('client:order_create', {
    idempotencyKey: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    from: { ...state.a, entrance: $('entrance-from').value.trim() || null },
    to: { ...state.b, entrance: $('entrance-to').value.trim() || null },
    comment: $('comment').value.trim() || null,
    contact: $('contact').value.trim() || null,
    contactKind: $('contact-kind').value,
    osrmRoute: state.route
      ? { distanceM: state.route.distanceM, durationS: state.route.durationS, geometry: state.route.geometry }
      : null,
    boostTotal: state.boost,
  });

  btn.textContent = 'Заказать';

  if (!res.ok) {
    btn.disabled = false;
    toast(res.message || 'Не удалось создать заказ');
    return;
  }

  state.order = res.data.order;
  state.price = res.data.order.price;
  state.boost = res.data.order.boostTotal || 0;
  state.status = 'searching';
  state.chat = [];
  state.stats = { searchedSec: 0, price: state.price };

  // запоминаем адреса — они всплывут в подсказках при следующем заказе
  rememberAddress(state.a);
  rememberAddress(state.b);

  enterLive();
}

/* ───────────────────── экран поездки ───────────────────── */

function enterLive() {
  document.body.dataset.screen = 'live';
  $('sheet-idle').hidden = true;
  $('sheet-live').hidden = false;
  $('pin').hidden = true;
  sheetOffsets.live = 0;
  $('sheet-live').style.transform = '';
  render();
}

function render() {
  renderLive($('live'), liveState(), actions);
}

function liveState() {
  return {
    status: state.status,
    order: state.order,
    driver: state.driver,
    driverPos: state.driverPos,
    timer: state.timer,
    chat: state.chat,
    presets: state.presets,
    stats: state.stats,
    receipt: state.receipt,
    rated: state.rated,
    rating: state.rating,
    cancelAsk: state.cancelAsk,
    boost: state.boost,
    price: state.price,
    cancelMessage: state.cancelMessage,
    cancelFee: state.cancelFee,
  };
}

const actions = {
  call() {
    const c = String(state.driver?.contact || '').replace(/[^\d+]/g, '');
    if (!c) return toast('Телефон водителя недоступен');
    window.location.href = `tel:${c}`;
  },
  chatPreset(key) {
    if (!state.order) return;
    emitAck('client:chat_send', { orderId: state.order.orderId, kind: 'preset', presetKey: key });
  },
  chatSend(text) {
    if (!state.order) return;
    emitAck('client:chat_send', { orderId: state.order.orderId, kind: 'text', text });
  },
  rate(v) {
    state.rating = { ...state.rating, value: v, tags: [] };
    render();
  },
  rateTag(key) {
    const tags = new Set(state.rating.tags);
    tags.has(key) ? tags.delete(key) : tags.add(key);
    state.rating = { ...state.rating, tags: [...tags] };
    render();
  },
  async rateSend() {
    const res = await emitAck('client:rating_submit', {
      orderId: state.order?.orderId,
      rating: state.rating.value,
      tags: state.rating.tags,
      comment: null,
    });
    if (res.ok) {
      state.rated = true;
      toast('Спасибо! Оценка учтена');
      render();
    } else {
      toast(res.message || 'Не удалось сохранить оценку');
    }
  },
  cancelAsk(v) {
    state.cancelAsk = v;
    render();
  },
  async cancel(reason) {
    const res = await emitAck('client:order_cancel', { orderId: state.order?.orderId, reason });
    if (!res.ok) toast(res.message || 'Не удалось отменить');
  },
  async boost(delta) {
    const res = await emitAck('client:order_boost', { orderId: state.order?.orderId, delta });
    if (!res.ok) toast(res.message || 'Цену изменить нельзя');
  },
  newOrder() {
    resetToIdle();
  },
};

function resetToIdle() {
  document.body.dataset.screen = 'idle';
  $('sheet-live').hidden = true;
  $('sheet-idle').hidden = false;
  $('pin').hidden = false;  state.status = 'idle';
  state.order = null;
  state.driver = null;
  state.driverPos = null;
  state.timer = null;
  state.chat = [];
  state.receipt = null;
  state.rated = false;
  state.rating = { value: 0, tags: [] };
  state.cancelAsk = false;
  clearCar();
  clearB();
  state.b = null;
  $('addr-to').textContent = 'Укажите адрес';
  $('addr-to').classList.add('empty');
  $('route-info').hidden = true;
  $('price').textContent = '—';
  $('btn-order').disabled = true;
  state.route = null;
  state.boost = 0;
  state.suggested = 0;
  state.price = 0;
  updatePinPosition();
  updateOnlineCount();
}

/* ───────────────────── сокет ───────────────────── */

function hello() {
  emitAck('session:hello', { deviceId: deviceId(), role: 'passenger', appVersion: '1.0.0' });
}

function bindSocket() {
  socket.on('connect', () => {
    banner('', false);
    hello();
  });

  socket.on('disconnect', () => banner('Нет связи с сервером. Переподключаемся…', true));
  socket.io.on('reconnect_attempt', () => banner('Нет связи с сервером. Переподключаемся…', true));

  socket.on('session:state', (s) => {
    $('online-count').textContent = s.driversOnline ?? '—';
    if (s.activeOrder) {
      adopt(s.activeOrder);
    } else if (['searching', 'accepted', 'arrived', 'in_progress'].includes(state.status)) {
      // сервер больше не знает о заказе (например, перезапуск)
      resetToIdle();
      toast('Активный заказ не найден. Попробуйте заново.');
    }
  });

  socket.on('order:created', (p) => {
    if (p?.order) {
      state.order = p.order;
      state.price = p.order.price;
    }
    if (state.status !== 'searching') {
      state.status = 'searching';
      enterLive();
    }
  });

  socket.on('order:search_stats', (p) => {
    if (state.status !== 'searching') return;
    state.stats = p;
    if (p.price) state.price = p.price;
    render();
  });

  socket.on('order:price_updated', (p) => {
    state.price = p.price;
    state.boost = p.boostTotal;
    if (state.status === 'searching') render();
  });

  socket.on('order:driver_assigned', (p) => {
    state.driver = p.driver;
    state.driverPos = p.driverPosition;
    state.status = 'accepted';
    state.order = { ...(state.order || {}), ...p };
    if (p.driverPosition) setCar(p.driverPosition);
    if (state.order.route?.geometry) fitRoute(state.order.route.geometry, [p.driverPosition]);
    enterLive();
    beep('assigned');
    vibrate([120, 60, 120]);
  });

  socket.on('order:driver_position', (p) => {
    state.driverPos = p;
    setCar(p);
    const eta = $('lv-sub');
    if (eta && state.status === 'accepted' && Number.isFinite(p.etaToPickupS)) {
      eta.textContent = `Подача ~${Math.max(1, Math.round(p.etaToPickupS / 60))} мин`;
    }
  });

  socket.on('order:status', (p) => {
    if (!state.order || p.orderId !== state.order.orderId) return;
    const prev = state.status;

    if (p.status === 'searching') {
      // водитель отказался — заказ снова в поиске
      state.status = 'searching';
      state.driver = null;
      state.driverPos = null;
      state.timer = null;
      state.boost = p.boostTotal ?? state.boost;
      state.price = p.price ?? state.price;
      clearCar();
      beep('cancel');
      toast(p.message || 'Ищем другую машину');
      render();
      return;
    }

    state.status = p.status;
    if (p.version) state.order = { ...state.order, ...p };

    if (p.status === 'arrived') {
      beep('arrived');
      vibrate([200, 100, 200]);
      state.timer = {
        phase: 'waiting',
        freeRemainingSec: Math.max(0, Math.round(((p.freeWaitingUntil || 0) - Date.now()) / 1000)),
        freeUntil: p.freeWaitingUntil,
        waitingFee: 0,
      };
    }

    if (p.status === 'in_progress') {
      state.timer = { phase: 'ride', etaToDropoffS: state.order.route?.durationS };
      document.getElementById('pin').hidden = true;
    }

    if (prev !== state.status) render();
    else updateLiveBits($('live'), liveState());
  });

  socket.on('order:timer', (p) => {
    if (!state.order || p.orderId !== state.order.orderId) return;
    state.timer = p;
    updateLiveBits($('live'), liveState());
  });

  socket.on('order:driver_unstable', (p) => {
    if (p.recovered) {
      toast('Связь с водителем восстановлена');
    } else {
      toast('Связь с водителем пропала, держим заказ');
      banner('Водитель вне зоны связи. Заказ сохраняется 3 минуты.', true);
      setTimeout(() => banner('', false), 6000);
    }
  });

  socket.on('order:cancelled', (p) => {
    state.status = 'cancelled';
    state.cancelMessage = p.message || reasonText(p.reason);
    state.cancelFee = p.fee || 0;
    clearCar();
    beep('cancel');
    render();
  });

  socket.on('order:completed', (p) => {
    state.status = 'completed';
    state.receipt = p;
    state.order = { ...(state.order || {}), ...p };
    state.timer = null;
    state.rated = false;
    state.rating = { value: 0, tags: [] };
    clearCar();
    beep('done');
    vibrate([80, 40, 80]);
    render();
  });

  socket.on('chat:message', (p) => {
    if (!state.order || p.orderId !== state.order.orderId) return;
    if (state.chat.some((m) => m.messageId === p.messageId)) return;
    state.chat.push(p);
    appendMessage($('live'), p);
    if (p.from === 'driver') vibrate(60);
  });

  socket.on('notify:toast', (p) => p?.message && toast(p.message));
}

function reasonText(reason) {
  const map = {
    changed_plans: 'Вы отменили заказ',
    long_wait: 'Вы отменили заказ',
    mistake: 'Вы отменили заказ',
    found_other: 'Вы отменили заказ',
    driver_asked: 'Вы отменили заказ',
    passenger_no_show: 'Водитель уехал: вы не вышли',
    driver_unreachable: 'Водитель пропал со связи',
    no_drivers: 'Машин не нашлось',
    search_timeout: 'Истекло время поиска',
  };
  return map[reason] || 'Заказ отменён';
}

function adopt(order) {
  state.order = order;
  state.status = order.status;
  state.price = order.price;
  state.boost = order.boostTotal || 0;
  state.driver = order.driver || null;
  state.driverPos = order.driverPosition || null;
  state.timer = order.timer || null;
  state.chat = order.chat?.messages || [];

  if (order.from) setA(order.from);
  if (order.to) {
    setB(order.to);
    state.b = order.to;
    $('addr-to').textContent = order.to.address;
    $('addr-to').classList.remove('empty');
  }
  if (order.status !== 'completed' && order.status !== 'cancelled') {
    if (order.route?.geometry) {
      setRoute(order.route.geometry);
      fitRoute(order.route.geometry);
    }
    if (order.driverPosition) setCar(order.driverPosition);
  }
  enterLive();
}

/* ───────────────────── мелочи ───────────────────── */

function updateOnlineCount() {
  fetch('/api/stats/presence')
    .then((r) => r.json())
    .then((d) => {
      $('online-count').textContent = d.driversFree ?? '—';
    })
    .catch(() => {});
}
setInterval(updateOnlineCount, 20000);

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

const sheetOffsets = { idle: 0, live: 0 };

function bindSheetDrag() {
  setupDrag($('sheet-idle'), 'idle');
  setupDrag($('sheet-live'), 'live');
}

function setupDrag(sheet, key) {
  const grab = sheet.querySelector('.grab');
  if (!grab) return;
  let dragging = false;
  let startY = 0;
  let startOffset = 0;
  let maxOffset = 0;

  grab.addEventListener('pointerdown', (e) => {
    dragging = true;
    startY = e.clientY;
    startOffset = sheetOffsets[key];
    maxOffset = Math.max(0, sheet.offsetHeight - 92);
    sheet.classList.add('dragging');
    grab.setPointerCapture(e.pointerId);
  });

  grab.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    sheetOffsets[key] = clamp(e.clientY - startY + startOffset, 0, maxOffset);
    sheet.style.transform = `translateX(-50%) translateY(${sheetOffsets[key]}px)`;
  });

  const finish = () => {
    if (!dragging) return;
    dragging = false;
    sheet.classList.remove('dragging');
    sheetOffsets[key] = sheetOffsets[key] > maxOffset * 0.3 ? maxOffset : 0;
    sheet.style.transform = sheetOffsets[key]
      ? `translateX(-50%) translateY(${sheetOffsets[key]}px)`
      : '';
    if (key === 'idle') {
      $('pin').classList.toggle('up', sheetOffsets.idle > 0);
      updatePinPosition();
      debounceReverse();
    }
  };

  grab.addEventListener('pointerup', finish);
  grab.addEventListener('pointercancel', finish);
}

document.addEventListener('touchstart', () => unlock(), { once: true, passive: true });
document.addEventListener('click', () => unlock(), { once: true });
