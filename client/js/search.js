/** Поиск адресов: мои адреса → частые по городу → Photon. */

import { myAddresses } from './store.js';

let panel = null;
let input = null;
let list = null;
let onPick = null;
let onPickOnMap = null;
let getAnchor = null;
let debounceTimer = 0;
let reqId = 0;
let mode = 'to';
let popular = null;
let popularPromise = null;

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function initSearch(opts) {
  panel = document.getElementById('search');
  input = document.getElementById('q');
  list = document.getElementById('results');
  onPick = opts.onPick;
  onPickOnMap = opts.onPickOnMap;
  getAnchor = opts.getAnchor || (() => null);

  input.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    const q = input.value.trim();
    if (!q) {
      renderSuggestions();
      return;
    }
    if (q.length < 3) {
      list.innerHTML = `<li class="r-empty">Введите минимум 3 символа</li>`;
      return;
    }
    debounceTimer = setTimeout(() => search(q), 300);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      clearTimeout(debounceTimer);
      const q = input.value.trim();
      if (q.length >= 3) search(q);
    }
    if (e.key === 'Escape') closeSearch();
  });

  document.getElementById('q-close').addEventListener('click', closeSearch);
  document.getElementById('q-map').addEventListener('click', () => {
    closeSearch();
    onPickOnMap?.(mode);
  });
}

export function openSearch(nextMode = 'to') {
  mode = nextMode;
  panel.hidden = false;
  input.value = '';
  input.placeholder = mode === 'from' ? 'Откуда едем' : 'Куда едем';
  renderSuggestions();
  setTimeout(() => input.focus(), 60);
}

export function closeSearch() {
  panel.hidden = true;
  input.blur();
}

export function isSearchOpen() {
  return panel && !panel.hidden;
}

/* ───────── подсказки до ввода ───────── */

async function renderSuggestions() {
  const mine = myAddresses();
  const pop = await loadPopular().catch(() => []);

  const blocks = [];
  if (mine.length) blocks.push({ title: 'Мои адреса', icon: '◷', items: mine.slice(0, 5) });
  if (pop.length) blocks.push({ title: 'Часто заказывают', icon: '★', items: pop.slice(0, 5) });

  if (!blocks.length) {
    list.innerHTML = `<li class="r-empty">Начните вводить улицу, дом или место</li>`;
    return;
  }

  list.innerHTML = blocks
    .map(
      (b) => `
      <li class="section">${b.title}</li>
      ${b.items.map((it) => itemHtml(it, b.icon)).join('')}`,
    )
    .join('');
  bindItems(blocks.flatMap((b) => b.items));
}

function itemHtml(it, icon) {
  return `
    <li>
      <button data-addr="${esc(it.address)}">
        <span class="r-icon">${icon}</span>
        <span>
          <span class="r-addr">${esc(it.address)}</span>
          <span class="r-sub">${esc(subtitle(it))}</span>
        </span>
      </button>
    </li>`;
}

function subtitle(it) {
  if (it.count > 1) {
    const n = it.count;
    const m10 = n % 10;
    const m100 = n % 100;
    const word = m10 === 1 && m100 !== 11 ? 'раз' : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? 'раза' : 'раз';
    return `${n} ${word}`;
  }
  if (it.district) return it.district;
  return 'Северск';
}

function bindItems(items) {
  list.querySelectorAll('button[data-addr]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const it = items.find((x) => x.address === btn.dataset.addr);
      if (it) resolvePick(it);
    });
  });
}

/** Если у подсказки нет номера дома — уточняем его обратным геокодированием точки. */
async function resolvePick(it) {
  closeSearch();
  let address = it.address;
  if (!it.house) {
    try {
      const r = await fetch(`/api/geo/reverse?lat=${it.lat}&lon=${it.lon}&_=${Date.now()}`).then((x) => x.json());
      if (r?.place?.address) address = r.place.address;
    } catch {
      /* оставляем как есть */
    }
  }
  onPick?.({ lat: it.lat, lon: it.lon, address, entrance: null }, mode);
}

async function loadPopular() {
  if (popular) return popular;
  if (!popularPromise) {
    popularPromise = fetch('/api/geo/popular?limit=6')
      .then((r) => r.json())
      .then((d) => (popular = d.items || []))
      .catch(() => (popular = []));
  }
  return popularPromise;
}

/* ───────── поиск ───────── */

async function search(q) {
  if (!q || q.length < 3) return;
  const my = ++reqId;
  list.innerHTML = `<li class="r-empty">Ищем…</li>`;
  try {
    const anchor = getAnchor() || {};
    const url = `/api/geo/search?q=${encodeURIComponent(q)}&lat=${anchor.lat ?? ''}&lon=${anchor.lon ?? ''}&limit=8&_=${Date.now()}`;
    const res = await fetch(url).then((r) => r.json());
    if (my !== reqId) return;
    const items = res.items || [];
    if (!items.length) {
      list.innerHTML = `<li class="r-empty">Ничего не нашли. Укажите точку на карте.</li>`;
      return;
    }
    list.innerHTML = items
      .map(
        (it, i) => `
      <li>
        <button data-i="${i}">
          <span class="r-icon">◉</span>
          <span>
            <span class="r-addr">${esc(it.address)}</span>
            <span class="r-sub">${esc([it.city, it.district].filter(Boolean).join(', ') || 'Северск')}</span>
          </span>
        </button>
      </li>`,
      )
      .join('');
    list.querySelectorAll('button[data-i]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const it = items[Number(btn.dataset.i)];
        if (it) resolvePick(it);
      });
    });
  } catch (e) {
    if (my !== reqId) return;
    list.innerHTML = `<li class="r-empty">Ошибка поиска: ${esc(e.message)}</li>`;
  }
}
