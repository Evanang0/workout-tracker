import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { seedProgram } from '../js/seed.js';
import { pending, upload, validUrl, localIso } from '../js/sync.js';

const prog = seedProgram();
const zones = [128, 145, 158, 170];
const ses = (id, date, reps = [12, 12, 12], note = '') => ({
  id, date, workoutId: 'quad', status: 'done', startedAt: Date.parse(`${date}T17:00:00Z`), finishedAt: Date.parse(`${date}T18:00:00Z`),
  entries: [
    { ex: 'legcurl', label: '6', note, sets: reps.map((r) => ({ w: 55.5, r, done: true })) },
    { ex: 'legext', label: '4', note: '', sets: [{ w: 50, r: 10, done: false }] },
    { ex: 'z2bike', label: '7', note: '', done: true, bike: { min: 25, watts: 75 } },
  ],
});
const newSync = () => ({ url: 'x', sent: {}, deleted: [], lastOk: null, error: '' });

/** Runs the real google/Code.gs against a minimal in-memory spreadsheet. */
function fakeGoogle() {
  const tabs = {};
  const tab = (name) => {
    const t = { rows: [], max: 5 };
    t.api = {
      getLastRow: () => { let n = t.rows.length; while (n && (t.rows[n - 1] || []).every((c) => c === '' || c === undefined)) n--; return n; },
      getMaxRows: () => t.max,
      insertRowsAfter: (_, n) => (t.max += n),
      setFrozenRows() {},
      getRange: (r, c, h, w) => {
        assert.ok(r + h - 1 <= t.max, 'range inside the sheet');
        return {
          getValues: () => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => t.rows[r - 1 + i]?.[c - 1 + j] ?? '')),
          setNumberFormats: (f) => assert.deepEqual([f.length, f[0].length], [h, w]),
          setValues: (v) => {
            assert.deepEqual([v.length, v[0].length], [h, w]);
            v.forEach((row, i) => {
              for (const x of row) assert.ok(typeof x !== 'string' || !/^[=+]/.test(x), `formula-like text: ${x}`);
              t.rows[r - 1 + i] = row.map((x) => (typeof x === 'string' && x[0] === "'" ? x.slice(1) : x));
            });
          },
          clearContent: () => { for (let i = 0; i < h; i++) t.rows[r - 1 + i] = []; },
        };
      },
    };
    return (tabs[name] = t).api;
  };
  const env = {
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 1 }, createTextOutput: (s) => ({ s, setMimeType() { return this; } }) },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: (n) => tabs[n]?.api || null, insertSheet: tab }) },
  };
  vm.createContext(env);
  vm.runInContext(fs.readFileSync(new URL('../google/Code.gs', import.meta.url), 'utf8'), env);
  const calls = [];
  return {
    calls,
    fetchFn: async (_, o) => { calls.push(JSON.parse(o.body)); return { json: async () => JSON.parse(env.doPost({ postData: { contents: o.body } }).s) }; },
    rows: (n) => Array.from(tabs[n]?.rows || [], (r) => [...r]).slice(1).filter((r) => r.length),
  };
}

test('address check', () => {
  assert.ok(validUrl('https://script.google.com/macros/s/AKfycb_x-1/exec'));
  for (const u of ['', 'https://script.google.com/macros/s/AK/dev', 'http://script.google.com/macros/s/AK/exec', 'https://evil.com/macros/s/AK/exec']) assert.ok(!validUrl(u), u);
});

test('localIso keeps the same instant', () => {
  const ms = Date.parse('2026-12-20T17:05:00Z');
  assert.match(localIso(ms), /^2026-12-\d\dT\d\d:\d\d:00[+-]\d\d:\d\d$/);
  assert.equal(Date.parse(localIso(ms)), ms);
});

test('uploads once, resends only changes, never duplicates, removes deleted', async () => {
  const g = fakeGoogle();
  const sync = newSync();
  const sessions = [ses('b', '2026-12-20', [12, 12, 12], '=bad formula'), ses('a', '2026-12-18')];
  const opts = { prog, sessions, zones, save: async () => {}, fetchFn: g.fetchFn };
  await upload(sync, opts);
  assert.deepEqual(g.rows('Sessions').map((r) => r[0]), ['a', 'b'], 'sorted by date');
  assert.match(g.rows('Sessions')[1][6], /^2026-12-20 Sun – Quad \(60 min\)\nLeg curl 55\.5 kg 12\/12\/12 \(last: /);
  assert.equal(g.rows('Sets').length, 8); // 3 sets + bike, twice; unticked sets are left out
  assert.deepEqual(g.rows('Sets').find((r) => r[0] === 'b').slice(3), ['Leg curl', 1, 55.5, 12, '55.5 kg 12/12/12', '=bad formula']);

  await upload(sync, opts);
  assert.equal(g.calls.length, 1, 'nothing new, nothing sent');

  sessions[0].entries[0].sets[2].r = 9;
  assert.equal(pending(sync, prog, sessions, zones).length, 1);
  await upload(sync, opts);
  assert.equal(g.rows('Sessions').length, 2);
  assert.equal(g.rows('Sets').length, 8);

  sessions.shift();
  sync.deleted.push('b');
  await upload(sync, opts);
  assert.deepEqual(g.rows('Sessions').map((r) => r[0]), ['a']);
  assert.equal(g.rows('Sets').length, 4);
  assert.deepEqual([sync.deleted, Object.keys(sync.sent)], [[], ['a']]);
});

test('a failed upload keeps the session waiting', async () => {
  const sync = newSync();
  const base = { prog, sessions: [ses('a', '2026-12-18')], zones, save: async () => {} };
  await assert.rejects(upload(sync, { ...base, fetchFn: async () => { throw new TypeError('offline'); } }));
  await assert.rejects(upload(sync, { ...base, fetchFn: async () => ({ json: async () => ({ ok: false, error: 'no' }) }) }));
  assert.equal(pending(sync, prog, base.sessions, zones).length, 1);
});

test('active sessions are not sent; large history goes in batches', async () => {
  const g = fakeGoogle();
  const sync = newSync();
  const sessions = Array.from({ length: 90 }, (_, i) => ses(`s${i}`, `2026-${String(1 + (i % 12)).padStart(2, '0')}-10`));
  sessions.push({ ...ses('live', '2026-12-20'), status: 'active' });
  await upload(sync, { prog, sessions, zones, save: async () => {}, fetchFn: g.fetchFn });
  assert.equal(g.calls.length, 3);
  assert.equal(g.rows('Sessions').length, 90);
  assert.ok(!g.rows('Sessions').some((r) => r[0] === 'live'));
});
