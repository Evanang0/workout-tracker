/**
 * Receives finished workouts from the Workouts app and stores them in THIS Google Sheet.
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

/** Opening the address in a browser shows this, so you can check that it works. */
function doGet() {
  return ContentService.createTextOutput('Workout upload is running.');
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var data = JSON.parse(e.postData.contents);
    if (data.app !== 'workout-tracker' || !Array.isArray(data.sessions)) throw new Error('Unknown data');
    var saved = store(data.sessions, data.deleted || []);
    return reply({ ok: true, saved: saved });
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

/** Keeps all rows except those in `gone`, adds `rows`, sorts by date, writes everything back. */
function rewrite(def, gone, rows) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(def.name) || ss.insertSheet(def.name);
  var width = def.head.length;
  var last = sheet.getLastRow();
  var old = last > 1 ? sheet.getRange(2, 1, last - 1, width).getValues() : [];
  var all = old.filter(function (r) { return r[0] !== '' && !gone[String(r[0])]; }).concat(rows);
  all = all
    .map(function (r, i) { return { r: r, i: i }; })
    .sort(function (a, b) { return String(a.r[1]).localeCompare(String(b.r[1])) || a.i - b.i; })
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
