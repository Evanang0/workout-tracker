// Sends finished sessions to the user's own Google Sheet (google/Code.gs). Optional: off until an
// upload address is saved in Settings. The address is private and must never be put in this repo.
import { sessionLog, entryText } from './export.js';
import { doneSets } from './progression.js';

const BATCH = 40;

export const validUrl = (u) => /^https:\/\/script\.google\.com\/(a\/macros\/[\w.-]+|macros)\/s\/[\w-]+\/exec$/.test(u);

/** Local time with offset, e.g. 2026-12-20T18:05:00+01:00 – lets Claude match Apple Watch workouts. */
export function localIso(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const off = -d.getTimezoneOffset();
  const p = (n) => String(Math.abs(n)).padStart(2, '0');
  const local = new Date(ms + off * 60000).toISOString().slice(0, 19);
  return `${local}${off < 0 ? '-' : '+'}${p(Math.trunc(off / 60))}:${p(off % 60)}`;
}

/** One session in the shape google/Code.gs expects. */
export function payloadOf(s, prog, sessions, zones) {
  const sets = [];
  for (const e of s.entries) {
    const ex = prog.exercises[e.ex];
    if (!ex) continue;
    const note = e.note?.trim() || '';
    const detail = entryText(ex, e, zones);
    if (!detail) {
      if (note) sets.push({ exercise: ex.name, set: null, kg: null, reps: null, detail: 'skipped', note });
    } else if (ex.kind === 'strength') {
      doneSets(e).forEach((x, i) => sets.push({ exercise: ex.name, set: i + 1, kg: x.w, reps: x.r, detail: i ? '' : detail, note: i ? '' : note }));
    } else {
      sets.push({ exercise: ex.name, set: null, kg: null, reps: null, detail, note });
    }
  }
  const mins = s.finishedAt ? Math.round((s.finishedAt - s.startedAt) / 60000) : null;
  return {
    id: s.id,
    date: s.date,
    workout: prog.workouts.find((w) => w.id === s.workoutId)?.name || s.workoutName || s.workoutId,
    started: localIso(s.startedAt),
    finished: localIso(s.finishedAt),
    minutes: mins != null && mins < 300 ? mins : null,
    log: sessionLog(s, prog, sessions, zones),
    sets,
  };
}

/** Short fingerprint: tells whether a session changed since it was last sent. */
export function fingerprint(p) {
  const t = JSON.stringify(p);
  let h = 5381;
  for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0;
  return `${h.toString(36)}.${t.length}`;
}

/** Finished sessions that are new or changed since the last successful upload. */
export function pending(sync, prog, sessions, zones) {
  return sessions
    .filter((s) => s.status === 'done')
    .map((s) => payloadOf(s, prog, sessions, zones))
    .map((p) => ({ p, fp: fingerprint(p) }))
    .filter(({ p, fp }) => sync.sent[p.id] !== fp);
}

/**
 * Uploads everything that is waiting. Only what Google confirmed is marked as sent, so anything
 * that fails stays waiting and goes out on the next try. Changes `sync`; `save` is called after
 * each confirmed batch.
 */
export async function upload(sync, { prog, sessions, zones, save, fetchFn = fetch }) {
  const todo = pending(sync, prog, sessions, zones);
  let first = true;
  while (todo.length || (first && sync.deleted.length)) {
    first = false;
    const batch = todo.splice(0, BATCH);
    const deleted = [...sync.deleted];
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 45000);
    let res;
    try {
      // A plain string body keeps this a "simple" request: Apps Script can't answer CORS preflights.
      res = await fetchFn(sync.url, {
        method: 'POST',
        body: JSON.stringify({ app: 'workout-tracker', v: 1, sessions: batch.map((x) => x.p), deleted }),
        signal: ctl.signal,
      });
      res = await res.json();
    } finally {
      clearTimeout(t);
    }
    if (!res.ok) throw new Error(res.error || 'Google script error');
    for (const { p, fp } of batch) sync.sent[p.id] = fp;
    for (const id of deleted) delete sync.sent[id];
    sync.deleted = sync.deleted.filter((id) => !deleted.includes(id));
    await save();
  }
}
