export { formatINR, formatINRCompact } from '@solar/shared';

const TZ = 'Asia/Kolkata';
const dateFmt = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric' });
const dtFmt = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const timeFmt = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });

export const fmtDate = (iso?: string | null) => (iso ? dateFmt.format(new Date(iso.length === 10 ? `${iso}T12:00:00+05:30` : iso)) : '—');
export const fmtDateTime = (iso?: string | null) => (iso ? dtFmt.format(new Date(iso)) : '—');
export const fmtTime = (iso?: string | null) => (iso ? timeFmt.format(new Date(iso)) : '—');

export function timeAgo(iso?: string | null) {
  if (!iso) return '—';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  const abs = Math.abs(s);
  const fut = s < 0;
  const unit = abs < 60 ? `${abs}s` : abs < 3600 ? `${Math.floor(abs / 60)}m` : abs < 86400 ? `${Math.floor(abs / 3600)}h` : `${Math.floor(abs / 86400)}d`;
  return fut ? `in ${unit}` : `${unit} ago`;
}

/** Today's date in IST as YYYY-MM-DD. */
export function istToday(offsetDays = 0) {
  const t = new Date(Date.now() + 330 * 60000 + offsetDays * 86400000);
  return t.toISOString().slice(0, 10);
}
export function istMonth(offsetMonths = 0) {
  const [y, m] = istToday().split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + offsetMonths, 1));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  return { from: d.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10), label: d.toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }) };
}

/** datetime-local input value (IST wall clock) <-> ISO */
export function toLocalInput(iso: string) {
  const t = new Date(new Date(iso).getTime() + 330 * 60000);
  return t.toISOString().slice(0, 16);
}
export function fromLocalInput(v: string) {
  return new Date(`${v}:00+05:30`).toISOString();
}

export const rupeesToPaise = (v: string | number) => Math.round(Number(v) * 100);
export const paiseToRupees = (p: number | null | undefined) => (p == null ? '' : String(p / 100));

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
}

export function download(url: string) {
  const a = document.createElement('a');
  a.href = url;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
