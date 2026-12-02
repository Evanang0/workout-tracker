// Rest timer + beeps, and the bike-interval schedule. The rest timer uses a wall-clock
// end time, so it stays correct if the phone locks and JS is paused.

let ctx;
/** iOS only allows audio after a user gesture; call from a tap handler. */
export function unlockAudio() {
  try {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
  } catch {}
}

export function beep(freq = 880, dur = 0.15, n = 1) {
  try {
    navigator.vibrate?.(n > 1 ? [150, 100, 150] : 150);
    if (!ctx) return;
    const t0 = ctx.currentTime;
    for (let i = 0; i < n; i++) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.35, t0 + i * 0.3);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + i * 0.3 + dur);
      o.connect(g).connect(ctx.destination);
      o.start(t0 + i * 0.3);
      o.stop(t0 + i * 0.3 + dur + 0.05);
    }
  } catch {}
}

export const rest = {
  end: 0,
  total: 0,
  h: null,
  fired: false,
  render: () => {},
  start(sec) {
    this.total = sec;
    this.end = Date.now() + sec * 1000;
    this.fired = false;
    clearInterval(this.h);
    this.h = setInterval(() => this.tick(), 250);
    this.tick();
  },
  stop() {
    clearInterval(this.h);
    this.h = null;
    this.end = 0;
    this.render(null);
  },
  tick() {
    if (!this.end) return;
    const left = (this.end - Date.now()) / 1000;
    if (left <= 0 && !this.fired) {
      this.fired = true;
      beep(880, 0.25, 3);
    }
    if (left < -30) return this.stop(); // clear "Go!" after 30 s
    this.render(left);
  },
};

/**
 * Interval session as a list of phases with clock minutes, e.g. 4×4:
 * 0–10 warm-up, 10–14 interval 1, 14–17 easy, … 31–35 interval 4, 35–40 cool-down.
 */
export function intervalSchedule(ex) {
  const P = [];
  let t = 0;
  const add = (name, min, kind, watts) => {
    min = Number(min) || 0;
    if (min <= 0) return;
    P.push({ name, from: t, to: t + min, kind, watts });
    t += min;
  };
  add('Warm-up', ex.warmup, 'easy', 'easy');
  for (let k = 1; k <= ex.count; k++) {
    add(`Interval ${k}`, ex.work, 'work', `${ex.workWatts} W`);
    if (k < ex.count) add('Easy', ex.easy, 'easy', `${ex.easyWatts} W`);
  }
  add('Cool-down', ex.cooldown, 'easy', 'easy');
  return P;
}
