// Double progression + number parsing/formatting. Pure functions (unit-tested in tests/).
import { sortKey } from './util.js';

export const r2 = (x) => Math.round(x * 100) / 100;

/** Accepts "69,5", "69.5", " 70 ". Returns a number or null. */
export function parseNum(v) {
  if (v == null) return null;
  const s = String(v).trim().replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export const fmtNum = (x) => (x == null || x === '' ? '' : String(r2(x)));

/** "92 kg", "+5 kg" (added load), "BW" / "BW+2.5 kg" (bodyweight). */
export function wLabel(ex, w) {
  if (ex.bodyweight) return w ? `BW+${fmtNum(w)} kg` : 'BW';
  if (w == null) return '? kg';
  if (ex.addedLoad) return `+${fmtNum(w)} kg`;
  return `${fmtNum(w)} kg`;
}

/** zones = upper bounds of Z1..Z4, e.g. [128,145,158,170]. Returns 1..5. */
export function zoneOf(hr, zones) {
  if (!hr) return null;
  let z = 1;
  for (const b of zones) if (hr > b) z++;
  return z;
}

export const doneSets = (e) => (e?.sets || []).filter((s) => s.done && s.r > 0);

export function hasData(ex, e) {
  if (!e || !ex) return false;
  return ex.kind === 'strength' ? doneSets(e).length > 0 : !!e.done;
}

/** Most recent finished entry for this exercise strictly before `beforeKey` (see sortKey). */
export function lastEntry(sessions, ex, exId, beforeKey) {
  let best = null;
  for (const s of sessions) {
    if (s.status !== 'done') continue;
    const k = sortKey(s);
    if (beforeKey && k >= beforeKey) continue;
    const e = s.entries.find((x) => x.ex === exId && hasData(ex, x));
    if (!e) continue;
    if (!best || k > best.key) best = { key: k, session: s, entry: e };
  }
  return best;
}

/**
 * Double progression on one logged entry.
 *  - every set (and at least the target number of sets) at top of range -> + increment
 *  - any set below bottom of range -> about -10 %, in whole increments
 *  - otherwise hold the weight and chase reps
 * The working weight is the first completed set's weight.
 */
export function evaluate(ex, e) {
  const sets = doneSets(e);
  if (!sets.length) return null;
  const w = sets[0].w ?? 0;
  const inc = ex.inc || 0;
  const reps = sets.map((s) => s.r);
  if (sets.length >= ex.sets && reps.every((r) => r >= ex.repMax)) {
    return { decision: 'up', weight: r2(w + inc), from: w };
  }
  if (reps.some((r) => r < ex.repMin)) {
    const steps = inc > 0 ? Math.max(1, Math.round((w * 0.1) / inc)) : 0;
    return { decision: 'down', weight: Math.max(0, r2(w - steps * inc)), from: w };
  }
  return { decision: 'hold', weight: w, from: w };
}

/** Today's suggestion for a strength exercise. */
export function suggest(ex, sessions, exId, beforeKey) {
  const last = lastEntry(sessions, ex, exId, beforeKey);
  if (!last) return { decision: 'new', weight: ex.start ?? null, last: null };
  return { ...evaluate(ex, last.entry), last };
}
