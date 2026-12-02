// Starting program. Everything here is editable in the app (Program tab).
// kind: strength | bike | intervals. start = weight used until there is history (kg).
// inc = progression step (kg). muscles = counted for weekly hard sets.

const S = (name, sets, repMin, repMax, start, inc, rest, muscles, extra = {}) => ({
  name, kind: 'strength', sets, repMin, repMax, start, inc, rest, muscles, ...extra,
});

export function seedProgram() {
  return {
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
      stepdown: S('Slow step-downs', 2, 8, 8, 0, 0, 60, ['quads'], { perSide: true, bodyweight: true, optional: true }),
      z2bike: { name: 'Zone 2 bike', kind: 'bike', minutes: 25, watts: 75 },
      intervals: {
        name: 'Bike intervals', kind: 'intervals',
        warmup: 10, count: 4, work: 4, workWatts: 115, easy: 3, easyWatts: '30–40', cooldown: 5,
      },
    },
    workouts: [
      {
        id: 'quad', name: 'Quad',
        items: [
          { ex: 'legpress', label: '1' },
          { ex: 'bench', label: '2a' }, { ex: 'cablerow', label: '2b' },
          { ex: 'legext', label: '3a' }, { ex: 'calf', label: '3b' },
          { ex: 'legcurl', label: '4' },
          { ex: 'z2bike', label: '5', minutes: 25 },
        ],
      },
      {
        id: 'engine', name: 'Engine',
        items: [
          { ex: 'intervals', label: '1' },
          { ex: 'pullup', label: '2a' }, { ex: 'dbohp', label: '2b' },
          { ex: 'latpd', label: '3' },
          { ex: 'abcrunch', label: '4' },
        ],
      },
      {
        id: 'hinge', name: 'Hinge',
        items: [
          { ex: 'backext', label: '1' },
          { ex: 'sllp', label: '2a' }, { ex: 'incdb', label: '2b' },
          { ex: 'stepdown', label: '3' },
          { ex: 'calf', label: '4' },
          { ex: 'z2bike', label: '5', minutes: 20 },
        ],
      },
      {
        // For 1-session weeks. A first guess — edit it in the Program tab.
        id: 'combined', name: 'Combined',
        items: [
          { ex: 'legpress', label: '1' },
          { ex: 'bench', label: '2a' }, { ex: 'cablerow', label: '2b' },
          { ex: 'backext', label: '3' },
          { ex: 'legcurl', label: '4a' }, { ex: 'calf', label: '4b' },
          { ex: 'z2bike', label: '5', minutes: 20 },
        ],
      },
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
  };
}
