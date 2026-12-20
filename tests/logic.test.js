import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNum, evaluate, suggest, zoneOf, wLabel } from '../js/progression.js';
import { sessionLog, weekText } from '../js/export.js';
import { seedProgram } from '../js/seed.js';
import { weekStartOf } from '../js/util.js';
import { intervalSchedule } from '../js/timer.js';

const P = seedProgram();
const X = P.exercises;
const zones = [128, 145, 158, 170];
const sets = (w, ...reps) => ({ sets: reps.map((r) => ({ w, r, done: true })) });
const ses = (id, date, workoutId, entries, t = 0) => ({ id, date, workoutId, status: 'done', startedAt: Date.parse(date) + t, finishedAt: Date.parse(date) + t + 3600e3, entries });

test('parseNum accepts comma and dot', () => {
  assert.equal(parseNum('69,5'), 69.5);
  assert.equal(parseNum('69.5'), 69.5);
  assert.equal(parseNum(' 70 '), 70);
  assert.equal(parseNum(''), null);
  assert.equal(parseNum('abc'), null);
});

test('all sets at top of range -> increase by increment', () => {
  const ev = evaluate(X.legcurl, sets(55, 12, 12, 12));
  assert.deepEqual([ev.decision, ev.weight], ['up', 60]);
  assert.equal(evaluate(X.bench, sets(42.5, 8, 8, 8)).weight, 45);
  assert.equal(evaluate(X.dbohp, sets(16, 10, 10, 10)).weight, 18);
});

test('fewer sets than target never triggers increase', () => {
  assert.equal(evaluate(X.legcurl, sets(55, 12, 12)).decision, 'hold');
});

test('any set below range -> about -10% in whole increments', () => {
  assert.deepEqual(evaluate(X.legpress, sets(92, 9, 8, 7)).weight, 82); // 9.2 kg ≈ 2×5
  assert.deepEqual(evaluate(X.bench, sets(42.5, 6, 5, 5)).weight, 37.5); // 4.25 ≈ 2×2.5
  assert.deepEqual(evaluate(X.incdb, sets(18, 7, 7, 6)).weight, 16);
});

test('in range -> hold', () => {
  const ev = evaluate(X.legpress, sets(92, 10, 9, 9));
  assert.deepEqual([ev.decision, ev.weight], ['hold', 92]);
});

test('shared history: calf raise logged in Quad drives Hinge suggestion', () => {
  const s1 = ses('a', '2026-11-30', 'quad', [{ ex: 'calf', label: '3b', ...sets(78, 15, 15, 15) }]);
  const sg = suggest(X.calf, [s1], 'calf', null);
  assert.equal(sg.weight, 83);
  assert.equal(sg.last.session.id, 'a');
});

test('first time uses start weight; ab crunch has none', () => {
  assert.equal(suggest(X.legpress, [], 'legpress', null).weight, 92);
  assert.equal(suggest(X.abcrunch, [], 'abcrunch', null).weight, null);
});

test('zones and labels', () => {
  assert.equal(zoneOf(128, zones), 1);
  assert.equal(zoneOf(129, zones), 2);
  assert.equal(zoneOf(158, zones), 3);
  assert.equal(zoneOf(171, zones), 5);
  assert.equal(wLabel(X.pullup, 0), 'BW');
  assert.equal(wLabel(X.backext, 5), '+5 kg');
});

test('copy log compares with last time', () => {
  const a = ses('a', '2026-11-25', 'quad', [
    { ex: 'legcurl', label: '4', ...sets(51, 12, 12, 12) },
    { ex: 'z2bike', label: '5', done: true, bike: { min: 25, watts: 75, hr: 136 } },
  ]);
  const b = ses('b', '2026-12-02', 'quad', [
    { ex: 'legcurl', label: '4', note: 'wrists gave out', ...sets(55, 12, 12, 12) },
    { ex: 'z2bike', label: '5', done: true, bike: { min: 25, watts: 75, hr: 133 } },
    { ex: 'legext', label: '3a', sets: [{ w: 50, r: 10, done: false }] },
  ]);
  const txt = sessionLog(b, P, [a, b], zones);
  assert.match(txt, /^02\.12\.2026 Wed – Quad \(60 min\)/);
  assert.match(txt, /Leg curl 55 kg 12\/12\/12 \(last: 51 kg 12\/12\/12\) – note: wrists gave out/);
  assert.match(txt, /Zone 2 bike 25 min 75 W HR 133 \(Z2\)\n/); // old-format entry; no "last:" for bike
  assert.match(txt, /Leg extension: skipped/);
  assert.match(txt, /Next time: Leg curl ↑ 60 kg/);
});

test('week summary counts hard sets and lists bike blocks', () => {
  const a = ses('a', '2026-11-25', 'quad', [{ ex: 'z2bike', label: '7', done: true, bike: { min: 25, watts: 75 } }]);
  const b = ses('b', '2026-11-30', 'quad', [
    { ex: 'legpress', label: '1', ...sets(92, 10, 10, 10) },
    { ex: 'z2bike', label: '7', done: true, bike: { min: 25, watts: 75 } },
  ]);
  const c = ses('c', '2026-12-02', 'engine', [
    { ex: 'intervals', label: '1', done: true, reached: 8 },
    { ex: 'latpd', label: '4', ...sets(64, 12, 11) },
  ]);
  const txt = weekText(P, [a, b, c], weekStartOf('2026-12-02'), zones);
  assert.match(txt, /^Week 30\.11\.2026 to 06\.12\.2026: 2 sessions \(Mon Quad, Wed Engine\)/);
  assert.match(txt, /Hard sets: quads 3, glutes 3, back 2/);
  assert.match(txt, /Top of range: Leg press 92 kg 10\/10\/10/);
  assert.match(txt, /Bike: Mon Zone 2 bike 25 min 75 W; Wed Bike intervals 4×4 min @ 115 W/);
  assert.doesNotMatch(txt, /11-25/);
});

test('interval schedule has clock minutes', () => {
  const ph = intervalSchedule(X.intervals);
  assert.deepEqual(ph.map((p) => p.to), [10, 14, 17, 21, 24, 28, 31, 35, 40]);
  assert.deepEqual(ph.map((p) => p.kind).filter((k) => k === 'work').length, 4);
});

test('seed has no superset labels', () => {
  for (const w of P.workouts) assert.deepEqual(w.items.map((i) => i.label), w.items.map((_, k) => String(k + 1)));
});
