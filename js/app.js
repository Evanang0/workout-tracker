import * as db from './db.js';
import { seedProgram, seedSettings } from './seed.js';
import { suggest, lastEntry, hasData, parseNum, fmtNum, wLabel, zoneOf, r2 } from './progression.js';
import { sessionLog, weekText, setsText, entryText } from './export.js';
import { esc, today, addDays, weekStartOf, daysBetween, dow, md, sortKey, mmss } from './util.js';
import { rest, PhaseTimer, buildPhases, unlockAudio } from './timer.js';

const APP_VERSION = '1.0.0';
const S = { program: null, settings: null, sessions: [], cur: null };
const $ = (sel, el = document) => el.querySelector(sel);
const view = $('#view');
const nav = $('#nav');
const restbar = $('#restbar');
const itEl = $('#itimer');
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
    else if (routeName() === 'log') requestWake();
  });
  window.addEventListener('pagehide', flush);
  rest.render = renderRest;
  registerSW();
  route();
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
  let why = `After ${sesName(lastRot)} on ${dow(lastRot.date)} ${md(lastRot.date)}`;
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
  return w.items
    .map((it) => {
      const ex = exById(it.ex);
      if (!ex) return '';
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
    <header class="top"><h1>Workouts</h1><span class="muted">${dow(today())} ${today()}</span></header>
    ${backupBanner()}
    ${active ? `<section class="card hi"><div class="muted small">In progress</div><h2>${esc(sesName(active))} · ${active.date}</h2>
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
  const base = { ex: item.ex, label: item.label, note: '' };
  if (ex.kind === 'bike') return { ...base, done: false, bike: { min: item.minutes ?? ex.minutes, watts: ex.watts, hr: null } };
  if (ex.kind === 'intervals')
    return { ...base, done: false, intervals: Array.from({ length: ex.count }, () => ({ w: ex.workWatts, hr: null })), hrRec: null };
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
ACT.go = (el) => go(el.dataset.h);

// ---------- logging ----------
function groupIdx(entries) {
  const groups = [];
  entries.forEach((e, i) => {
    const g = (e.label.match(/^\d+/) || [e.label])[0];
    const prev = groups[groups.length - 1];
    if (prev && prev.g === g && /[a-z]$/i.test(e.label)) prev.items.push(i);
    else groups.push({ g, items: [i] });
  });
  return groups;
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
    ${groupIdx(ses.entries)
      .map(({ items }) => `<section class="group ${items.length > 1 ? 'superset' : ''}">
        ${items.length > 1 ? '<div class="ss-tag">Superset – alternate</div>' : ''}
        ${items.map((i) => cardHTML(ses, i)).join('')}</section>`)
      .join('')}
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
    const lastTxt = sg.last ? `Last ${dow(sg.last.session.date)} ${md(sg.last.session.date)}: ${setsText(ex, sg.last.entry)}` : 'No history yet';
    return `<article class="card ex" data-i="${i}">${head}
      <div class="meta"><span>${ex.sets}×${repRange(ex)}${ex.perSide ? ' per leg' : ''}</span><span>rest ${ex.rest}s</span></div>
      <div class="sug ${sg.decision}">${esc(sugTxt)}</div>
      <div class="small muted">${esc(lastTxt)}</div>
      <div class="set-h"><span>${ex.bodyweight ? '+kg' : 'kg'}</span><span>reps</span><span></span></div>
      ${e.sets.map((s, k) => setRow(s, k)).join('')}
      <div class="tools"><button class="ghost" data-act="addset">+ Set</button><button class="ghost" data-act="delset">− Set</button><button class="ghost" data-act="note">Note</button></div>
      ${noteHTML(e)}</article>`;
  }

  const last = lastEntry(S.sessions, ex, e.ex, key);
  const lastTxt = last ? `Last ${dow(last.session.date)} ${md(last.session.date)}: ${entryText(ex, last.entry, zones)}` : 'No history yet';
  const doneBtn = `<button class="check wide ${e.done ? 'on' : ''}" data-act="edone">${e.done ? '✓ Done' : 'Mark done'}</button>`;

  if (ex.kind === 'bike') {
    const b = e.bike;
    return `<article class="card ex" data-i="${i}">${head}
      <div class="meta"><span>${fmtNum(b.min)} min @ ${fmtNum(ex.watts)} W</span><span>Z2 ${zones[0] + 1}–${zones[1]} bpm</span></div>
      <div class="small muted">${esc(lastTxt)}</div>
      <div class="fields">
        <label>Minutes<input class="num" data-f="min" inputmode="decimal" value="${fmtNum(b.min)}"></label>
        <label>Avg W<input class="num" data-f="watts" inputmode="decimal" value="${fmtNum(b.watts)}"></label>
        <label>Avg HR <span class="zone">${zoneTag(b.hr)}</span><input class="num" data-f="hr" inputmode="numeric" value="${fmtNum(b.hr)}"></label>
      </div>
      <div class="tools">${doneBtn}<button class="ghost" data-act="note">Note</button></div>
      ${noteHTML(e)}</article>`;
  }

  // intervals
  return `<article class="card ex" data-i="${i}">${head}
    <div class="small">${ex.warmup}′ warm-up → ${ex.count}×${ex.work}′ @ <b>${ex.workWatts} W</b>, ${ex.easy}′ easy (${esc(ex.easyWatts)} W) → ${ex.cooldown}′ cool-down</div>
    <div class="small muted">${esc(lastTxt)}</div>
    <button class="primary wide" data-act="itimer">▶ Interval timer</button>
    ${e.intervals.map((x, k) => `<div class="irow"><span class="lbl-s">#${k + 1}</span>
      <label>Watts<input class="num" data-f="iw" data-k="${k}" inputmode="decimal" value="${fmtNum(x.w)}"></label>
      <label>End HR<input class="num" data-f="ihr" data-k="${k}" inputmode="numeric" value="${fmtNum(x.hr)}"></label></div>`).join('')}
    <div class="irow"><span></span><label class="span2">HR 1 min after last interval<input class="num" data-f="hrRec" inputmode="numeric" value="${fmtNum(e.hrRec)}"></label></div>
    <div class="tools">${doneBtn}<button class="ghost" data-act="note">Note</button></div>
    ${noteHTML(e)}</article>`;
}

const zoneTag = (hr) => (hr ? `Z${zoneOf(hr, S.settings.zones)}` : '');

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
  const step = c.ex.inc || 1;
  setWeight(c, Math.max(0, r2((c.s.w ?? c.ex.start ?? 0) + d * step)));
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
};
ACT.discard = async () => {
  const s = S.cur;
  if (!confirm(s.status === 'done' ? 'Delete this session? This cannot be undone.' : 'Discard this workout?')) return;
  clearTimeout(saveT);
  saveT = null;
  await db.deleteSession(s.id);
  S.sessions = S.sessions.filter((x) => x !== s);
  S.cur = null;
  rest.stop();
  go('#/');
};

function onInput(ev) {
  const t = ev.target;
  const f = t.dataset.f;
  if (!f || !S.cur || routeName() !== 'log') return;
  if (t.closest('#itimer')) return itInput(t);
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
    case 'min':
    case 'watts':
    case 'hr':
      c.e.bike[f] = n;
      if (f === 'hr') c.card.querySelector('.zone').textContent = zoneTag(n);
      break;
    case 'iw':
    case 'ihr':
      c.e.intervals[+t.dataset.k][f === 'iw' ? 'w' : 'hr'] = n;
      break;
    case 'hrRec':
      c.e.hrRec = n;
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

// ---------- interval timer overlay ----------
let IT = null;
ACT.itimer = (el) => {
  const c = ctx(el);
  rest.stop();
  IT = new PhaseTimer(buildPhases(c.ex), {
    phase: renderITPhase,
    tick: renderITTick,
    done: () => {
      c.e.done = true;
      saveCur();
    },
  });
  IT.i = c.i;
  itEl.hidden = false;
  IT.start();
};
function renderITPhase(st) {
  const e = S.cur.entries[IT.i];
  const p = st.phase;
  let input = '';
  if (p.after) {
    const x = e.intervals[p.after - 1];
    input = `<label>Interval ${p.after} end HR<input class="num" data-f="ihr" data-k="${p.after - 1}" inputmode="numeric" value="${fmtNum(x.hr)}"></label>`;
  } else if (p.recInput) {
    input = `<label>HR 1 min after last interval<input class="num" data-f="hrRec" inputmode="numeric" value="${fmtNum(e.hrRec)}"></label>`;
  }
  itEl.className = `overlay ${p.kind}`;
  itEl.innerHTML = `
    <div class="ph-name">${esc(p.name)}</div>
    <div class="ph-watts">${esc(p.watts)}</div>
    <div class="ph-time" id="it-t">${mmss(st.left)}</div>
    <div class="ph-next" id="it-n"></div>
    <div class="ph-input">${input}</div>
    <div class="ph-btns">
      ${st.finished ? '' : '<button data-act="itpause" id="it-pause">Pause</button><button data-act="itskip">Skip ›</button>'}
      <button data-act="itclose" class="${st.finished ? 'primary' : ''}">${st.finished ? 'Done' : 'Close'}</button>
    </div>`;
  renderITTick(st);
}
function renderITTick(st) {
  $('#it-t').textContent = st.finished ? '✓' : mmss(st.left);
  $('#it-n').textContent = st.finished ? 'Workout block finished' : `${st.next ? `Next: ${st.next.name} ${mmss(st.next.sec)}` : 'Last phase'} · ${mmss(st.totalLeft)} left`;
  const pb = $('#it-pause');
  if (pb) pb.textContent = st.paused ? 'Resume' : 'Pause';
}
function itInput(t) {
  const e = S.cur.entries[IT.i];
  const n = parseNum(t.value);
  if (t.dataset.f === 'ihr') e.intervals[+t.dataset.k].hr = n;
  if (t.dataset.f === 'hrRec') e.hrRec = n;
  saveCur();
}
ACT.itpause = () => IT.togglePause();
ACT.itskip = () => IT.skip();
ACT.itclose = () => {
  if (!IT.finished && !confirm('Stop the interval timer?')) return;
  IT.stop();
  itEl.hidden = true;
  replaceCard(IT.i);
  IT = null;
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
          <span><b>${esc(sesName(s))}</b><br><span class="small muted">${dow(s.date)} ${s.date}</span></span>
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
      <span>${md(start)} – ${md(addDays(start, 6))}</span>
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
    .sort((a, b) => a[1].name.localeCompare(b[1].name))
    .map(([id, ex]) => `<option value="${id}">${esc(ex.name)}</option>`)
    .join('');
  view.innerHTML = `<header class="top"><h1>Program</h1></header>
    <p class="small muted">Tap an exercise to edit targets and increments. Labels like 2a/2b make a superset.
    The same exercise in several workouts shares one history.</p>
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
              <button class="link" data-act="go" data-h="#/ex/${it.ex}">${esc(ex.name)}<small>${esc(itemTarget(it, ex))}</small></button>
              <button class="ghost sm" data-act="pup" aria-label="Move up">↑</button>
              <button class="ghost sm" data-act="pdel" aria-label="Remove">✕</button>
              ${ex.kind === 'bike' ? `<label class="min-row small muted">Minutes in this workout <input class="min-in" data-pf="minutes" inputmode="decimal" value="${fmtNum(it.minutes ?? ex.minutes)}"></label>` : ''}</div>`;
          })
          .join('')}
        <div class="padd"><select data-w="${w.id}"><option value="">Add exercise…</option>${opts}
          <option value="__new">+ New strength exercise</option><option value="__newbike">+ New steady bike block</option></select>
          <button data-act="padd" data-w="${w.id}">Add</button></div>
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
  const label = String(w.items.length + 1);
  let id = v;
  if (v === '__new' || v === '__newbike') {
    id = `x${Date.now().toString(36)}`;
    S.program.exercises[id] =
      v === '__new'
        ? { name: 'New exercise', kind: 'strength', sets: 3, repMin: 8, repMax: 12, start: null, inc: 2.5, rest: 90, muscles: [] }
        : { name: 'Steady bike', kind: 'bike', minutes: 20, watts: 75 };
  }
  w.items.push({ ex: id, label });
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
  bike: [['name', 'Name', 'text'], ['minutes', 'Default minutes', 'num'], ['watts', 'Target watts', 'num']],
  intervals: [
    ['name', 'Name', 'text'], ['warmup', 'Warm-up, min', 'num'], ['count', 'Intervals', 'num'], ['work', 'Interval length, min', 'num'],
    ['workWatts', 'Interval watts', 'num'], ['easy', 'Easy between, min', 'num'], ['easyWatts', 'Easy watts (text, e.g. 30–40)', 'text'],
    ['cooldown', 'Cool-down, min (includes the 1-min HR check)', 'num'],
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
    ${hist.length ? `<pre class="log">${esc(hist.map(({ s, e }) => `${s.date}  ${entryText(ex, e, S.settings.zones)}`).join('\n'))}</pre>` : '<p class="muted">No history yet.</p>'}`;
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
      <p class="small muted">All data lives only on this phone. Safari may delete it if the app goes unused for weeks,
      so save a backup to Files / iCloud Drive regularly.</p>
      <p>Last backup: <b>${last ? new Date(last).toLocaleDateString() : 'never'}</b></p>
      <button class="primary big" data-act="backup">Export backup (JSON)</button>
      <button class="wide" data-act="importpick">Restore from backup…</button>
      <input type="file" id="importfile" accept="application/json,.json" hidden>
      <p class="small muted" id="persist"></p>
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
  const name = `workout-backup-${today()}.json`;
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
  const when = data.exportedAt ? new Date(data.exportedAt).toLocaleString() : 'unknown date';
  if (!confirm(`Replace ALL data on this phone with the backup from ${when} (${data.sessions.length} sessions)?`)) return;
  const settings = { ...seedSettings(), ...(data.settings || {}), lastBackup: Date.now() };
  await db.replaceAll({ program: data.program, settings }, data.sessions);
  S.program = data.program;
  S.settings = settings;
  S.sessions = data.sessions;
  toast('Backup restored');
  go('#/');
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
