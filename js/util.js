// Small shared helpers: dates, escaping, formatting.

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const z = (n) => String(n).padStart(2, '0');
export const isoDate = (d) => `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
export const today = () => isoDate(new Date());
export function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(s, n) {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return isoDate(d);
}
/** Monday of the week containing date s (YYYY-MM-DD). */
export function weekStartOf(s) {
  const d = parseDate(s);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return isoDate(d);
}
export const daysBetween = (a, b) => Math.round((parseDate(b) - parseDate(a)) / 864e5);
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const dow = (s) => DOW[parseDate(s).getDay()];
// Dates are stored as YYYY-MM-DD (sorts correctly, also in the Google Sheet) and only shown as DD.MM.YYYY.
export const fmtDate = (s) => s.split('-').reverse().join('.');
export const fmtTime = (ms) => {
  const d = new Date(ms);
  return `${fmtDate(isoDate(d))}, ${z(d.getHours())}:${z(d.getMinutes())}`;
};

/** Chronological sort key for sessions (date first, then start time). */
export const sortKey = (s) => `${s.date}|${String(s.startedAt).padStart(15, '0')}`;

export function mmss(sec) {
  sec = Math.max(0, Math.ceil(sec));
  return `${Math.floor(sec / 60)}:${z(sec % 60)}`;
}
