/** Звуки и вибрация. WebAudio требует «разблокировки» после первого касания. */

let ac = null;

export function unlock() {
  try {
    if (!ac) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      ac = new Ctx();
    }
    if (ac.state === 'suspended') ac.resume();
  } catch {
    /* без звука живём */
  }
}

function tone(freq, duration, { type = 'sine', gain = 0.07, delay = 0 } = {}) {
  if (!ac) return;
  const t0 = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(g).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.05);
}

export function beep(kind) {
  unlock();
  switch (kind) {
    case 'assigned':
      tone(660, 0.12);
      tone(880, 0.16, { delay: 0.14 });
      break;
    case 'arrived':
      tone(740, 0.14);
      tone(990, 0.14, { delay: 0.16 });
      tone(740, 0.18, { delay: 0.34 });
      break;
    case 'cancel':
      tone(420, 0.18, { type: 'triangle', gain: 0.09 });
      tone(300, 0.24, { type: 'triangle', gain: 0.09, delay: 0.16 });
      break;
    case 'done':
      tone(620, 0.1);
      tone(780, 0.1, { delay: 0.1 });
      tone(1040, 0.18, { delay: 0.2 });
      break;
    default:
      tone(700, 0.08);
  }
}

export function vibrate(pattern) {
  try {
    if (navigator.vibrate) navigator.vibrate(pattern);
  } catch {
    /* нет вибрации — ок */
  }
}
