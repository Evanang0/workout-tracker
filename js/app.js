import * as db from './db.js';
import { seedProgram, seedSettings, migrateProgram, addExtras } from './seed.js';
import { suggest, lastEntry, hasData, parseNum, fmtNum, wLabel, zoneOf, r2 } from './progression.js';
import { sessionLog, weekText, setsText, entryText } from './export.js';
import { esc, today, addDays, weekStartOf, daysBetween, dow, isoDate, fmtDate, fmtTime, sortKey, mmss } from './util.js';
import { rest, intervalSchedule, unlockAudio } from './timer.js';
import { pending, upload, validUrl } from './sync.js';

const APP_VERSION = '1.3.0';
const WEIGHT_STEP = 0.5; // kg per tap on − / + (progression still uses each exercise's increment)
const S = { program: null, settings: null, sessions: [], cur: null };
const $ = (sel, el = document) => el.querySelector(sel);
const view = $('#view');
const nav = $('#nav');
const restbar = $('#restbar');
const ACT = {}; // click handlers by data-act

const exById = (id) => S.program.exercises[id];
const wkById = (id) => S.program.workouts.find((w) => w.id === id);
const sesName = (s) => wkById(s.workoutId)?.name || s.workoutName || s.workoutId;
const doneDesc = () => S.sessions.filter((s) => s.status === 'done').sort((a, b) => sortKey(b).localeCompare(sortKey(a)));
const saveProgram = () => db.kvSet('program', S.program);
const saveSettings = () => db.kvSet('settings', S.settings);
const repRange = (ex) => (ex.repMin === ex.repMax ? `${ex.repMin}` : `${ex.repMin}–${ex.repMax}`);
const go = (h) => (location.hash === h ? route() : (location.hash = h));

// ---------- persistence of the session being logged ----------
let saveT = null;
function saveCur() {
  clearTimeout(saveT);
  const s = S.cur;
  saveT = setTimeout(() => {
    saveT = null;
    db.putSession(s);
  }, 250);
}
function flush() {
  if (saveT && S.cur) {
    clearTimeout(saveT);
    saveT = null;
    return db.putSession(S.cur);
  }
}

// ---------- boot ----------
async function boot() {
  let program = await db.kvGet('program');
  if (!program) {
    program = seedProgram();
    await db.kvSet('program', program);
  }
  if (migrateProgram(program)) await db.kvSet('program', program);
  S.program = program;
  S.settings = { ...seedSettings(), ...((await db.kvGet('settings')) || {}) };
  S.sessions = await db.allSessions();
  navigator.storage?.persist?.().catch(() => {});

  window.addEventListener('hashchange', route);
  document.addEventListener('click', onClick);
  document.addEventListener('input', onInput);
  document.addEventListener('change', onChange);
  document.addEventListener('focusin', (e) => {
    if (e.target.matches?.('input.num')) setTimeout(() => e.target.setSelectionRange?.(0, 999), 0);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush();
    else {
      if (routeName() === 'log') requestWake();
      syncNow();
    }
  });
  window.addEventListener('online', () => syncNow());
  window.addEventListener('pagehide', flush);
  rest.render = renderRest;
  registerSW();
  route();
  syncNow();
}

// ---------- routing ----------
const routeName = () => (location.hash || '#/').split('/')[1] || '';
function route() {
  const [, name = '', arg] = (location.hash || '#/').split('/');
  const isLog = name === 'log';
  nav.hidden = isLog;
  restbar.hidden = !isLog;
  if (!isLog) {
    flush();
    S.cur = null;
    releaseWake();
  }
  nav.querySelectorAll('a').forEach((a) => a.classList.toggle('on', a.dataset.r === (name || 'home')));
  const screens = { '': home, log: logView, session: sessionView, history, week: weekView, program: programView, ex: exerciseView, settings: settingsView };
  (screens[name] || home)(arg && decodeURIComponent(arg));
  window.scrollTo(0, 0);
}

// ---------- scheduling ----------
function conflicts(a, b) {
  return (S.program.noBackToBack || []).some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}
function nextUp() {
  const rot = S.program.rotation.filter(wkById);
  const done = doneDesc();
  const lastRot = done.find((s) => rot.includes(s.workoutId));
  if (!lastRot) return { id: rot[0], why: 'Start of rotation' };
  let id = rot[(rot.indexOf(lastRot.workoutId) + 1) % rot.length];
  const last = done[0];
  let why = `After ${sesName(lastRot)} on ${dow(lastRot.date)} ${fmtDate(lastRot.date)}`;
  if (daysBetween(last.date, today()) <= 1 && conflicts(last.workoutId, id)) {
    const alt = rot.find((w) => !conflicts(last.workoutId, w) && w !== last.workoutId);
    if (alt) {
      why = `${sesName(last)} was ${last.date === today() ? 'today' : 'yesterday'} – ${wkById(id).name} must wait a day`;
      id = alt;
    }
  }
  return { id, why };
}

// ---------- home ----------
function backupBanner() {
  if (!S.sessions.some((s) => s.status === 'done')) return '';
  const last = S.settings.lastBackup;
  const days = last ? Math.floor((Date.now() - last) / 864e5) : null;
  if (days !== null && days < 14) return '';
  return `<div class="banner">${days === null ? 'No backup yet.' : `Last backup ${days} days ago.`}
    Safari can wipe app data. <button class="primary" data-act="backup">Back up now</button></div>`;
}

function previewList(wid) {
  const w = wkById(wid);
  const extras = w.items.filter((it) => it.extra && exById(it.ex));
  return w.items
    .map((it) => {
      const ex = exById(it.ex);
      if (!ex) return '';
      if (it.extra) return it === extras[0] ? `<li><span class="muted">Optional: ${esc(extras.map((x) => exById(x.ex).name).join(', '))}</span></li>` : '';
      let right = '';
      if (ex.kind === 'strength') {
        const sg = suggest(ex, S.sessions, it.ex, null);
        const arrow = { up: ' ↑', down: ' ↓' }[sg.decision] || '';
        right = `${ex.sets}×${repRange(ex)} · ${sg.weight == null ? 'set weight' : wLabel(ex, sg.weight)}${arrow}`;
      } else if (ex.kind === 'bike') right = `${it.minutes ?? ex.minutes} min @ ${ex.watts} W`;
      else right = `${ex.count}×${ex.work} min @ ${ex.workWatts} W`;
      return `<li><span><b class="lbl-s">${esc(it.label)}</b> ${esc(ex.name)}</span><span class="muted">${esc(right)}</span></li>`;
    })
    .join('');
}

function home() {
  const active = S.sessions.filter((s) => s.status === 'active').sort((a, b) => b.startedAt - a.startedAt)[0];
  const nx = nextUp();
  const rotNames = S.program.rotation.map((id) => wkById(id)?.name).filter(Boolean).join(' → ');
  view.innerHTML = `
    <header class="top"><h1>Workouts</h1><span class="muted">${dow(today())} ${fmtDate(today())}</span></header>
    ${backupBanner()}
    ${active ? `<section class="card hi"><div class="card-h"><div class="sp"><div class="muted small">In progress</div><h2>${esc(sesName(active))} · ${fmtDate(active.date)}</h2></div>
      <button class="xbtn" data-act="discardactive" data-id="${active.id}" aria-label="Discard workout">✕</button></div>
      <button class="primary big" data-act="open" data-id="${active.id}">Resume workout</button></section>` : ''}
    ${nx.id ? `<section class="card">
      <div class="muted small">Next up</div><h2 class="next">${esc(wkById(nx.id).name)}</h2>
      <div class="muted small">${esc(nx.why)}</div>
      <ul class="preview">${previewList(nx.id)}</ul>
      <button class="primary big" data-act="start" data-w="${nx.id}">Start ${esc(wkById(nx.id).name)}</button>
    </section>` : ''}
    <section class="card"><div class="muted small">Or pick</div>
      <div class="grid2">${S.program.workouts.filter((w) => w.id !== nx.id).map((w) => `<button class="tile" data-act="start" data-w="${w.id}">${esc(w.name)}</button>`).join('')}</div>
    </section>
    <p class="small muted pad">Rotation ${esc(rotNames)}. Quad and Hinge never on consecutive days.
    Short week: 2 sessions = Quad + Hinge, 1 session = Combined.</p>`;
}

function newEntry(item, ex, key) {
  const base = { ex: item.ex, label: item.label, note: '', ...(item.extra ? { extra: true } : {}) };
  // Bike blocks record only the plan + done; the Apple Watch report covers HR/watts.
  if (ex.kind === 'bike') return { ...base, done: false, bike: { min: item.minutes ?? ex.minutes, watts: ex.watts } };
  if (ex.kind === 'intervals') return { ...base, done: false, reached: -1 };
  const sg = suggest(ex, S.sessions, item.ex, key);
  const lastSets = sg.last ? sg.last.entry.sets.filter((s) => s.done) : [];
  const sets = Array.from({ length: ex.sets }, (_, i) => ({
    w: sg.weight,
    // same weight as last time: prefill last time's reps (the number to beat)
    r: sg.decision === 'hold' && lastSets[i] ? lastSets[i].r : ex.repMin,
    done: false,
  }));
  return { ...base, sets };
}

ACT.start = async (el) => {
  const wid = el.dataset.w;
  const active = S.sessions.find((s) => s.status === 'active');
  if (active) {
    alert('Finish or discard the workout in progress first.');
    return go(`#/log/${active.id}`);
  }
  const last = doneDesc()[0];
  if (last && daysBetween(last.date, today()) <= 1 && conflicts(last.workoutId, wid)) {
    if (!confirm(`${sesName(last)} was ${last.date === today() ? 'today' : 'yesterday'}. ${sesName(last)} and ${wkById(wid).name} shouldn't be on consecutive days. Start anyway?`)) return;
  }
  const w = wkById(wid);
  const ses = { id: `s${Date.now().toString(36)}`, workoutId: wid, workoutName: w.name, date: today(), startedAt: Date.now(), finishedAt: null, status: 'active', entries: [] };
  const key = sortKey(ses);
  ses.entries = w.items.filter((it) => exById(it.ex)).map((it) => newEntry(it, exById(it.ex), key));
  S.sessions.push(ses);
  await db.putSession(ses);
  go(`#/log/${ses.id}`);
};
ACT.open = (el) => go(`#/log/${el.dataset.id}`);
ACT.discardactive = async (el) => {
  const s = S.sessions.find((x) => x.id === el.dataset.id);
  if (!s || !confirm(`Discard the ${sesName(s)} workout in progress? Anything logged in it is lost.`)) return;
  await db.deleteSession(s.id);
  S.sessions = S.sessions.filter((x) => x !== s);
  rest.stop();
  home();
};
ACT.go = (el) => go(el.dataset.h);

// ---------- logging ----------
/** Cards in order; optional extras that follow each other share one closed section. */
function entryCards(ses) {
  let html = '';
  for (let i = 0; i < ses.entries.length; i++) {
    if (!ses.entries[i].extra) {
      html += cardHTML(ses, i);
      continue;
    }
    const from = i;
    while (ses.entries[i + 1]?.extra) i++;
    const run = ses.entries.slice(from, i + 1);
    const names = run.map((e) => exById(e.ex)?.name).filter(Boolean).join(', ');
    html += `<details class="extras" ${run.some((e) => hasData(exById(e.ex), e)) ? 'open' : ''}>
      <summary><b>Optional extras</b><small>${esc(names)}</small></summary>
      ${run.map((_, k) => cardHTML(ses, from + k)).join('')}</details>`;
  }
  return html;
}

function logView(id) {
  const ses = S.sessions.find((s) => s.id === id);
  if (!ses) return go('#/');
  S.cur = ses;
  requestWake();
  const editing = ses.status === 'done';
  view.innerHTML = `
    <header class="bar">
      <button class="back" data-act="go" data-h="${editing ? `#/session/${ses.id}` : '#/'}" aria-label="Back">‹</button>
      <h1>${esc(sesName(ses))}</h1>
      <input type="date" data-f="date" value="${ses.date}" aria-label="Date">
    </header>
    ${entryCards(ses)}
    <button class="primary big" data-act="finish">${editing ? 'Save changes' : 'Finish workout'}</button>
    <button class="danger wide" data-act="discard">${editing ? 'Delete session' : 'Discard workout'}</button>`;
}

function noteHTML(e) {
  return `<textarea class="note" data-f="note" placeholder="Note, e.g. wrists gave out" ${e.note ? '' : 'hidden'}>${esc(e.note)}</textarea>`;
}

function cardHTML(ses, i) {
  const e = ses.entries[i];
  const ex = exById(e.ex);
  if (!ex) return '';
  const key = sortKey(ses);
  const head = `<div class="card-h"><span class="lbl">${esc(e.label)}</span><h2>${esc(ex.name)}</h2>${ex.optional ? '<span class="tag">optional</span>' : ''}</div>`;
  const zones = S.settings.zones;

  if (ex.kind === 'strength') {
    const sg = suggest(ex, S.sessions, e.ex, key);
    const w = sg.weight == null ? '' : wLabel(ex, sg.weight);
    const sugTxt = {
      up: `↑ ${w} – all sets hit ${ex.repMax} last time`,
      down: `↓ ${w} – a set fell below ${ex.repMin}`,
      hold: `= ${w} – beat last time's reps`,
      new: sg.weight == null ? 'First time – enter a start weight' : `Start at ${w}`,
    }[sg.decision];
    const lastTxt = sg.last ? `Last ${dow(sg.last.session.date)} ${fmtDate(sg.last.session.date)}: ${setsText(ex, sg.last.entry)}` : 'No history yet';
    return `<article class="card ex" data-i="${i}">${head}
      <div class="meta"><span>${ex.sets}×${repRange(ex)}${ex.perSide ? ' per leg' : ''}</span><span>rest ${ex.rest}s</span></div>
      <div class="sug ${sg.decision}">${esc(sugTxt)}</div>
      <div class="small muted">${esc(lastTxt)}</div>
      <div class="set-h"><span>${ex.bodyweight ? '+kg' : 'kg'}</span><span>reps</span><span></span></div>
      ${e.sets.map((s, k) => setRow(s, k)).join('')}
      <div class="tools"><button class="ghost" data-act="addset">+ Set</button><button class="ghost" data-act="delset">− Set</button><button class="ghost" data-act="note">Note</button></div>
      ${noteHTML(e)}</article>`;
  }

  const doneBtn = `<button class="check wide ${e.done ? 'on' : ''}" data-act="edone">${e.done ? '✓ Done' : 'Mark done'}</button>`;

  if (ex.kind === 'bike') {
    const z = ex.zone ?? 2;
    return `<article class="card ex" data-i="${i}">${head}
      <div class="targets">
        <div><b>${fmtNum(e.bike.min)}</b><span>min</span></div>
        <div><b>${fmtNum(ex.watts)}</b><span>watts</span></div>
        <div><b>${zoneRange(z)}</b><span>bpm · Z${z}</span></div>
      </div>
      <div class="tools">${doneBtn}<button class="ghost" data-act="note">Note</button></div>
      ${noteHTML(e)}</article>`;
  }

  // intervals: tappable timeline with clock minutes
  return `<article class="card ex" data-i="${i}">${head}${timelineHTML(ex, e)}
    <div class="tools">${doneBtn}<button class="ghost" data-act="note">Note</button></div>
    ${noteHTML(e)}</article>`;
}

/** "129–145" for a zone number, using the zone limits from Settings. */
function zoneRange(z) {
  const b = S.settings.zones;
  if (z <= 1) return `≤${b[0]}`;
  if (z >= 5) return `≥${b[3] + 1}`;
  return `${b[z - 2] + 1}–${b[z - 1]}`;
}

function timelineHTML(ex, e) {
  const ph = intervalSchedule(ex);
  const total = ph.length ? ph[ph.length - 1].to : 0;
  const reached = e.reached ?? -1;
  const doneMin = reached >= 0 ? ph[Math.min(reached, ph.length - 1)].to : 0;
  const wz = ex.workZone ?? 4;
  const easyHR = `≤${S.settings.zones[1]}`;
  const next = ph[reached + 1];
  return `<div class="meta"><span>${ex.count}×${fmtNum(ex.work)} min @ ${ex.workWatts} W · ${total} min</span><span>${doneMin}/${total}′</span></div>
    <div class="pbar"><div style="width:${total ? (doneMin / total) * 100 : 0}%"></div></div>
    <div class="small muted tl-hint">${next ? `Tap a row when you reach its end minute. Now: ${esc(next.name)} until minute ${next.to}` : 'All phases done'}</div>
    <div class="tl">${ph
      .map((p, k) => `<button class="tl-row ${p.kind} ${k <= reached ? 'hit' : ''} ${k === reached + 1 ? 'now' : ''}" data-act="phase" data-k="${k}">
        <span class="tl-to">→ ${p.to}′</span>
        <span class="tl-name">${esc(p.name)}<small>${p.from}–${p.to} min</small></span>
        <span class="tl-tgt">${esc(p.watts)}<small>${p.kind === 'work' ? `${zoneRange(wz)} bpm` : `${easyHR} bpm`}</small></span>
      </button>`)
      .join('')}</div>`;
}

function setRow(s, k) {
  return `<div class="set ${s.done ? 'done' : ''}" data-s="${k}">
    <div class="step"><button data-act="w-" aria-label="Less weight">−</button><input class="num" data-f="w" inputmode="decimal" value="${fmtNum(s.w)}" placeholder="kg"><button data-act="w+" aria-label="More weight">+</button></div>
    <div class="step"><button data-act="r-" aria-label="Fewer reps">−</button><input class="num" data-f="r" inputmode="numeric" value="${s.r ?? ''}" placeholder="reps"><button data-act="r+" aria-label="More reps">+</button></div>
    <button class="check" data-act="done" aria-label="Set done">${s.done ? '✓' : k + 1}</button></div>`;
}

function ctx(el) {
  const card = el.closest('.card');
  const i = +card.dataset.i;
  const e = S.cur.entries[i];
  const row = el.closest('.set');
  const k = row ? +row.dataset.s : null;
  return { card, i, e, ex: exById(e.ex), row, k, s: row ? e.sets[k] : null };
}
function replaceCard(i) {
  const old = view.querySelector(`.card[data-i="${i}"]`);
  if (old) old.outerHTML = cardHTML(S.cur, i);
}

/** Change a set's weight; later unfinished sets that had the same weight follow along. */
function setWeight(c, val) {
  const old = c.s.w;
  c.s.w = val;
  c.e.sets.forEach((s, j) => {
    if (j > c.k && !s.done && s.w === old) {
      s.w = val;
      const inp = c.card.querySelector(`.set[data-s="${j}"] [data-f=w]`);
      if (inp) inp.value = fmtNum(val);
    }
  });
}
function stepW(el, d) {
  const c = ctx(el);
  setWeight(c, Math.max(0, r2((c.s.w ?? c.ex.start ?? 0) + d * WEIGHT_STEP)));
  c.row.querySelector('[data-f=w]').value = fmtNum(c.s.w);
  saveCur();
}
function stepR(el, d) {
  const c = ctx(el);
  c.s.r = Math.max(0, (c.s.r ?? 0) + d);
  c.row.querySelector('[data-f=r]').value = c.s.r;
  saveCur();
}
ACT['w+'] = (el) => stepW(el, 1);
ACT['w-'] = (el) => stepW(el, -1);
ACT['r+'] = (el) => stepR(el, 1);
ACT['r-'] = (el) => stepR(el, -1);
ACT.done = (el) => {
  const c = ctx(el);
  c.s.done = !c.s.done;
  c.row.classList.toggle('done', c.s.done);
  el.textContent = c.s.done ? '✓' : c.k + 1;
  if (c.s.done) rest.start(c.ex.rest || 90);
  saveCur();
};
ACT.addset = (el) => {
  const c = ctx(el);
  const last = c.e.sets[c.e.sets.length - 1];
  c.e.sets.push({ w: last?.w ?? c.ex.start ?? null, r: last?.r ?? c.ex.repMin, done: false });
  replaceCard(c.i);
  saveCur();
};
ACT.delset = (el) => {
  const c = ctx(el);
  if (c.e.sets.length <= 1) return;
  c.e.sets.pop();
  replaceCard(c.i);
  saveCur();
};
ACT.note = (el) => {
  const ta = el.closest('.card').querySelector('.note');
  ta.hidden = false;
  ta.focus();
};
ACT.edone = (el) => {
  const c = ctx(el);
  c.e.done = !c.e.done;
  el.classList.toggle('on', c.e.done);
  el.textContent = c.e.done ? '✓ Done' : 'Mark done';
  saveCur();
};
ACT.finish = async () => {
  const s = S.cur;
  const any = s.entries.some((e) => hasData(exById(e.ex), e));
  if (!any && !confirm('Nothing is marked done. Save anyway?')) return;
  if (s.status !== 'done') {
    s.status = 'done';
    s.finishedAt = Date.now();
  }
  clearTimeout(saveT);
  saveT = null;
  await db.putSession(s);
  rest.stop();
  go(`#/session/${s.id}`);
  syncNow();
};
ACT.discard = async () => {
  const s = S.cur;
  if (!confirm(s.status === 'done' ? 'Delete this session? This cannot be undone.' : 'Discard this workout?')) return;
  clearTimeout(saveT);
  saveT = null;
  await db.deleteSession(s.id);
  S.sessions = S.sessions.filter((x) => x !== s);
  S.cur = null;
  if (s.status === 'done' && S.settings.sync.url) {
    S.settings.sync.deleted.push(s.id);
    await saveSettings();
  }
  rest.stop();
  go('#/');
  syncNow();
};

function onInput(ev) {
  const t = ev.target;
  const f = t.dataset.f;
  if (!f || !S.cur || routeName() !== 'log') return;
  if (f === 'date') {
    if (t.value) S.cur.date = t.value;
    return saveCur();
  }
  const c = ctx(t);
  const n = parseNum(t.value);
  switch (f) {
    case 'w':
      if (n != null || t.value.trim() === '') setWeight(c, n);
      break;
    case 'r':
      c.s.r = n == null ? null : Math.round(n);
      break;
    case 'note':
      c.e.note = t.value;
      break;
  }
  saveCur();
}

function onChange(ev) {
  const t = ev.target;
  // tidy "69,5" -> "69.5" when leaving a weight field
  if (t.matches('input.num') && t.dataset.f && t.dataset.f !== 'date') {
    const n = parseNum(t.value);
    if (n != null) t.value = fmtNum(n);
  }
  if (t.dataset.pf) return programFieldChange(t);
  if (t.id === 'importfile') return importBackup(t);
}

function onClick(ev) {
  unlockAudio();
  const el = ev.target.closest('[data-act]');
  if (!el) return;
  const fn = ACT[el.dataset.act];
  if (fn) {
    ev.preventDefault();
    fn(el, ev);
  }
}

// ---------- rest timer bar ----------
function renderRest(left) {
  const t = $('#rest-t');
  const p = $('#rest-p');
  if (left == null) {
    t.textContent = 'Rest';
    restbar.classList.remove('running', 'over');
    p.style.transform = 'scaleX(0)';
    return;
  }
  t.textContent = left > 0 ? mmss(left) : 'Go!';
  restbar.classList.toggle('running', left > 0);
  restbar.classList.toggle('over', left <= 0);
  p.style.transform = `scaleX(${Math.max(0, left / rest.total)})`;
}
ACT.rest = (el) => rest.start(+el.dataset.s);
ACT.reststop = () => rest.stop();

// ---------- interval timeline ----------
// Tapping a row marks everything up to it as reached; tapping the last reached row again un-marks it.
ACT.phase = (el) => {
  const c = ctx(el);
  const k = +el.dataset.k;
  const reached = c.e.reached ?? -1;
  c.e.reached = k === reached ? k - 1 : k;
  const total = intervalSchedule(c.ex).length;
  c.e.done = c.e.reached >= total - 1;
  replaceCard(c.i);
  saveCur();
};

// ---------- wake lock ----------
let wake = null;
async function requestWake() {
  try {
    if ('wakeLock' in navigator && !wake) {
      wake = await navigator.wakeLock.request('screen');
      wake.addEventListener('release', () => (wake = null));
    }
  } catch {}
}
function releaseWake() {
  wake?.release().catch(() => {});
  wake = null;
}

// ---------- session summary / history / week ----------
function sessionView(id) {
  const s = S.sessions.find((x) => x.id === id);
  if (!s) return go('#/history');
  const txt = sessionLog(s, S.program, S.sessions, S.settings.zones);
  view.innerHTML = `
    <header class="bar"><button class="back" data-act="go" data-h="#/history" aria-label="Back">‹</button><h1>${esc(sesName(s))}</h1></header>
    <pre class="log">${esc(txt)}</pre>
    <p class="small muted syncline" data-ses="${s.id}">${esc(syncLine(s.id))}</p>
    <button class="primary big" data-act="copylog" data-id="${s.id}">Copy log</button>
    <div class="grid2">
      <button data-act="open" data-id="${s.id}">Edit</button>
      <button data-act="go" data-h="#/week/${weekStartOf(s.date)}">Week summary</button>
    </div>`;
}
ACT.copylog = (el) => {
  const s = S.sessions.find((x) => x.id === el.dataset.id);
  copyText(sessionLog(s, S.program, S.sessions, S.settings.zones));
};

function history() {
  const list = doneDesc();
  view.innerHTML = `<header class="top"><h1>History</h1></header>
    ${list.length ? '' : '<p class="muted">No finished workouts yet.</p>'}
    ${list
      .map((s) => {
        const sets = s.entries.reduce((a, e) => a + (e.sets ? e.sets.filter((x) => x.done).length : 0), 0);
        return `<button class="row" data-act="go" data-h="#/session/${s.id}">
          <span><b>${esc(sesName(s))}</b><br><span class="small muted">${dow(s.date)} ${fmtDate(s.date)}</span></span>
          <span class="small muted">${sets} sets ›</span></button>`;
      })
      .join('')}`;
}

function weekView(start) {
  start = start && /^\d{4}-\d{2}-\d{2}$/.test(start) ? weekStartOf(start) : weekStartOf(today());
  const txt = weekText(S.program, S.sessions, start, S.settings.zones);
  view.innerHTML = `<header class="top"><h1>Week</h1></header>
    <div class="weeknav">
      <button data-act="go" data-h="#/week/${addDays(start, -7)}" aria-label="Previous week">‹</button>
      <span>${fmtDate(start).slice(0, 6)} – ${fmtDate(addDays(start, 6))}</span>
      <button data-act="go" data-h="#/week/${addDays(start, 7)}" aria-label="Next week">›</button>
    </div>
    <pre class="log">${esc(txt)}</pre>
    <button class="primary big" data-act="copyweek" data-w="${start}">Copy week</button>`;
}
ACT.copyweek = (el) => copyText(weekText(S.program, S.sessions, el.dataset.w, S.settings.zones));

async function copyText(t) {
  try {
    await navigator.clipboard.writeText(t);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = t;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, t.length);
    document.execCommand('copy');
    ta.remove();
  }
  toast('Copied – paste it into your chat');
}

// ---------- program editor ----------
function itemTarget(it, ex) {
  if (ex.kind === 'strength') return `${ex.sets}×${repRange(ex)} · start ${ex.start == null ? '–' : wLabel(ex, ex.start)} · +${ex.inc}`;
  if (ex.kind === 'bike') return `${it.minutes ?? ex.minutes} min @ ${ex.watts} W`;
  return `${ex.count}×${ex.work} min @ ${ex.workWatts} W`;
}

function programView() {
  const opts = Object.entries(S.program.exercises)
    .filter(([, ex]) => !ex.archived)
    .sort((a, b) => a[1].name.localeCompare(b[1].name))
    .map(([id, ex]) => `<option value="${id}">${esc(ex.name)}</option>`)
    .join('');
  view.innerHTML = `<header class="top"><h1>Program</h1></header>
    <p class="small muted">Tap an exercise to edit targets and increments.
    The same exercise in several workouts shares one history. "Optional" adds an extra you can skip.</p>
    ${S.program.workouts
      .map((w) => `<section class="card">
        <div class="card-h"><h2>${esc(w.name)}</h2>
          ${S.program.rotation.includes(w.id) ? '<span class="tag">rotation</span>' : ''}
          <span class="sp"></span><button class="ghost sm" data-act="renamew" data-w="${w.id}">Rename</button></div>
        ${w.items
          .map((it, k) => {
            const ex = exById(it.ex);
            if (!ex) return '';
            return `<div class="pitem" data-w="${w.id}" data-k="${k}">
              <input class="lbl-in" data-pf="label" value="${esc(it.label)}" aria-label="Label">
              <button class="link" data-act="go" data-h="#/ex/${it.ex}">${esc(ex.name)}<small>${it.extra ? 'optional · ' : ''}${esc(itemTarget(it, ex))}</small></button>
              <button class="ghost sm" data-act="pup" aria-label="Move up">↑</button>
              <button class="ghost sm" data-act="pdel" aria-label="Remove">✕</button>
              ${ex.kind === 'bike' ? `<label class="min-row small muted">Minutes in this workout <input class="min-in" data-pf="minutes" inputmode="decimal" value="${fmtNum(it.minutes ?? ex.minutes)}"></label>` : ''}</div>`;
          })
          .join('')}
        <div class="padd"><select data-w="${w.id}"><option value="">Add exercise…</option>${opts}
          <option value="__new">+ New strength exercise</option><option value="__newbike">+ New steady bike block</option></select>
          <button data-act="padd" data-w="${w.id}">Add</button><button data-act="padd" data-w="${w.id}" data-extra="1">Optional</button></div>
      </section>`)
      .join('')}
    <button class="wide" data-act="neww">+ New workout</button>`;
}

function pitemCtx(el) {
  const row = el.closest('.pitem');
  const w = wkById(row.dataset.w);
  const k = +row.dataset.k;
  return { w, k, it: w.items[k] };
}
function programFieldChange(t) {
  const { it } = pitemCtx(t);
  if (t.dataset.pf === 'label') it.label = t.value.trim() || it.label;
  if (t.dataset.pf === 'minutes') it.minutes = parseNum(t.value) ?? it.minutes;
  saveProgram();
}
ACT.pup = (el) => {
  const { w, k } = pitemCtx(el);
  if (k === 0) return;
  [w.items[k - 1], w.items[k]] = [w.items[k], w.items[k - 1]];
  saveProgram();
  programView();
};
ACT.pdel = (el) => {
  const { w, k, it } = pitemCtx(el);
  if (!confirm(`Remove ${exById(it.ex).name} from ${w.name}? (History is kept.)`)) return;
  w.items.splice(k, 1);
  saveProgram();
  programView();
};
ACT.padd = (el) => {
  const w = wkById(el.dataset.w);
  const v = el.parentElement.querySelector('select').value;
  if (!v) return;
  let id = v;
  if (v === '__new' || v === '__newbike') {
    id = `x${Date.now().toString(36)}`;
    S.program.exercises[id] =
      v === '__new'
        ? { name: 'New exercise', kind: 'strength', sets: 3, repMin: 8, repMax: 12, start: null, inc: 2.5, rest: 90, muscles: [] }
        : { name: 'Steady bike', kind: 'bike', minutes: 20, watts: 75 };
  }
  const item = { ex: id, label: '' };
  if (el.dataset.extra) addExtras(w, [{ ...item, extra: true }], S.program);
  else {
    item.label = String(w.items.length + 1);
    w.items.push(item);
  }
  saveProgram();
  if (id !== v) go(`#/ex/${id}`);
  else programView();
};
ACT.renamew = (el) => {
  const w = wkById(el.dataset.w);
  const n = prompt('Workout name', w.name);
  if (n && n.trim()) {
    w.name = n.trim();
    saveProgram();
    programView();
  }
};
ACT.neww = () => {
  const n = prompt('New workout name');
  if (!n || !n.trim()) return;
  S.program.workouts.push({ id: `w${Date.now().toString(36)}`, name: n.trim(), items: [] });
  saveProgram();
  programView();
};

const FIELDS = {
  strength: [
    ['name', 'Name', 'text'], ['muscles', 'Muscle groups (comma-separated, for weekly hard sets)', 'list'],
    ['sets', 'Sets', 'num'], ['repMin', 'Rep range – bottom', 'num'], ['repMax', 'Rep range – top', 'num'],
    ['start', 'Start weight, kg (used until there is history)', 'num'], ['inc', 'Increment, kg (next plate / next dumbbell pair)', 'num'],
    ['rest', 'Rest, seconds', 'num'], ['perSide', 'Reps are per leg / per side', 'bool'],
    ['bodyweight', 'Bodyweight exercise (weight = added kg)', 'bool'], ['addedLoad', 'Show weight as added load (+kg)', 'bool'],
    ['optional', 'Optional', 'bool'],
  ],
  bike: [['name', 'Name', 'text'], ['minutes', 'Default minutes', 'num'], ['watts', 'Target watts', 'num'], ['zone', 'Target HR zone (1–5)', 'num']],
  intervals: [
    ['name', 'Name', 'text'], ['warmup', 'Warm-up, min', 'num'], ['count', 'Intervals', 'num'], ['work', 'Interval length, min', 'num'],
    ['workWatts', 'Interval watts', 'num'], ['workZone', 'Interval target HR zone (1–5)', 'num'], ['easy', 'Easy between, min', 'num'],
    ['easyWatts', 'Easy watts (text, e.g. 30–40)', 'text'], ['cooldown', 'Cool-down, min', 'num'],
  ],
};

function exerciseView(id) {
  const ex = exById(id);
  if (!ex) return go('#/program');
  const usedIn = S.program.workouts.filter((w) => w.items.some((it) => it.ex === id)).map((w) => w.name);
  const hist = doneDesc()
    .map((s) => ({ s, e: s.entries.find((e) => e.ex === id && hasData(ex, e)) }))
    .filter((x) => x.e)
    .slice(0, 12);
  view.innerHTML = `<header class="bar"><button class="back" data-act="go" data-h="#/program" aria-label="Back">‹</button><h1>${esc(ex.name)}</h1></header>
    <div class="small muted">Used in: ${esc(usedIn.join(', ') || 'no workout')}</div>
    <form class="form card" id="exform" onsubmit="return false">
      ${FIELDS[ex.kind]
        .map(([k, label, type]) => {
          const v = ex[k];
          if (type === 'bool') return `<label class="chk"><input type="checkbox" name="${k}" ${v ? 'checked' : ''}> ${esc(label)}</label>`;
          const val = type === 'list' ? (v || []).join(', ') : v ?? '';
          return `<label>${esc(label)}</label><input name="${k}" ${type === 'num' ? 'inputmode="decimal"' : ''} value="${esc(val)}">`;
        })
        .join('')}
      <button class="primary big" data-act="saveex" data-id="${id}">Save</button>
      ${usedIn.length ? '' : `<button class="danger wide" data-act="delex" data-id="${id}">Delete exercise</button>`}
    </form>
    <h2 class="pad">Recent</h2>
    ${hist.length ? `<pre class="log">${esc(hist.map(({ s, e }) => `${fmtDate(s.date)}  ${entryText(ex, e, S.settings.zones)}`).join('\n'))}</pre>` : '<p class="muted">No history yet.</p>'}`;
}
ACT.saveex = (el) => {
  const ex = exById(el.dataset.id);
  const form = $('#exform');
  for (const [k, , type] of FIELDS[ex.kind]) {
    const inp = form.elements[k];
    if (type === 'bool') ex[k] = inp.checked;
    else if (type === 'list') ex[k] = inp.value.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    else if (type === 'num') ex[k] = parseNum(inp.value);
    else ex[k] = inp.value.trim() || ex[k];
  }
  saveProgram();
  toast('Saved');
  go('#/program');
};
ACT.delex = (el) => {
  if (!confirm('Delete this exercise? Logged history stays in old sessions but will not show.')) return;
  delete S.program.exercises[el.dataset.id];
  saveProgram();
  go('#/program');
};

// ---------- settings / backup ----------
async function settingsView() {
  const last = S.settings.lastBackup;
  const z = S.settings.zones;
  view.innerHTML = `<header class="top"><h1>Settings</h1></header>
    <section class="card">
      <h2>Backup</h2>
      <p class="small muted">This phone holds the only complete copy of your data. Safari may delete it if the app goes unused for weeks,
      so save a backup to Files / iCloud Drive regularly.</p>
      <p>Last backup: <b>${last ? fmtDate(isoDate(new Date(last))) : 'never'}</b></p>
      <button class="primary big" data-act="backup">Export backup (JSON)</button>
      <button class="wide" data-act="importpick">Restore from backup…</button>
      <input type="file" id="importfile" accept="application/json,.json" hidden>
      <p class="small muted" id="persist"></p>
    </section>
    <section class="card form">
      <h2>Google Sheet upload</h2>
      <p class="small muted">Sends each finished workout to your own Google Sheet, where Claude can read it.
      The address is private: don't share it.</p>
      <label for="syncurl">Upload address</label>
      <input id="syncurl" type="url" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(S.settings.sync.url)}" placeholder="https://script.google.com/macros/s/…/exec">
      <p class="small syncline">${esc(syncLine())}</p>
      <button class="wide" data-act="savesync">${S.settings.sync.url ? 'Save and send now' : 'Connect'}</button>
    </section>
    <section class="card form">
      <h2>Heart-rate zones (bpm, upper limits)</h2>
      <div class="fields4">${['Z1', 'Z2', 'Z3', 'Z4'].map((n, i) => `<label>${n} ≤<input class="num" name="z${i}" inputmode="numeric" value="${z[i]}"></label>`).join('')}</div>
      <p class="small muted">Z5 is everything above Z4.</p>
      <button class="wide" data-act="savezones">Save zones</button>
    </section>
    <section class="card">
      <h2>Reset</h2>
      <p class="small muted">Restores the original Quad / Engine / Hinge program. Your logged sessions are kept.</p>
      <button class="danger wide" data-act="resetprog">Reset program to defaults</button>
    </section>
    <p class="small muted pad">Version ${APP_VERSION}</p>`;
  try {
    const p = await navigator.storage?.persisted?.();
    $('#persist').textContent = p ? 'Storage is marked persistent.' : 'Storage is not marked persistent – backups matter.';
  } catch {}
}

ACT.backup = async () => {
  await flush();
  const data = { app: 'workout-tracker', format: 1, exportedAt: new Date().toISOString(), program: S.program, settings: S.settings, sessions: S.sessions };
  const name = `workout-backup-${fmtDate(today())}.json`;
  const file = new File([JSON.stringify(data, null, 1)], name, { type: 'application/json' });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }
  } catch (err) {
    if (err?.name === 'AbortError') return toast('Backup cancelled');
    return toast(`Backup failed: ${err?.message || err}`);
  }
  S.settings.lastBackup = Date.now();
  await saveSettings();
  toast('Backup saved');
  route();
};
ACT.importpick = () => $('#importfile').click();
async function importBackup(input) {
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  let data;
  try {
    data = JSON.parse(await f.text());
  } catch {
    return alert('That file is not valid JSON.');
  }
  if (!data?.program?.exercises || !Array.isArray(data.sessions)) return alert('That file is not a workout backup.');
  const when = data.exportedAt ? fmtTime(data.exportedAt) : 'unknown date';
  if (!confirm(`Replace ALL data on this phone with the backup from ${when} (${data.sessions.length} sessions)?`)) return;
  const settings = { ...seedSettings(), ...(data.settings || {}), lastBackup: Date.now() };
  migrateProgram(data.program);
  if (!settings.sync?.url) settings.sync = S.settings.sync; // older backups have no upload address
  await db.replaceAll({ program: data.program, settings }, data.sessions);
  S.program = data.program;
  S.settings = settings;
  S.sessions = data.sessions;
  toast('Backup restored');
  go('#/');
  syncNow();
}
ACT.savezones = () => {
  const vals = [0, 1, 2, 3].map((i) => parseNum(view.querySelector(`[name=z${i}]`).value));
  if (vals.some((v) => v == null) || vals.some((v, i) => i && v <= vals[i - 1])) return alert('Zones must be increasing numbers.');
  S.settings.zones = vals;
  saveSettings();
  toast('Zones saved');
};
ACT.resetprog = async () => {
  if (!confirm('Reset the program to the defaults? Your edits to exercises and workouts are lost; logged sessions are kept.')) return;
  S.program = seedProgram();
  await saveProgram();
  toast('Program reset');
};

// ---------- upload to the user's Google Sheet ----------
let syncing = false;
let syncAgain = false;
const waiting = () => pending(S.settings.sync, S.program, S.sessions, S.settings.zones);

/** Status text, for one session (summary screen) or overall (Settings). */
function syncLine(id) {
  const sy = S.settings.sync;
  if (!sy.url) return id ? '' : 'Off. Workouts stay on this phone only.';
  if (syncing) return 'Sending to your Google Sheet…';
  const list = waiting();
  const open = id ? list.some((x) => x.p.id === id) : list.length || sy.deleted.length;
  if (!open) return `✓ In your Google Sheet${!id && sy.lastOk ? ` (last sent ${fmtTime(sy.lastOk)})` : ''}`;
  return `Waiting to send${id ? '' : ` (${list.length + sy.deleted.length})`}. ${sy.error}`.trim();
}
function showSync() {
  document.querySelectorAll('.syncline').forEach((el) => (el.textContent = syncLine(el.dataset.ses)));
}
/** Runs after finishing, on app start, on coming back to the app and when the phone is online again. */
async function syncNow() {
  const sy = S.settings.sync;
  if (!sy.url) return;
  if (syncing) {
    syncAgain = true;
    return;
  }
  if (!waiting().length && !sy.deleted.length) return showSync();
  syncing = true;
  showSync();
  try {
    await upload(sy, {
      prog: S.program, sessions: S.sessions, zones: S.settings.zones,
      save: () => {
        sy.lastOk = Date.now();
        return S.settings.sync === sy ? saveSettings() : undefined; // a restore may have replaced it meanwhile
      },
    });
    sy.error = '';
  } catch (err) {
    sy.error = !navigator.onLine ? 'Offline: it goes out when you are back online.'
      : err?.name === 'AbortError' ? 'Google took too long. It tries again next time.'
        : err instanceof TypeError || err instanceof SyntaxError
          ? 'Could not reach the Google script. Check the address and that access is set to "Anyone".'
          : `Google script error: ${err.message}`;
  }
  syncing = false;
  showSync();
  if (syncAgain) {
    syncAgain = false;
    syncNow();
  }
}
ACT.savesync = async () => {
  const url = $('#syncurl').value.trim();
  if (url && !validUrl(url)) return alert('That does not look right. The address starts with https://script.google.com/macros/s/ and ends with /exec');
  const old = S.settings.sync;
  // a new address is a new sheet: send everything again
  if (url !== old.url) S.settings.sync = { ...seedSettings().sync, url };
  await saveSettings();
  settingsView();
  if (url) syncNow();
  else toast('Upload is off');
};

// ---------- toast + service worker ----------
let toastT;
function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => (t.hidden = true), ms);
}

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('./sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    const t = $('#toast');
    t.innerHTML = 'App updated. <button data-act="reload">Reload</button>';
    t.hidden = false;
  });
}
ACT.reload = async () => {
  await flush();
  location.reload();
};

boot();
