import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import { Button } from '../components/ui/Button.jsx';

export const useAdminT = () => useTranslation('admin');

/** "snake_case" → "Snake case" when there is no explicit label. */
export const humanize = (s) =>
  String(s)
    .replace(/_/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());

// Also used as a table cell formatter, which passes (value, row): only a numeric 2nd argument counts.
export const fmtNum = (n, digits) =>
  n == null || Number.isNaN(Number(n))
    ? '—'
    : Number(n).toLocaleString(undefined, { maximumFractionDigits: typeof digits === 'number' ? digits : 0 });
export const fmtUsd = (n) =>
  n == null ? '—' : `$${Number(n).toLocaleString(undefined, { maximumFractionDigits: 4 })}`;
export const fmtDate = (d) => (d ? new Date(d).toLocaleString() : '—');
export const fmtDay = (d) => (d ? new Date(d).toLocaleDateString() : '—');

export const inputCls =
  'w-full rounded-lg border border-line bg-card px-2.5 py-2 text-sm disabled:opacity-60 focus:border-brand-600';

export function Panel({ title, description, actions, children, className = '' }) {
  return (
    <section
      className={`rounded-2xl bg-card p-4 shadow-card dark:shadow-none dark:ring-1 dark:ring-line ${className}`}
    >
      {(title || actions) && (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            {title && <h2 className="font-semibold">{title}</h2>}
            {description && <p className="text-sm text-muted">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, sub, tone }) {
  const toneCls = tone === 'warn' ? 'border-amber-300 dark:border-amber-800' : 'border-line';
  return (
    <div className={`rounded-xl border bg-card p-3 ${toneCls}`}>
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="mt-1 text-xl font-bold tabular-nums">{value}</p>
      {sub && <p className="text-xs text-muted">{sub}</p>}
    </div>
  );
}

export function Pager({ page, pageSize, total, onPage }) {
  const { t } = useAdminT();
  const pages = Math.max(1, Math.ceil((total ?? 0) / pageSize));
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
      <span className="text-muted">{t('common.page', { page, pages, total: total ?? 0 })}</span>
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden /> {t('common.prev')}
        </Button>
        <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          {t('common.next')} <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
        </Button>
      </div>
    </div>
  );
}

/** Client-side CSV of the given rows (values JSON-encoded when they are objects). */
export function toCsv(rows, columns) {
  const cell = (v) => {
    const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    // Neutralise spreadsheet formulas (CSV injection) and quote every cell.
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  return [columns.map(cell).join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))].join(
    '\r\n',
  );
}

export function CsvButton({ getRows, columns, name }) {
  const { t } = useAdminT();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="secondary"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const rows = await getRows();
          const blob = new Blob([`\ufeff${toCsv(rows, columns)}`], { type: 'text/csv;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`;
          a.click();
          URL.revokeObjectURL(url);
        } finally {
          setBusy(false);
        }
      }}
    >
      <Download className="size-4" aria-hidden /> {t('common.exportCsv')}
    </Button>
  );
}

/** Wide dialog for admin forms (native <dialog>: focus trap + Esc). */
export function Dialog({ title, onClose, children, wide = true }) {
  const ref = useRef(null);
  const titleId = useId();
  const { t } = useAdminT();
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) {
      if (typeof d.showModal === 'function') d.showModal();
      else d.setAttribute('open', '');
    }
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={onClose}
      aria-labelledby={titleId}
      className={`m-auto max-h-[90vh] overflow-y-auto rounded-2xl bg-card p-0 text-ink shadow-menu dark:ring-1 dark:ring-line backdrop:bg-black/50`}
      style={{ width: `min(96vw, ${wide ? '44rem' : '28rem'})` }}
    >
      <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-line bg-card p-4">
        <h2 id={titleId} className="text-lg font-semibold">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 hover:bg-subtle"
          aria-label={t('common.close')}
        >
          <X className="size-5" />
        </button>
      </div>
      <div className="p-4">{children}</div>
    </dialog>
  );
}

export function ErrorText({ error }) {
  if (!error) return null;
  const issues = Array.isArray(error.details?.details) ? error.details.details : null;
  return (
    <div role="alert" className="text-sm text-red-700 dark:text-red-300">
      <p>{error.message}</p>
      {issues && (
        <ul className="list-disc ps-5">
          {issues.slice(0, 5).map((i, k) => (
            <li key={k}>
              {(i.path ?? []).join('.')}: {i.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Charts. One series → one colour (brand-600, validated for light and dark surfaces), no legend.
// Thin bars with 4 px rounded data-ends, 2 px gaps, a hover/focus tooltip per bar and a table view.
// ---------------------------------------------------------------------------
const BAR = 'var(--color-brand-600)';

export function BarChart({ data, valueKey, labelKey, format = fmtNum, label, height = 160 }) {
  const [hover, setHover] = useState(null);
  const [asTable, setAsTable] = useState(false);
  const max = Math.max(1, ...data.map((d) => Number(d[valueKey]) || 0));
  const w = 100 / Math.max(1, data.length);
  if (asTable) {
    return (
      <div>
        <ChartToggle asTable onToggle={() => setAsTable(false)} />
        <SimpleTable rows={data} columns={[labelKey, valueKey]} format={{ [valueKey]: format }} />
      </div>
    );
  }
  return (
    <div>
      <ChartToggle onToggle={() => setAsTable(true)} />
      <div className="relative" dir="ltr" style={{ height }} role="img" aria-label={label}>
        <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="size-full" aria-hidden>
          <line
            x1="0"
            x2="100"
            y1={height - 0.5}
            y2={height - 0.5}
            stroke="var(--color-line)"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
          {data.map((d, i) => {
            const v = Number(d[valueKey]) || 0;
            const h = (v / max) * (height - 8);
            return (
              <rect
                key={i}
                x={i * w + Math.min(0.6, w * 0.1)}
                width={Math.max(0.2, w - Math.min(1.2, w * 0.2))}
                y={height - 1 - h}
                height={Math.max(v > 0 ? 1 : 0, h)}
                rx="0.6"
                fill={BAR}
                opacity={hover == null || hover === i ? 1 : 0.55}
              />
            );
          })}
        </svg>
        {/* Hit targets: full-height columns, bigger than the marks, keyboard focusable. */}
        <div className="absolute inset-0 flex">
          {data.map((d, i) => (
            <button
              key={i}
              type="button"
              className="h-full flex-1 focus:outline-none focus-visible:bg-brand-600/10"
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              aria-label={`${d[labelKey]}: ${format(d[valueKey])}`}
            />
          ))}
        </div>
        {hover != null && (
          <div
            className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-lg border border-line bg-card px-2 py-1 text-xs shadow"
            style={{ left: `${Math.min(90, Math.max(10, (hover + 0.5) * w))}%` }}
          >
            <p className="font-medium">{data[hover][labelKey]}</p>
            <p className="tabular-nums">{format(data[hover][valueKey])}</p>
          </div>
        )}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-muted">
        <span>{data[0]?.[labelKey]}</span>
        <span>{data.at(-1)?.[labelKey]}</span>
      </div>
    </div>
  );
}

function ChartToggle({ asTable, onToggle }) {
  const { t } = useAdminT();
  return (
    <div className="mb-1 flex justify-end">
      <button
        type="button"
        onClick={onToggle}
        className="text-xs font-medium text-brand-700 underline dark:text-brand-200"
      >
        {asTable ? t('common.showChart') : t('common.showTable')}
      </button>
    </div>
  );
}

/** Horizontal bars for a ranked list: label + value always printed (identity never colour-only). */
export function HBarList({ data, valueKey = 'count', labelKey = 'key', format = fmtNum, renderLabel }) {
  const { t } = useAdminT();
  const max = Math.max(1, ...data.map((d) => Number(d[valueKey]) || 0));
  if (!data.length) return <p className="text-sm text-muted">{t('common.empty')}</p>;
  return (
    <ul className="space-y-1.5">
      {data.map((d, i) => {
        const v = Number(d[valueKey]) || 0;
        return (
          <li
            key={i}
            className="text-sm"
            title={`${renderLabel ? renderLabel(d) : d[labelKey]}: ${format(v)}`}
          >
            <div className="flex justify-between gap-2">
              <span className="truncate">{renderLabel ? renderLabel(d) : d[labelKey]}</span>
              <span className="tabular-nums text-muted">{format(v)}</span>
            </div>
            <div className="mt-0.5 h-1.5 rounded-full bg-subtle">
              <div className="h-1.5 rounded-full" style={{ width: `${(v / max) * 100}%`, background: BAR }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function SimpleTable({ rows, columns, labels = {}, format = {}, onRow, empty }) {
  const { t } = useAdminT();
  if (!rows?.length) return <p className="text-sm text-muted">{empty ?? t('common.empty')}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line text-start text-xs text-muted">
            {columns.map((c) => (
              <th key={c} scope="col" className="px-2 py-1.5 text-start font-medium">
                {labels[c] ?? humanize(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr
              key={r.id ?? r._id ?? i}
              className={`border-b border-line/60 ${onRow ? 'cursor-pointer hover:bg-subtle focus-visible:bg-subtle' : ''}`}
              onClick={onRow ? () => onRow(r) : undefined}
              // Keyboard users open a row with Tab + Enter/Space.
              tabIndex={onRow ? 0 : undefined}
              onKeyDown={
                onRow
                  ? (e) => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        onRow(r);
                      }
                    }
                  : undefined
              }
            >
              {columns.map((c) => (
                <td key={c} className="max-w-[18rem] truncate px-2 py-1.5">
                  {format[c]
                    ? format[c](r[c], r)
                    : r[c] == null
                      ? '—'
                      : typeof r[c] === 'object'
                        ? JSON.stringify(r[c])
                        : String(r[c])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Tabs({ tabs, value, onChange, label }) {
  return (
    <div role="tablist" aria-label={label} className="-mx-1 mb-3 flex gap-1 overflow-x-auto px-1 pb-1">
      {tabs.map(([k, text]) => (
        <button
          key={k}
          role="tab"
          aria-selected={value === k}
          onClick={() => onChange(k)}
          className={`min-h-9 shrink-0 rounded-full px-3 text-sm font-semibold ${
            value === k ? 'bg-brand-700 text-white' : 'bg-subtle hover:bg-line'
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
