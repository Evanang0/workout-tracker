// Starting program. Everything here is editable in the app (Program tab).
// kind: strength | bike | intervals. start = weight used until there is history (kg).
// inc = progression step (kg). muscles = counted for weekly hard sets.
// zone / workZone = target HR zone shown on bike blocks (zones are set in Settings).

const S = (name, sets, repMin, repMax, start, inc, rest, muscles, extra = {}) => ({
  name, kind: 'strength', sets, repMin, repMax, start, inc, rest, muscles, ...extra,
});

const items = (...ids) => ids.map((x, k) => (typeof x === 'string' ? { ex: x, label: String(k + 1) } : { ...x, label: String(k + 1) }));

// Optional extras: small muscle groups, skippable, right before the closing bike ride (or at the end).
// No start weights: they are set on first use.
const EXTRA_EXERCISES = () => ({
  latraise: S('Lateral raise', 2, 12, 20, null, 1, 60, ['side shoulders']),
  reardelt: S('Rear delt fly', 2, 12, 20, null, 1, 60, ['rear shoulders']),
  bicurl: S('Seated biceps curl (machine)', 2, 10, 15, null, 2.5, 60, ['biceps']),
  pushdown: S('Triceps pushdown (machine)', 2, 10, 15, null, 2.5, 60, ['triceps']),
});
const EXTRAS = { quad: ['latraise', 'pushdown'], engine: ['bicurl', 'reardelt'], hinge: ['latraise', 'bicurl', 'pushdown'] };
const extras = (wid) => EXTRAS[wid].map((ex) => ({ ex, extra: true }));

/** Puts optional items before the closing steady ride, or at the end. Plain 1..n labels are renumbered. */
export function addExtras(w, list, program) {
  const plain = w.items.every((it) => /^\d+$/.test(it.label));
  const last = w.items[w.items.length - 1];
  const at = last && program.exercises[last.ex]?.kind === 'bike' ? w.items.length - 1 : w.items.length;
  w.items.splice(at, 0, ...list);
  w.items.forEach((it, k) => {
    if (plain || !it.label) it.label = String(k + 1);
  });
}

/** Upgrades a program saved by an older version, keeping the user's edits. Returns true if it changed. */
export function migrateProgram(p) {
  const from = p.schema || 1;
  if (from >= 3) return false;
  if (from < 2) {
    // v1.1: supersets removed – renumber "2a/2b" labels to plain 1..n
    for (const w of p.workouts) {
      if (w.items.some((it) => /[a-z]$/i.test(it.label))) w.items.forEach((it, k) => (it.label = String(k + 1)));
    }
  }
  // v1.3: step-downs leave the workouts (the exercise stays, so old logs still show it), optional extras come in
  if (p.exercises.stepdown) p.exercises.stepdown.archived = true;
  for (const [id, ex] of Object.entries(EXTRA_EXERCISES())) p.exercises[id] ||= ex;
  for (const w of p.workouts) {
    w.items = w.items.filter((it) => it.ex !== 'stepdown');
    if (EXTRAS[w.id]) addExtras(w, extras(w.id).map((it) => ({ ...it, label: '' })), p);
  }
  p.schema = 3;
  return true;
}

export function seedProgram() {
  return {
    schema: 3,
    exercises: {
      legpress: S('Leg press', 3, 8, 10, 92, 5, 120, ['quads', 'glutes']),
      bench: S('Bench press', 3, 6, 8, 42.5, 2.5, 120, ['chest']),
      cablerow: S('Seated cable row', 3, 8, 10, 22, 5, 90, ['back']),
      legext: S('Leg extension', 3, 10, 12, 50, 5, 90, ['quads']),
      calf: S('Calf raise on leg press', 3, 12, 15, 78, 5, 60, ['calves']),
      legcurl: S('Leg curl', 3, 10, 12, 55, 5, 90, ['hamstrings']),
      pullup: S('Pull-ups', 3, 5, 8, 0, 2.5, 120, ['back'], { bodyweight: true }),
      dbohp: S('Dumbbell overhead press', 3, 6, 10, 16, 2, 90, ['shoulders']),
      latpd: S('Lat pulldown', 2, 10, 12, 64, 5, 90, ['back']),
      abcrunch: S('Ab crunch machine', 3, 10, 15, null, 5, 60, ['abs']),
      backext: S('45° back extension', 3, 8, 12, 5, 2.5, 90, ['glutes', 'hamstrings'], { addedLoad: true }),
      sllp: S('Single-leg leg press', 3, 8, 10, 45, 5, 90, ['quads', 'glutes'], { perSide: true }),
      incdb: S('Incline dumbbell press', 3, 8, 12, 18, 2, 90, ['chest']),
      stepdown: S('Slow step-downs', 2, 8, 8, 0, 0, 60, ['quads'], { perSide: true, bodyweight: true, optional: true, archived: true }), // no longer used, kept for old logs
      ...EXTRA_EXERCISES(),
      z2bike: { name: 'Zone 2 bike', kind: 'bike', minutes: 25, watts: 75, zone: 2 },
      intervals: {
        name: 'Bike intervals', kind: 'intervals',
        warmup: 10, count: 4, work: 4, workWatts: 115, workZone: 4, easy: 3, easyWatts: '30–40', cooldown: 5,
      },
    },
    workouts: [
      { id: 'quad', name: 'Quad', items: items('legpress', 'bench', 'cablerow', 'legext', 'calf', 'legcurl', ...extras('quad'), { ex: 'z2bike', minutes: 25 }) },
      { id: 'engine', name: 'Engine', items: items('intervals', 'pullup', 'dbohp', 'latpd', 'abcrunch', ...extras('engine')) },
      { id: 'hinge', name: 'Hinge', items: items('backext', 'sllp', 'incdb', 'calf', ...extras('hinge'), { ex: 'z2bike', minutes: 20 }) },
      // For 1-session weeks. A first guess – edit it in the Program tab.
      { id: 'combined', name: 'Combined', items: items('legpress', 'bench', 'cablerow', 'backext', 'legcurl', 'calf', { ex: 'z2bike', minutes: 20 }) },
    ],
    rotation: ['quad', 'engine', 'hinge'],
    // Pairs that must not be on consecutive days.
    noBackToBack: [['quad', 'hinge']],
  };
}

export function seedSettings() {
  return {
    zones: [128, 145, 158, 170], // upper bounds of Z1..Z4; Z5 above
    lastBackup: null,
    // Google Sheet upload (js/sync.js). sent = fingerprint per uploaded session, deleted = removals still to send
    sync: { url: '', sent: {}, deleted: [], lastOk: null, error: '' },
  };
}
