/** Карта: MapLibre GL + OpenFreeMap, маршрут, маркер машины, режим «точка на карте». */

let map = null;
let markerA = null;
let markerB = null;
let carMarker = null;
let carRotEl = null;
let carCurrent = null;
let carTarget = null;
let carRotation = 0;
let carRaf = 0;
let clickHandler = null;

const EMPTY = { type: 'FeatureCollection', features: [] };

const CAR_SVG = `
<div class="car-rot" style="transform:rotate(0deg);transition:none">
  <svg width="34" height="34" viewBox="0 0 34 34" fill="none">
    <rect x="7" y="4" width="20" height="26" rx="8" fill="#ffcf33"/>
    <rect x="10.5" y="7" width="13" height="8" rx="4" fill="#12211b"/>
    <rect x="10.5" y="18.5" width="13" height="6" rx="3" fill="#12211b" opacity=".55"/>
    <rect x="5.5" y="9" width="2.6" height="6" rx="1.3" fill="#ffcf33"/>
    <rect x="25.9" y="9" width="2.6" height="6" rx="1.3" fill="#ffcf33"/>
  </svg>
</div>`;

export function initMap(cfg) {
  map = new maplibregl.Map({
    container: 'map',
    style: cfg.mapStyleUrl,
    center: [cfg.city.center.lon, cfg.city.center.lat],
    zoom: cfg.city.zoom,
    attributionControl: false,
    dragRotate: false,
    pitchWithRotate: false,
    maxZoom: 18,
    minZoom: 10,
  });

  // Атрибуция OSM выведена текстом в шторке (см. index.html) — контрол здесь мешает.
  map.dragRotate?.disable();
  map.touchZoomRotate?.disableRotation();

  return new Promise((resolve, reject) => {
    const failTimer = setTimeout(() => reject(new Error('Карта не загрузилась за 15 с')), 15000);
    map.on('load', () => {
      clearTimeout(failTimer);
      map.addSource('route', { type: 'geojson', data: EMPTY });
      map.addLayer({
        id: 'route-casing',
        type: 'line',
        source: 'route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#07100c', 'line-width': 9, 'line-opacity': 0.5 },
      });
      map.addLayer({
        id: 'route-line',
        type: 'line',
        source: 'route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffcf33', 'line-width': 5, 'line-opacity': 0.95 },
      });
      resolve(map);
    });
    map.on('error', (e) => console.warn('map:', e?.error?.message || e));
  });
}

export function onMoveEnd(cb) {
  // именно dragend: программные перелёты (fitRoute/flyTo) не должны менять точку А
  map?.on('dragend', cb);
}

export function getCenter() {
  if (!map) return null;
  const c = map.getCenter();
  return { lat: c.lat, lon: c.lng };
}

/** Координата под произвольной точкой экрана (пин стоит не в центре — мешает шторка). */
export function pointAtScreen(x, y) {
  if (!map) return null;
  const ll = map.unproject([x, y]);
  return { lat: ll.lat, lon: ll.lng };
}

export function flyTo(lat, lon, zoom = 16, offsetY = 0) {
  map?.flyTo({ center: [lon, lat], zoom, speed: 0.9, offset: [0, offsetY] });
}

/** Синяя точка «вы здесь» по реальному GPS. */
let meMarker = null;

export function setMe(p) {
  if (!map || !p) return;
  if (!meMarker) {
    const el = document.createElement('div');
    el.className = 'me-dot';
    el.innerHTML = '<span></span>';
    meMarker = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([p.lon, p.lat]).addTo(map);
  } else {
    meMarker.setLngLat([p.lon, p.lat]);
  }
}

export function clearMe() {
  if (meMarker) {
    meMarker.remove();
    meMarker = null;
  }
}

export function setA(p) {  if (!p || !map) return;
  if (!markerA) {
    const el = document.createElement('div');
    el.className = 'map-dot';
    markerA = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([p.lon, p.lat]).addTo(map);
  } else {
    markerA.setLngLat([p.lon, p.lat]);
  }
}

export function setB(p) {
  if (!p || !map) return;
  if (!markerB) {
    const el = document.createElement('div');
    el.className = 'map-dot b';
    markerB = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([p.lon, p.lat]).addTo(map);
  } else {
    markerB.setLngLat([p.lon, p.lat]);
    markerB.getElement().hidden = false;
  }
}

export function clearB() {
  if (markerB) {
    markerB.remove();
    markerB = null;
  }
  setRoute(null);
}

export function setRoute(geometry) {
  if (!map || !map.getSource('route')) return;
  if (!geometry || !geometry.length) {
    map.getSource('route').setData(EMPTY);
    return;
  }
  map.getSource('route').setData({
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: geometry },
    properties: {},
  });
}

export function fitRoute(geometry, extra = []) {
  if (!map || !geometry || geometry.length < 2) return;
  const b = new maplibregl.LngLatBounds();
  geometry.forEach(([lon, lat]) => b.extend([lon, lat]));
  extra.forEach((p) => p && Number.isFinite(p.lat) && b.extend([p.lon, p.lat]));
  map.fitBounds(b, { padding: { top: 90, bottom: 320, left: 40, right: 40 }, duration: 700, maxZoom: 16 });
}

export function setCar(p) {
  if (!p || !map) return;
  if (!carMarker) {
    const el = document.createElement('div');
    el.className = 'car-marker';
    el.innerHTML = CAR_SVG;
    carRotEl = el.querySelector('.car-rot');
    carMarker = new maplibregl.Marker({ element: el, anchor: 'center' })
      .setLngLat([p.lon, p.lat])
      .addTo(map);
    carCurrent = { lat: p.lat, lon: p.lon };
  }
  carTarget = { lat: p.lat, lon: p.lon };
  if (Number.isFinite(p.bearing)) carRotation = p.bearing;
  if (carRotEl) carRotEl.style.transform = `rotate(${carRotation}deg)`;
  if (!carRaf) carRaf = requestAnimationFrame(stepCar);
}

function stepCar() {
  if (!carMarker || !carTarget || !carCurrent) {
    carRaf = 0;
    return;
  }
  const k = 0.18;
  carCurrent.lat += (carTarget.lat - carCurrent.lat) * k;
  carCurrent.lon += (carTarget.lon - carCurrent.lon) * k;
  carMarker.setLngLat([carCurrent.lon, carCurrent.lat]);
  const done =
    Math.abs(carTarget.lat - carCurrent.lat) < 1e-6 &&
    Math.abs(carTarget.lon - carCurrent.lon) < 1e-6;
  carRaf = done ? 0 : requestAnimationFrame(stepCar);
}

export function clearCar() {
  if (carMarker) {
    carMarker.remove();
    carMarker = null;
    carRotEl = null;
    carCurrent = null;
    carTarget = null;
  }
}

/** Режим «тап по карте выбирает точку». */
export function pickOnMap(cb) {
  cancelPick();
  map.getCanvas().style.cursor = 'crosshair';
  clickHandler = (e) => {
    const { lng, lat } = e.lngLat;
    cancelPick();
    cb({ lat, lon: lng });
  };
  map.on('click', clickHandler);
}

export function cancelPick() {
  if (map) map.getCanvas().style.cursor = '';
  if (clickHandler && map) {
    map.off('click', clickHandler);
    clickHandler = null;
  }
}

export function resize() {
  map?.resize();
}
