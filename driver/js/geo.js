/**
 * GPS водителя: watchPosition + троттлинг отправки (раз в 3 с) + Wake Lock,
 * чтобы экран не гас, пока водитель на линии.
 */

let watchId = null;
let wakeLock = null;
let lastSentAt = 0;
let lastSentPos = null;
let sender = null;

const MIN_INTERVAL_MS = 3000;
const MIN_DISTANCE_M = 12;

export function startTracking(onSend) {
  sender = onSend;
  if (!('geolocation' in navigator)) {
    console.warn('geolocation недоступен');
    return;
  }
  if (watchId != null) return;

  watchId = navigator.geolocation.watchPosition(
    (pos) => {
      const { latitude: lat, longitude: lon, heading, speed, accuracy } = pos.coords;
      const nowT = Date.now();
      const moved =
        !lastSentPos || Math.abs(lat - lastSentPos.lat) > 1e-5 || Math.abs(lon - lastSentPos.lon) > 1e-5;

      if (nowT - lastSentAt < MIN_INTERVAL_MS && !moved) return;
      if (nowT - lastSentAt < 1000) return;

      lastSentAt = nowT;
      lastSentPos = { lat, lon };
      sender?.({
        lat,
        lon,
        heading: Number.isFinite(heading) ? heading : null,
        speed: Number.isFinite(speed) ? speed : null,
        accuracy: Number.isFinite(accuracy) ? accuracy : null,
        at: nowT,
      });
    },
    (err) => console.warn('geo error', err.message),
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 },
  );

  requestWakeLock();
}

export function stopTracking() {
  if (watchId != null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
  lastSentPos = null;
  releaseWakeLock();
}

export async function requestWakeLock() {
  try {
    if (!('wakeLock' in navigator) || wakeLock) return;
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => {
      wakeLock = null;
    });
  } catch (e) {
    // отказ — не критично, просто экран может гаснуть
  }
}

export function releaseWakeLock() {
  try {
    wakeLock?.release();
  } catch {}
  wakeLock = null;
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && watchId != null) {
    lastSentAt = 0; // отправим свежую точку сразу после возврата
    requestWakeLock();
  }
});
