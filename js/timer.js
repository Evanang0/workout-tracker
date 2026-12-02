// Rest timer, interval (phase) timer, and beeps. Timers use wall-clock end times,
// so they stay correct if the phone locks and JS is paused.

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

/** Build bike-interval phases from an intervals exercise config (minutes). */
export function buildPhases(ex) {
  const m = (x) => Math.round(Number(x) * 60);
  const P = [];
  if (ex.warmup) P.push({ name: 'Warm-up', sec: m(ex.warmup), watts: 'easy', kind: 'easy' });
  for (let k = 1; k <= ex.count; k++) {
    P.push({ name: `Interval ${k} of ${ex.count}`, sec: m(ex.work), watts: `${ex.workWatts} W`, kind: 'work' });
    if (k < ex.count) P.push({ name: 'Easy', sec: m(ex.easy), watts: `${ex.easyWatts} W`, kind: 'easy', after: k });
    else P.push({ name: 'Easy – note HR at the beep', sec: 60, watts: 'easy', kind: 'rec', after: k });
  }
  const cool = m(ex.cooldown) - 60;
  if (cool > 0) P.push({ name: 'Cool-down', sec: cool, watts: 'easy', kind: 'easy', recInput: true });
  return P;
}

export class PhaseTimer {
  constructor(phases, cb) {
    this.phases = phases;
    this.cb = cb; // { phase(state), tick(state), done() }
    this.idx = 0;
    this.pausedLeft = null;
    this.finished = false;
  }
  start() {
    this.idx = 0;
    this.end = Date.now() + this.phases[0].sec * 1000;
    this.cb.phase(this.state());
    this.h = setInterval(() => this.tick(), 200);
    this.tick();
  }
  tick() {
    if (this.pausedLeft != null || this.finished) return;
    const now = Date.now();
    let changed = false;
    while (this.end <= now) {
      this.idx++;
      changed = true;
      if (this.idx >= this.phases.length) return this.finish();
      this.end += this.phases[this.idx].sec * 1000;
    }
    if (changed) {
      beep(1000, 0.5, 1);
      this.cb.phase(this.state());
    }
    const left = Math.ceil((this.end - now) / 1000);
    const tag = `${this.idx}/${left}`;
    if (left <= 3 && left >= 1 && this.lastBeep !== tag) {
      this.lastBeep = tag;
      beep(660, 0.1, 1);
    }
    this.cb.tick(this.state());
  }
  state() {
    const left = this.finished ? 0 : this.pausedLeft ?? Math.max(0, (this.end - Date.now()) / 1000);
    const later = this.phases.slice(this.idx + 1).reduce((a, p) => a + p.sec, 0);
    return {
      idx: this.idx,
      phase: this.phases[this.idx] || { name: 'Finished', kind: 'done', watts: '', recInput: true },
      next: this.phases[this.idx + 1],
      left,
      totalLeft: this.finished ? 0 : left + later,
      paused: this.pausedLeft != null,
      finished: this.finished,
    };
  }
  togglePause() {
    if (this.finished) return;
    if (this.pausedLeft != null) {
      this.end = Date.now() + this.pausedLeft * 1000;
      this.pausedLeft = null;
    } else {
      this.pausedLeft = Math.max(0, (this.end - Date.now()) / 1000);
    }
    this.cb.tick(this.state());
  }
  skip() {
    if (this.finished) return;
    this.pausedLeft = null;
    this.end = Date.now();
    this.tick();
  }
  finish() {
    this.finished = true;
    clearInterval(this.h);
    beep(880, 0.25, 3);
    this.cb.done();
    this.cb.phase(this.state());
  }
  stop() {
    clearInterval(this.h);
  }
}
