// Timestamps are stored in UTC. Business rules (reports, SLA hours) use Asia/Kolkata (UTC+05:30, no DST).
export const IST_OFFSET_MS = 330 * 60 * 1000;

export const nowIso = () => new Date().toISOString();

/** 'YYYY-MM-DD' (IST calendar date) for a UTC instant. */
export function istDate(d: Date | string = new Date()): string {
  const t = new Date(typeof d === 'string' ? d : d.getTime()).getTime() + IST_OFFSET_MS;
  return new Date(t).toISOString().slice(0, 10);
}

/** Start of an IST calendar day, as a UTC Date. */
export function istDayStartUtc(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) - IST_OFFSET_MS);
}

/** Exclusive end of an IST calendar day (= start of next day), as UTC Date. */
export function istDayEndUtc(ymd: string): Date {
  return new Date(istDayStartUtc(ymd).getTime() + 24 * 3600 * 1000);
}

export function istMonthRange(ref: Date = new Date()): { from: string; to: string } {
  const today = istDate(ref);
  const [y, m] = today.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${y}-${String(m).padStart(2, '0')}-01`, to: `${y}-${String(m).padStart(2, '0')}-${String(last).padStart(2, '0')}` };
}

export function addDays(ymd: string, days: number): string {
  const d = istDayStartUtc(ymd);
  return istDate(new Date(d.getTime() + days * 86400000 + 1));
}

/** Range filter helper: [from, to] are inclusive IST dates. */
export function inIstRange(iso: string | null | undefined, from: string, to: string): boolean {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  return t >= istDayStartUtc(from).getTime() && t < istDayEndUtc(to).getTime();
}

/** Minutes of business time elapsed between two instants (IST business hours / work days). */
export function businessMinutesBetween(
  startIso: string,
  end: Date,
  opts: { startHour: number; endHour: number; workDays: number[] },
): number {
  let total = 0;
  const start = new Date(startIso).getTime();
  const stop = end.getTime();
  if (stop <= start) return 0;
  let dayYmd = istDate(new Date(start));
  for (let guard = 0; guard < 400; guard++) {
    const dayStart = istDayStartUtc(dayYmd).getTime();
    if (dayStart > stop) break;
    const weekday = new Date(dayStart + IST_OFFSET_MS).getUTCDay();
    if (opts.workDays.includes(weekday)) {
      const winStart = dayStart + opts.startHour * 3600000;
      const winEnd = dayStart + opts.endHour * 3600000;
      const s = Math.max(winStart, start);
      const e = Math.min(winEnd, stop);
      if (e > s) total += (e - s) / 60000;
    }
    dayYmd = addDays(dayYmd, 1);
  }
  return Math.floor(total);
}
