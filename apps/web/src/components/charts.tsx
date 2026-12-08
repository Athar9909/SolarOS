import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { cx } from './ui';

// Single-series charts: one hue (ink), rounded data ends, recessive axes, hover tooltips.
// Values and labels use text colours; the mark alone carries the data.

/** Axis scale for counts: a 1-2-5 step, at least four steps tall so small numbers don't fill the plot. */
function niceScale(max: number) {
  const raw = Math.max(max, 1) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * mag).find((x) => x >= raw) ?? 10 * mag);
  const top = Math.max(step * Math.ceil(max / step), step * 4);
  return { top, ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step) };
}

type Col = { key: string; label: string; short?: string; value: number };

export function ColumnChart({ data, height = 184, fill = false, format = (v: number) => String(v), label }: { data: Col[]; height?: number; fill?: boolean; format?: (v: number) => string; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const { top, ticks } = niceScale(Math.max(0, ...data.map((d) => d.value)));
  const every = data.length <= 10;
  const mid = data[Math.floor((data.length - 1) / 2)];
  return (
    <figure aria-label={label} className={cx('relative flex flex-col', fill && 'h-full')}>
      <div className={cx('flex', fill && 'flex-1')} style={fill ? { minHeight: height } : { height }}>
        <div className="relative w-7 shrink-0 text-right text-[10px] text-ink-subtle tabular-nums">
          {ticks.map((t) => (
            <span key={t} className="absolute right-2 translate-y-1/2" style={{ bottom: `${(t / top) * 100}%` }}>
              {t}
            </span>
          ))}
        </div>
        <div className="relative flex flex-1 items-end gap-[2px] border-b border-line">
          {ticks.slice(1).map((t) => (
            <div key={t} className="pointer-events-none absolute inset-x-0 border-t border-dashed border-line" style={{ bottom: `${(t / top) * 100}%` }} />
          ))}
          {data.map((d, i) => (
            <div key={d.key} className="relative flex h-full flex-1 items-end justify-center" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              {hover === i && <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-ink/10" aria-hidden />}
              <div
                className={cx('relative w-full max-w-7 rounded-t-[4px] transition-colors', hover === i ? 'bg-ink' : 'bg-ink/80')}
                style={{ height: d.value ? `${(d.value / top) * 100}%` : 0 }}
              />
              {hover === i && (
                <div className={cx('pointer-events-none absolute bottom-full z-10 mb-1.5 rounded-full bg-ink px-2.5 py-1 text-[11px] whitespace-nowrap text-white shadow', i < data.length / 4 ? 'left-0' : i > (data.length * 3) / 4 ? 'right-0' : 'left-1/2 -translate-x-1/2')}>
                  {d.label} · <b className="font-semibold">{format(d.value)}</b>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      {every ? (
        <div className="mt-2 ml-7 flex gap-[2px] text-[11px] text-ink-muted tabular-nums">
          {data.map((d) => (
            <span key={d.key} className="flex-1 truncate text-center">
              {d.short ?? d.label}
            </span>
          ))}
        </div>
      ) : (
        <div className="mt-2 ml-7 flex justify-between text-[11px] text-ink-muted tabular-nums">
          <span>{data[0]?.short ?? data[0]?.label}</span>
          {data.length > 4 && <span>{mid?.short ?? mid?.label}</span>}
          <span>{data[data.length - 1]?.short ?? data[data.length - 1]?.label}</span>
        </div>
      )}
    </figure>
  );
}

export function BarList({ rows, format = (v: number) => String(v), max: maxIn }: { rows: { label: string; value: number; hint?: string }[]; format?: (v: number) => string; max?: number }) {
  const max = Math.max(1, maxIn ?? Math.max(...rows.map((r) => r.value)));
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.label} title={`${r.label}: ${format(r.value)}${r.hint ? ` · ${r.hint}` : ''}`}>
          <div className="mb-1 flex justify-between text-xs">
            <span className="text-ink-muted">{r.label}</span>
            <span className="font-medium text-ink tabular-nums">
              {format(r.value)}
              {r.hint && <span className="ml-1 font-normal text-ink-subtle">{r.hint}</span>}
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-surface-muted">
            <div className="h-1.5 rounded-full bg-ink" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Pill rows that link somewhere; a faint fill behind each row shows its share of the largest value. */
export function PillRows({ rows, unit }: { rows: { key: string; label: string; value: number; to: string }[]; unit: [string, string] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.key}>
          <Link to={r.to} className="group relative flex items-center justify-between gap-4 overflow-hidden rounded-full bg-surface-muted px-4 py-2.5 hover:bg-black/[0.08]">
            <span className="absolute inset-y-0 left-0 rounded-full bg-periwinkle-soft" style={{ width: `${(r.value / max) * 100}%` }} aria-hidden />
            <span className="relative text-sm font-medium text-ink">{r.label}</span>
            <span className="relative flex items-center gap-2 text-xs text-ink-muted tabular-nums">
              {r.value} {r.value === 1 ? unit[0] : unit[1]}
              <ChevronRight className="size-4 text-ink-subtle transition-transform group-hover:translate-x-0.5" />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function Meter({ pct }: { pct: number }) {
  const w = Math.min(Math.max(pct, 0), 100);
  return (
    <div className="flex items-center gap-2" title={`${pct}%`}>
      <div className="h-1.5 w-20 rounded-full bg-surface-muted">
        <div className="h-1.5 rounded-full bg-ink" style={{ width: `${w}%` }} />
      </div>
      <span className="text-xs text-ink-muted tabular-nums">{pct}%</span>
    </div>
  );
}
