import {
  AlertCircle,
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChevronDown,
  Clock,
  MoreHorizontal,
  X,
} from 'lucide-react';
import { type ReactNode, isValidElement, useEffect, useRef, useState } from 'react';

/**
 * Safely converts an icon prop (JSX element, function component, or Lucide forwardRef object)
 * into a valid ReactNode. Prevents React child object errors: {$$typeof, render}.
 */
export function renderSafeIcon(
  icon: ReactNode | any,
  fallbackClassName = 'w-4 h-4',
): ReactNode {
  if (!icon) return null;
  if (isValidElement(icon)) {
    return icon;
  }
  if (typeof icon === 'function') {
    const Component = icon;
    return <Component className={fallbackClassName} />;
  }
  if (typeof icon === 'object' && icon !== null && ('$$typeof' in icon || 'render' in icon)) {
    const Component = icon as React.ComponentType<{ className?: string }>;
    return <Component className={fallbackClassName} />;
  }
  if (typeof icon === 'string' || typeof icon === 'number') {
    return icon;
  }
  return null;
}

interface PageHeaderProps {
  title: string;
  subtitle?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
}

export function PageHeader({ title, subtitle, meta, actions }: PageHeaderProps) {
  return (
    <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-1">
      <div className="min-w-0">
        <div className="flex items-center gap-3">
          <h1 className="text-[22px] font-bold text-slate-900 tracking-tight leading-tight">
            {title}
          </h1>
          {meta}
        </div>
        {subtitle && (
          <div className="mt-1 text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-1">
            {subtitle}
          </div>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      )}
    </div>
  );
}

interface KpiMetricCardProps {
  label: string;
  value: ReactNode;
  icon?: ReactNode;
  detail?: ReactNode;
  accentTone?: 'neutral' | 'success' | 'warning' | 'danger' | 'brand' | 'accent';
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'brand' | 'accent';
}

export function KpiMetricCard({
  label,
  value,
  icon,
  detail,
  accentTone = 'neutral',
  tone,
}: KpiMetricCardProps) {
  const resolvedTone = tone || accentTone;
  const valueToneClass =
    resolvedTone === 'success'
      ? 'text-emerald-700'
      : resolvedTone === 'warning'
        ? 'text-amber-700'
        : resolvedTone === 'danger'
          ? 'text-red-700'
          : resolvedTone === 'brand' || resolvedTone === 'accent'
            ? 'text-blue-700'
            : 'text-slate-900';

  const renderedIcon = renderSafeIcon(icon, 'w-4 h-4');

  return (
    <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
        <span className="truncate">{label}</span>
        {renderedIcon && <span className="text-slate-400 shrink-0">{renderedIcon}</span>}
      </div>
      <div
        className={`mt-2.5 text-2xl font-bold font-mono tabular-nums tracking-tight ${valueToneClass}`}
      >
        {value}
      </div>
      {detail && (
        <div className="mt-2 text-xs text-slate-500 tabular-nums leading-snug">{detail}</div>
      )}
    </div>
  );
}

interface SegmentedOption<T extends string> {
  value?: T;
  id?: T;
  label: string;
  count?: number;
}

interface SegmentedControlProps<T extends string> {
  value: T;
  onChange: (next: T) => void;
  options: ReadonlyArray<SegmentedOption<T>>;
  ariaLabel?: string;
}

export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="inline-flex items-center p-1 rounded-lg bg-slate-100/90 border border-slate-200/80"
    >
      {options.map((opt) => {
        const val = (opt.value ?? opt.id) as T;
        const active = val === value;
        return (
          <button
            key={val}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(val)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
              active
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>{opt.label}</span>
            {opt.count !== undefined && (
              <span
                className={`font-mono tabular-nums text-[11px] ${
                  active ? 'text-slate-500' : 'text-slate-400'
                }`}
              >
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

type StatusTone = 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED' | 'WARNING' | 'INFO' | 'NEUTRAL' | 'HEALTHY';

interface StatusIndicatorProps {
  status: string;
  label?: string;
  tone?: StatusTone;
}

export function StatusIndicator({ status, label, tone }: StatusIndicatorProps) {
  const displayLabel = label || status;
  const normalized = (tone || status).toUpperCase();
  if (normalized === 'ACTIVE' || normalized === 'PAID' || normalized === 'CONNECTED' || normalized === 'HEALTHY') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>{displayLabel}</span>
      </span>
    );
  }
  if (normalized === 'SUSPENDED' || normalized === 'WARNING' || normalized === 'PENDING') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>{displayLabel}</span>
      </span>
    );
  }
  if (normalized === 'ARCHIVED') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 whitespace-nowrap">
        <Archive className="w-3.5 h-3.5 shrink-0" />
        <span>{displayLabel}</span>
      </span>
    );
  }
  if (normalized === 'ERROR' || normalized === 'OVERDUE' || normalized === 'FAILED') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700 whitespace-nowrap">
        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
        <span>{displayLabel}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 whitespace-nowrap">
      <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      <span>{displayLabel}</span>
    </span>
  );
}

export interface ActionMenuItem {
  label: string;
  onSelect: () => void;
  icon?: ReactNode;
  tone?: 'default' | 'warning' | 'danger' | 'success';
  dividerBefore?: boolean;
  disabled?: boolean;
}

interface ActionMenuProps {
  label?: string;
  items: ActionMenuItem[];
  compact?: boolean;
}

export function ActionMenu({ label = 'Manage', items, compact = false }: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEscape);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 whitespace-nowrap ${
          compact ? 'p-1.5' : 'px-3 py-1.5'
        }`}
      >
        {compact ? (
          <MoreHorizontal className="w-4 h-4 text-slate-500" />
        ) : (
          <>
            <span>{label}</span>
            <ChevronDown className={`w-3.5 h-3.5 text-slate-400 ${open ? 'rotate-180' : ''}`} />
          </>
        )}
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-1.5 w-52 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-40"
        >
          {items.map((item, idx) => {
            const toneClass =
              item.tone === 'danger'
                ? 'text-red-600 hover:bg-red-50'
                : item.tone === 'warning'
                  ? 'text-amber-700 hover:bg-amber-50'
                  : item.tone === 'success'
                    ? 'text-emerald-700 hover:bg-emerald-50'
                    : 'text-slate-700 hover:bg-slate-50';
            return (
              <div key={`${item.label}-${idx}`}>
                {item.dividerBefore && <div className="my-1 border-t border-slate-100" />}
                <button
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={() => {
                    setOpen(false);
                    item.onSelect();
                  }}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-left disabled:opacity-40 ${toneClass}`}
                >
                  {item.icon && (
                    <span className="shrink-0 opacity-80">
                      {renderSafeIcon(item.icon, 'w-4 h-4')}
                    </span>
                  )}
                  <span className="truncate">{item.label}</span>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface SkeletonCardsProps {
  count?: number;
  columnsClass?: string;
  heightClass?: string;
}

export function SkeletonCards({
  count = 4,
  columnsClass = 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4',
  heightClass = 'h-28',
}: SkeletonCardsProps) {
  return (
    <div className={`grid ${columnsClass} gap-4`} aria-busy="true" aria-label="Loading metrics">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className={`${heightClass} bg-white border border-slate-200/90 rounded-xl p-5 animate-pulse flex flex-col justify-between`}
        >
          <div className="flex items-center justify-between">
            <div className="h-3 w-24 bg-slate-200/80 rounded" />
            <div className="h-4 w-4 bg-slate-100 rounded" />
          </div>
          <div className="h-7 w-20 bg-slate-200/90 rounded" />
          <div className="h-3 w-32 bg-slate-100 rounded" />
        </div>
      ))}
    </div>
  );
}

interface SkeletonRowsProps {
  rows?: number;
  count?: number;
}

export function SkeletonRows({ rows, count = 5 }: SkeletonRowsProps) {
  const numRows = rows ?? count;
  return (
    <div
      className="bg-white border border-slate-200/90 rounded-xl divide-y divide-slate-100 overflow-hidden"
      aria-busy="true"
      aria-label="Loading records"
    >
      {Array.from({ length: numRows }).map((_, idx) => (
        <div key={idx} className="px-5 py-3.5 flex items-center justify-between gap-4 animate-pulse">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-8 h-8 rounded-lg bg-slate-100 shrink-0" />
            <div className="space-y-1.5 flex-1 max-w-sm">
              <div className="h-3.5 w-44 bg-slate-200/80 rounded" />
              <div className="h-3 w-28 bg-slate-100 rounded" />
            </div>
          </div>
          <div className="h-3 w-20 bg-slate-100 rounded shrink-0" />
        </div>
      ))}
    </div>
  );
}

interface EmptyStateProps {
  icon?: ReactNode | any;
  title: string;
  description: string;
  action?: ReactNode;
}

export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
  const renderedIcon = renderSafeIcon(icon, 'w-5 h-5');

  return (
    <div className="bg-white border border-slate-200/90 rounded-xl px-6 py-12 text-center">
      {renderedIcon && (
        <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto mb-3">
          {renderedIcon}
        </div>
      )}
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      <p className="mt-1.5 text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
        {description}
      </p>
      {action && <div className="mt-5 flex items-center justify-center gap-2">{action}</div>}
    </div>
  );
}

interface ModalFrameProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: ReactNode;
  footer?: ReactNode;
}

export function ModalFrame({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-lg',
  children,
  footer,
}: ModalFrameProps) {
  useEffect(() => {
    if (!open) return;
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidthClass} bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden`}
      >
        <div className="px-6 py-4 border-b border-slate-100 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900 truncate">{title}</h3>
            {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6">{children}</div>

        {footer && (
          <div className="px-6 py-3.5 bg-slate-50/70 border-t border-slate-100 flex items-center justify-end gap-2">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
