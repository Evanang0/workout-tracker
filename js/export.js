// Plain-text summaries for pasting into a chat with the AI coach.
import { doneSets, evaluate, lastEntry, fmtNum, wLabel, zoneOf } from './progression.js';
import { addDays, dow, fmtDate, sortKey } from './util.js';

export function setsText(ex, e) {
  const sets = doneSets(e);
  if (!sets.length) return null;
  const per = ex.perSide ? ' per leg' : '';
  const same = sets.every((s) => s.w === sets[0].w);
  return same
    ? `${wLabel(ex, sets[0].w)} ${sets.map((s) => s.r).join('/')}${per}`
    : sets.map((s) => `${wLabel(ex, s.w)}×${s.r}`).join(', ') + per;
}

export function entryText(ex, e, zones) {
  if (!e || !ex) return null;
  if (ex.kind === 'strength') return setsText(ex, e);
  if (!e.done) return null;
  if (ex.kind === 'bike') {
    const b = e.bike || {};
    let t = `${fmtNum(b.min)} min ${fmtNum(b.watts)} W`;
    if (b.hr) t += ` HR ${fmtNum(b.hr)} (Z${zoneOf(b.hr, zones)})`;
    return t;
  }
  if (ex.kind === 'intervals') {
    if (!e.intervals) return `${ex.count}×${fmtNum(ex.work)} min @ ${ex.workWatts} W`;
    // sessions logged by v1.0 also recorded per-interval HR
    const iv = e.intervals;
    const ws = iv.map((x) => fmtNum(x.w));
    const w = ws.every((x) => x === ws[0]) ? ws[0] : ws.join('/');
    let t = `${iv.length}×${fmtNum(ex.work)} min @ ${w} W, end HR ${iv.map((x) => (x.hr ? fmtNum(x.hr) : '–')).join('/')}`;
    if (e.hrRec) t += `, 1 min after ${fmtNum(e.hrRec)}`;
    return t;
  }
  return null;
}

const workoutName = (prog, s) => prog.workouts.find((w) => w.id === s.workoutId)?.name || s.workoutName || s.workoutId;

export function sessionLog(ses, prog, sessions, zones) {
  const key = sortKey(ses);
  const mins = ses.finishedAt ? Math.round((ses.finishedAt - ses.startedAt) / 60000) : null;
  const L = [`${fmtDate(ses.date)} ${dow(ses.date)} – ${workoutName(prog, ses)}${mins && mins < 300 ? ` (${mins} min)` : ''}`];
  const next = [];
  for (const e of ses.entries) {
    const ex = prog.exercises[e.ex];
    if (!ex) continue;
    const cur = entryText(ex, e, zones);
    if (e.extra && !cur && !e.note?.trim()) continue; // optional and not done: not worth a line
    const name = e.extra ? `Optional: ${ex.name}` : ex.name;
    let line = cur ? `${name} ${cur}` : `${name}: skipped`;
    // bike blocks: the plan is the log (HR/watts come from the Apple Watch report), so no "last:" comparison
    if (cur && ex.kind === 'strength') {
      const prev = lastEntry(sessions, ex, e.ex, key);
      const p = prev && entryText(ex, prev.entry, zones);
      line += p ? ` (last: ${p})` : ' (first time)';
    }
    if (e.note?.trim()) line += ` – note: ${e.note.trim()}`;
    L.push(line);
    if (ex.kind === 'strength' && cur && !ex.archived) {
      const ev = evaluate(ex, e);
      if (ev.decision === 'up') next.push(`${ex.name} ↑ ${wLabel(ex, ev.weight)}`);
      if (ev.decision === 'down') next.push(`${ex.name} ↓ ${wLabel(ex, ev.weight)}`);
    }
  }
  if (next.length) L.push(`Next time: ${next.join('; ')}`);
  return L.join('\n');
}


export function weekText(prog, sessions, start, zones) {
  const end = addDays(start, 6);
  const done = sessions.filter((s) => s.status === 'done').sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const wk = done.filter((s) => s.date >= start && s.date <= end);
  const L = [];
  L.push(
    `Week ${fmtDate(start)} to ${fmtDate(end)}: ${wk.length} session${wk.length === 1 ? '' : 's'}` +
      (wk.length ? ` (${wk.map((s) => `${dow(s.date)} ${workoutName(prog, s)}`).join(', ')})` : '')
  );

  const cnt = {};
  const top = [];
  const below = [];
  const notes = [];
  const bike = [];
  for (const s of wk) {
    for (const e of s.entries) {
      const ex = prog.exercises[e.ex];
      if (!ex) continue;
      if (e.note?.trim()) notes.push(`${dow(s.date)} ${ex.name}: ${e.note.trim()}`);
      if (ex.kind !== 'strength') {
        if (e.done) bike.push(`${dow(s.date)} ${ex.name} ${entryText(ex, e, zones)}`);
        continue;
      }
      const ds = doneSets(e);
      if (!ds.length) continue;
      for (const m of ex.muscles || []) cnt[m] = (cnt[m] || 0) + ds.length;
      const ev = evaluate(ex, e);
      if (ev.decision === 'up') top.push(`${ex.name} ${setsText(ex, e)}`);
      if (ev.decision === 'down') below.push(`${ex.name} ${setsText(ex, e)}`);
    }
  }
  const hs = Object.entries(cnt).sort((a, b) => b[1] - a[1]).map(([m, n]) => `${m} ${n}`);
  L.push(`Hard sets: ${hs.join(', ') || 'none'}`);
  L.push(`Top of range: ${top.join('; ') || 'none'}`);
  if (below.length) L.push(`Below range: ${below.join('; ')}`);
  L.push(`Bike: ${bike.join('; ') || 'none'} (HR data: see Apple Watch reports)`);
  if (notes.length) L.push(`Notes: ${notes.join('; ')}`);
  return L.join('\n');
}
