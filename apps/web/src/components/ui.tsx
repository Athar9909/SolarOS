import { useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Ban, Eye, Inbox, Loader2, Trash2, Undo2, X } from 'lucide-react';
import { STAGE_LABELS, type LeadStage } from '@solar/shared';
import { useToast } from '../lib/app';
import { initials } from '../lib/format';

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'subtle'; size?: 'sm' | 'md'; loading?: boolean; icon?: ReactNode };
export function Button({ variant = 'secondary', size = 'md', loading, icon, className, children, disabled, ...rest }: BtnProps) {
  const v = {
    primary: 'bg-ink text-white hover:bg-ink/85',
    secondary: 'bg-white/70 text-ink ring-1 ring-inset ring-slate-300 hover:bg-white',
    danger: 'bg-white/70 text-danger ring-1 ring-inset ring-danger/30 hover:bg-danger-soft',
    ghost: 'text-ink-muted hover:bg-black/5 hover:text-ink',
    subtle: 'bg-periwinkle-soft text-ink hover:bg-periwinkle/40',
  }[variant];
  const s = size === 'sm' ? 'h-8 px-3 text-xs gap-1.5' : 'h-9 px-4 text-sm gap-2';
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx('inline-flex shrink-0 items-center justify-center rounded-full font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-40', v, s, className)}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

export function Card({ title, subtitle, actions, children, className, bodyClassName, padded = true }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string; padded?: boolean }) {
  return (
    <section className={cx('glass overflow-hidden rounded-[var(--radius-card)]', className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="min-w-0 flex-1 basis-48">
            {title && <h2 className="headline text-[15px] font-semibold text-ink">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-ink-muted">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={cx(padded && 'p-4 sm:p-5', bodyClassName)}>{children}</div>
    </section>
  );
}

export type Tone = 'slate' | 'green' | 'amber' | 'red' | 'blue' | 'violet' | 'sky';
// Five families: neutral, info (periwinkle), success, warning, danger.
const toneCls: Record<Tone, string> = {
  slate: 'bg-surface-muted text-slate-700',
  green: 'bg-success-soft text-success',
  amber: 'bg-amber-100 text-amber-900',
  red: 'bg-danger-soft text-danger',
  blue: 'bg-periwinkle-soft text-ink',
  violet: 'bg-periwinkle-soft text-ink',
  sky: 'bg-periwinkle-soft text-ink',
};
export function Badge({ tone = 'slate', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', toneCls[tone], className)}>{children}</span>;
}

// Stage text already names the stage; colour only marks new, won and lost.
const STAGE_TONE: Record<LeadStage, Tone> = { NEW: 'blue', CONTACTED: 'slate', QUALIFIED: 'slate', SURVEY: 'slate', QUOTATION_SENT: 'slate', NEGOTIATION: 'slate', WON: 'green', LOST: 'red', NURTURE: 'slate' };
export function StageBadge({ stage }: { stage: LeadStage }) {
  return <Badge tone={STAGE_TONE[stage]}>{STAGE_LABELS[stage]}</Badge>;
}

const STATUS_TONE: Record<string, Tone> = {
  PENDING: 'amber', PENDING_REVIEW: 'amber', PENDING_APPROVAL: 'amber', PLANNED: 'blue', DRAFT: 'slate',
  APPROVED: 'green', CONFIRMED: 'green', COMPLETED: 'green', ISSUED: 'blue', SENT: 'blue', ACCEPTED: 'green', PAID: 'green', CLOSED: 'green', PROCESSED: 'green', HANDOVER_COMPLETE: 'green',
  REJECTED: 'red', REVERSED: 'red', VOID: 'red', CANCELLED: 'red', EXPIRED: 'slate', FAILED: 'red', NEEDS_REVIEW: 'amber', DUPLICATE: 'violet', DUPLICATE_DELIVERY: 'violet',
  UNPAID: 'red', PARTIAL: 'amber', OPEN: 'blue', WAIVED: 'slate', RECEIVED: 'slate', NOT_SCHEDULED: 'slate', SCHEDULED: 'blue', IN_PROGRESS: 'amber', INSTALLED: 'violet',
  SUCCESS: 'green', DENIED: 'red',
};
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <Badge tone={STATUS_TONE[status] ?? 'slate'}>{label ?? status.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</Badge>;
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="headline text-[22px] leading-7 font-bold text-ink sm:text-[26px] sm:leading-8">{title}</h1>
        {subtitle && <p className="mt-1 max-w-3xl text-sm text-ink-muted">{subtitle}</p>}
      </div>
      {actions && <div className="no-print flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Modal({ open, onClose, title, children, footer, size = 'md' }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const t = setTimeout(() => ref.current?.querySelector<HTMLElement>('input:not([type=hidden]),select,textarea')?.focus(), 30);
    return () => {
      document.removeEventListener('keydown', onKey);
      clearTimeout(t);
    };
  }, [open, onClose]);
  if (!open) return null;
  const w = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl' }[size];
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/40 p-4 pt-[8vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} className={cx('glass-strong w-full overflow-hidden rounded-[var(--radius-card)] shadow-2xl', w)}>
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="headline text-base font-semibold text-ink">{title}</h2>
          <button onClick={onClose} className="rounded-full p-1.5 text-ink-subtle hover:bg-surface-muted hover:text-ink" aria-label="Close">
            <X className="size-4" />
          </button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line bg-slate-50 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, error, hint, children, className }: { label: string; error?: string | null; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="label">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-xs text-red-600">{error}</span> : hint ? <span className="mt-1 block text-xs text-slate-400">{hint}</span> : null}
    </label>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: ReactNode; count?: number; hidden?: boolean }[]; value: T; onChange: (k: T) => void }) {
  return (
    <div role="tablist" className="glass-chip inline-flex max-w-full gap-1 overflow-x-auto rounded-full p-1">
      {tabs
        .filter((t) => !t.hidden)
        .map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={value === t.key}
            onClick={() => onChange(t.key)}
            className={cx(
              'inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors',
              value === t.key ? 'bg-ink text-white' : 'text-ink-muted hover:text-ink',
            )}
          >
            {t.label}
            {t.count !== undefined && <span className={cx('rounded-full px-1.5 text-[11px] tabular-nums', value === t.key ? 'bg-white/20 text-white' : 'bg-surface-muted text-ink')}>{t.count}</span>}
          </button>
        ))}
    </div>
  );
}

export function Empty({ title, hint, action, icon }: { title: string; hint?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 rounded-full bg-surface-muted p-3 text-ink-subtle">{icon ?? <Inbox className="size-5" />}</div>
      <p className="text-sm font-medium text-ink">{title}</p>
      {hint && <p className="mt-1 max-w-sm text-sm text-slate-500">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
      <Loader2 className="size-4 animate-spin" /> {label}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: { message: string; status?: number } | null; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="flex items-start gap-3 rounded-2xl bg-danger-soft p-4 text-sm text-red-900" role="alert">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <div className="flex-1">
        <p className="font-medium">{error.status === 403 ? 'Access denied' : error.status === 404 ? 'Not found' : 'Something went wrong'}</p>
        <p className="mt-0.5">{error.message}</p>
      </div>
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function Avatar({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' }) {
  return (
    <span className={cx('inline-flex shrink-0 items-center justify-center rounded-full bg-ink font-semibold text-white', size === 'sm' ? 'size-6 text-[10px]' : 'size-8 text-xs')} aria-hidden>
      {initials(name)}
    </span>
  );
}

export function Stat({ label, value, hint, to, tone, icon, highlight }: { label: string; value: ReactNode; hint?: ReactNode; to?: string; tone?: 'warn' | 'bad' | 'good'; icon?: ReactNode; highlight?: boolean }) {
  const body = (
    <div className={cx('flex h-full flex-col justify-between gap-2.5 rounded-[20px] p-3.5 transition-shadow sm:gap-4 sm:rounded-[var(--radius-card)] sm:p-5', highlight ? 'bg-periwinkle shadow-md' : 'glass', to && 'hover:shadow-[0_0_0_2px_var(--color-ink)]')}>
      <div className="flex items-center justify-between gap-2">
        <p className={cx('text-xs font-medium', highlight ? 'text-ink' : 'text-ink-muted')}>{label}</p>
        {icon && <span className={cx('[&_svg]:size-4', tone === 'bad' ? 'text-danger' : tone === 'warn' ? 'text-amber-600' : 'text-ink')}>{icon}</span>}
      </div>
      <div>
        <p className={cx('headline text-2xl leading-[30px] font-bold tabular-nums sm:text-[28px] sm:leading-[34px]', tone === 'bad' ? 'text-danger' : 'text-ink')}>{value}</p>
        {hint && <p className={cx('mt-0.5 text-xs sm:mt-1', highlight ? 'text-ink/75' : 'text-ink-muted')}>{hint}</p>}
      </div>
    </div>
  );
  return to ? (
    <Link to={to} className="block h-full rounded-[20px] sm:rounded-[var(--radius-card)]">
      {body}
    </Link>
  ) : (
    body
  );
}

export function Pagination({ page, pages, total, onPage }: { page: number; pages: number; total: number; onPage: (p: number) => void }) {
  return (
    <div className="flex items-center justify-between border-t border-line px-4 py-3 text-sm text-ink-muted">
      <span>{total} records</span>
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </Button>
        <span>
          Page {page} of {pages}
        </span>
        <Button size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Next
        </Button>
      </div>
    </div>
  );
}

/** Runs an async action with busy state + toast on error / success. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(
    async <T,>(key: string, fn: () => Promise<T>, success?: string | ((r: T) => string)): Promise<T | undefined> => {
      setBusy(key);
      try {
        const r = await fn();
        if (success) toast.success(typeof success === 'function' ? success(r) : success);
        return r;
      } catch (e) {
        toast.error(e);
        return undefined;
      } finally {
        setBusy(null);
      }
    },
    [toast],
  );
  return { busy, run };
}

/** Prompt for a reason / note before a sensitive action. */
export function ReasonModal({
  open, title, label = 'Reason', confirmLabel = 'Confirm', danger, onClose, onConfirm, required = true, children,
}: { open: boolean; title: string; label?: string; confirmLabel?: string; danger?: boolean; required?: boolean; onClose: () => void; onConfirm: (reason: string) => Promise<unknown> | void; children?: ReactNode }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setReason('');
  }, [open]);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            loading={busy}
            disabled={required && reason.trim().length < 3}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm(reason.trim());
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
      <Field label={label} hint={required ? 'Required — recorded in the audit trail' : undefined}>
        <textarea className="input min-h-20" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Modal>
  );
}

export function KV({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="mt-0.5 text-sm text-ink">{children || <span className="text-ink-subtle">—</span>}</dd>
    </div>
  );
}

export function SampleTag() {
  return <Badge>Sample data</Badge>;
}

/** True while the media query matches; re-renders on change. */
export function useMediaQuery(query: string) {
  const [match, setMatch] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return match;
}

/** Below 768px: phone layout (bottom dock, swipe decks). */
export const useIsPhone = () => useMediaQuery('(max-width: 767px)');

/** Swipeable deck of slides with a pill tab bar and position dots; tabs and swipe stay in sync. */
export function SwipeDeck({ label, tabs, slides }: { label: string; tabs: string[]; slides: ReactNode[] }) {
  const track = useRef<HTMLDivElement>(null);
  const [idx, setIdx] = useState(0);
  const go = (i: number) => {
    setIdx(i);
    track.current?.scrollTo({ left: i * track.current.clientWidth, behavior: 'smooth' });
  };
  const onScroll = () => {
    const el = track.current;
    if (el?.clientWidth) setIdx(Math.round(el.scrollLeft / el.clientWidth));
  };
  return (
    <section aria-label={label} className="flex flex-col gap-2.5">
      {slides.length > 1 && (
        <div className="flex items-center justify-between gap-2 px-1">
          <div role="tablist" aria-label={label} className="glass-chip inline-flex items-center gap-1 rounded-full p-1">
            {tabs.slice(0, slides.length).map((t, i) => (
              <button key={t} type="button" role="tab" aria-selected={idx === i} onClick={() => go(i)} className={cx('rounded-full px-3 py-1 text-[11px] font-semibold tracking-[0.02em] transition-colors', idx === i ? 'bg-ink text-white' : 'text-ink-muted')}>
                {t}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5" aria-hidden>
            {slides.map((_, i) => (
              <span key={i} className={cx('h-1.5 rounded-full transition-all', idx === i ? 'w-4 bg-ink' : 'w-1.5 bg-ink/30')} />
            ))}
          </div>
        </div>
      )}
      <div ref={track} onScroll={onScroll} className="no-scrollbar -mb-3 flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth pb-3">
        {slides.map((s, i) => (
          <div key={i} className="w-full shrink-0 snap-center">
            {s}
          </div>
        ))}
      </div>
    </section>
  );
}

// ---------------- Row actions ----------------
// View is always first. The second action follows the record's rules: drafts and unused
// records can be deleted; anything with history is voided, cancelled or reversed instead.

const rowBtn = 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium whitespace-nowrap ring-1 ring-inset transition-colors';

export function RowActions({ children }: { children: ReactNode }) {
  return <div className="flex items-center justify-end gap-1.5">{children}</div>;
}

export function ViewButton({ to, label = 'View' }: { to: string; label?: string }) {
  return (
    <Link to={to} className={cx(rowBtn, 'bg-white/70 text-ink ring-slate-300 hover:bg-white')}>
      <Eye className="size-3.5" /> {label}
    </Link>
  );
}

const DANGER_ICON = { delete: Trash2, void: Ban, cancel: Ban, reverse: Undo2 } as const;
export function DangerButton({ kind = 'delete', label, onClick, disabled, title }: { kind?: keyof typeof DANGER_ICON; label?: string; onClick: () => void; disabled?: boolean; title?: string }) {
  const Icon = DANGER_ICON[kind];
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={title} className={cx(rowBtn, 'bg-white/70 text-danger ring-danger/30 hover:bg-danger-soft disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-white/70')}>
      <Icon className="size-3.5" /> {label ?? kind[0].toUpperCase() + kind.slice(1)}
    </button>
  );
}

/** Yes/no confirmation for a permanent action. */
export function ConfirmModal({ open, title, children, confirmLabel = 'Delete', onClose, onConfirm }: { open: boolean; title: string; children: ReactNode; confirmLabel?: string; onClose: () => void; onConfirm: () => Promise<unknown> | void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="danger"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-2 text-sm text-ink-muted">{children}</div>
    </Modal>
  );
}
