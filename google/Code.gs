/**
 * Receives finished workouts from the Workouts app, and Apple Watch workouts from the iPhone app
 * Health Auto Export (REST API, JSON), and stores them in THIS Google Sheet. Newest rows come first,
 * because Claude may only see the top of a long table.
 * Setup: see google/SETUP.md. Paste this into Extensions > Apps Script of a new Google Sheet.
 *
 * The web app address is the only key: anyone who has it can add, replace or delete workouts here.
 * It cannot read anything back. Keep it private, never put it in the (public) code.
 *
 * The next line limits the script to this one spreadsheet, not your whole Drive.
 * @OnlyCurrentDoc
 */

var SESSIONS = {
  name: 'Sessions',
  head: ['id', 'date', 'workout', 'started', 'finished', 'minutes', 'log'],
  numeric: ['minutes'],
};
var SETS = {
  name: 'Sets',
  head: ['id', 'date', 'workout', 'exercise', 'set', 'kg', 'reps', 'detail', 'note'],
  numeric: ['set', 'kg', 'reps'],
};
// One row per Apple Watch workout. hr_per_minute = "minute:average bpm" counted from the start, e.g. "0:91 1:94".
var WATCH = {
  name: 'Watch',
  head: ['id', 'date', 'type', 'start', 'end', 'minutes', 'avg_hr', 'max_hr', 'hr_1min_after', 'active_kcal', 'hr_per_minute'],
  numeric: ['minutes', 'avg_hr', 'max_hr', 'hr_1min_after', 'active_kcal'],
  sortBy: 3,
};

/** Opening the address in a browser shows this, so you can check that it works. */
function doGet() {
  return ContentService.createTextOutput('Workout upload is running.');
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var data = JSON.parse(e.postData.contents);
    var watch = (data.data && data.data.workouts) || data.workouts;
    if (Array.isArray(watch)) return reply({ ok: true, saved: storeWatch(watch) });
    if (data.app !== 'workout-tracker' || !Array.isArray(data.sessions)) throw new Error('Unknown data');
    return reply({ ok: true, saved: store(data.sessions, data.deleted || []) });
  } catch (err) {
    return reply({ ok: false, error: String((err && err.message) || err) });
  } finally {
    lock.releaseLock();
  }
}

function reply(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/** Adds sessions; a session that was sent before is replaced, so sending twice never duplicates. */
function store(sessions, deleted) {
  var gone = {};
  deleted.forEach(function (id) { gone[String(id)] = true; });
  var sRows = [];
  var setRows = [];
  sessions.forEach(function (s) {
    if (!s.id || !/^\d{4}-\d{2}-\d{2}$/.test(s.date)) throw new Error('Bad session');
    gone[String(s.id)] = true;
    sRows.push([s.id, s.date, s.workout, s.started, s.finished, s.minutes, s.log]);
    (s.sets || []).forEach(function (x) {
      setRows.push([s.id, s.date, s.workout, x.exercise, x.set, x.kg, x.reps, x.detail, x.note]);
    });
  });
  rewrite(SETS, gone, setRows);
  rewrite(SESSIONS, gone, sRows);
  return sRows.length;
}

/** Adds Apple Watch workouts; one that was sent before is replaced. */
function storeWatch(workouts) {
  var gone = {};
  var rows = [];
  workouts.forEach(function (w) {
    var start = when(w.start);
    var end = when(w.end);
    if (!w.id || !start || !end) return;
    gone[String(w.id)] = true;
    var hr = w.heartRate || {};
    var energy = w.activeEnergyBurned || {};
    var kcal = qty(energy);
    if (kcal !== '' && /kj/i.test(energy.units || '')) kcal = kcal / 4.184;
    rows.push([
      w.id, start.text.slice(0, 10), w.name, start.text, end.text,
      round((Number(w.duration) || (end.ms - start.ms) / 1000) / 60),
      round(qty(w.avgHeartRate || hr.avg)), round(qty(w.maxHeartRate || hr.max)),
      oneMinuteAfter(w.heartRateRecovery, end.ms), round(kcal), perMinute(w.heartRateData, start.ms),
    ]);
  });
  if (rows.length) rewrite(WATCH, gone, rows);
  return rows.length;
}

function qty(o) {
  var n = o && typeof o === 'object' ? Number(o.qty) : Number(o);
  return o === null || o === undefined || isNaN(n) ? '' : n;
}
function round(n) {
  return n === '' ? '' : Math.round(n);
}
function bpm(x) {
  return Number(x.Avg !== undefined ? x.Avg : x.qty);
}

/** "2026-12-01 06:17:12 +0100" or "2026-12-01T05:17:12.000Z" -> { ms, text: local "2026-12-01 06:17" } */
function when(s) {
  var m = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d):(\d\d)(?:\.\d+)?\s*(Z|[+-]\d\d:?\d\d)?$/.exec(String(s || '').trim());
  if (!m) return null;
  var ms = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  var zone = m[7];
  if (zone && zone !== 'Z') {
    var digits = zone.replace(':', '');
    ms -= (zone[0] === '-' ? -1 : 1) * (Number(digits.slice(1, 3)) * 60 + Number(digits.slice(3, 5))) * 60000;
  }
  var text = m[1] + '-' + m[2] + '-' + m[3] + ' ' + m[4] + ':' + m[5];
  if (zone === 'Z') {
    var tz = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
    text = Utilities.formatDate(new Date(ms), tz, 'yyyy-MM-dd HH:mm');
  }
  return { ms: ms, text: text };
}

/** Average heart rate for each minute since the start. Works for minute and second readings. */
function perMinute(list, startMs) {
  var base = Math.floor(startMs / 60000);
  var sum = {};
  (list || []).forEach(function (x) {
    var t = when(x.date);
    var v = bpm(x);
    if (!t || !v) return;
    var k = Math.max(0, Math.floor(t.ms / 60000) - base);
    sum[k] = sum[k] || { total: 0, n: 0 };
    sum[k].total += v;
    sum[k].n++;
  });
  return Object.keys(sum)
    .map(Number)
    .sort(function (a, b) { return a - b; })
    .map(function (k) { return k + ':' + Math.round(sum[k].total / sum[k].n); })
    .join(' ');
}

/** Heart rate closest to 60 s after the end (45-75 s), or empty. */
function oneMinuteAfter(list, endMs) {
  var best = null;
  (list || []).forEach(function (x) {
    var t = when(x.date);
    var v = bpm(x);
    if (!t || !v) return;
    var off = Math.abs(t.ms - endMs - 60000);
    if (off <= 15000 && (!best || off < best.off)) best = { off: off, v: v };
  });
  return best ? Math.round(best.v) : '';
}

/** Keeps all rows except those in `gone`, adds `rows`, sorts newest first, writes everything back. */
function rewrite(def, gone, rows) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(def.name) || ss.insertSheet(def.name);
  var width = def.head.length;
  var by = def.sortBy || 1;
  var last = sheet.getLastRow();
  var old = last > 1 ? sheet.getRange(2, 1, last - 1, width).getValues() : [];
  var all = old.filter(function (r) { return r[0] !== '' && !gone[String(r[0])]; }).concat(rows);
  all = all
    .map(function (r, i) { return { r: r, i: i }; })
    .sort(function (a, b) { return String(b.r[by]).localeCompare(String(a.r[by])) || a.i - b.i; })
    .map(function (x) { return x.r.map(cell); });

  var table = [def.head].concat(all);
  if (sheet.getMaxRows() < table.length) sheet.insertRowsAfter(sheet.getMaxRows(), table.length - sheet.getMaxRows());
  var format = def.head.map(function (h) { return def.numeric.indexOf(h) >= 0 ? '0.##' : '@'; });
  var range = sheet.getRange(1, 1, table.length, width);
  range.setNumberFormats(table.map(function () { return format; }));
  range.setValues(table);
  if (last > table.length) sheet.getRange(table.length + 1, 1, last - table.length, width).clearContent();
  sheet.setFrozenRows(1);
}

/** Text that looks like a formula ("+5 kg", "=...") is stored as plain text. */
function cell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string' && /^[=+\-@']/.test(v)) return "'" + v;
  return v;
}
