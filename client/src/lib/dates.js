/** Local-date helpers (dates are UTC in the DB and shown in the user's local time). */
export const isSameLocalDay = (a, b = new Date()) =>
  new Date(a).toDateString() === new Date(b).toDateString();

export function formatDateTime(iso, lang) {
  return new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}
export function formatTime(iso, lang) {
  return new Intl.DateTimeFormat(lang, { timeStyle: 'short' }).format(new Date(iso));
}
/** Value for <input type="date"> / "time" from a Date, in local time. */
export const toDateInput = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const toTimeInput = (d) =>
  `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
