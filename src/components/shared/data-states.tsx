import { AlertTriangle, Inbox, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils/cn";

export function LoadingState({ label = "Đang tải dữ liệu thực tế từ Supabase..." }: { label?: string }) {
  return (
    <div className="space-y-6" aria-busy="true" aria-label={label}>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="rounded-xl border border-slate-200 bg-white p-5"
          >
            <div className="h-3 w-24 animate-pulse rounded bg-slate-200" />
            <div className="mt-3 h-7 w-16 animate-pulse rounded bg-slate-200" />
            <div className="mt-2 h-3 w-32 animate-pulse rounded bg-slate-100" />
          </div>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white lg:col-span-2" />
        <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white" />
      </div>
      <div className="h-56 animate-pulse rounded-xl border border-slate-200 bg-white" />
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-teal-50 text-teal-600">
        <Inbox className="h-6 w-6" />
      </div>
      <h3 className="mt-4 text-sm font-semibold text-slate-900">{title}</h3>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500">
        {description}
      </p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  code,
  message,
  hint,
  onRetry,
}: {
  code?: string;
  message: string;
  hint?: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-rose-200 bg-rose-50/70 p-5 text-rose-950"
    >
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rose-100 text-rose-600">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-rose-900">
              Không thể tải dữ liệu từ Supabase
            </h3>
            {code ? (
              <span className="rounded bg-rose-100 px-2 py-0.5 font-mono text-[11px] font-medium text-rose-700">
                {code}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-rose-800">{message}</p>
          {hint ? (
            <p className="mt-1.5 text-xs text-rose-700/90">Gợi ý: {hint}</p>
          ) : null}
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-rose-800 shadow-xs ring-1 ring-rose-200 transition-colors hover:bg-rose-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Thử tải lại
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const BADGE_STYLES: Record<string, string> = {
  open: "bg-teal-50 text-teal-700 ring-teal-200",
  approved: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  onboarded: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  naitei: "bg-teal-50 text-teal-700 ring-teal-200",
  interview: "bg-sky-50 text-sky-700 ring-sky-200",
  coe_visa: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  pending: "bg-amber-50 text-amber-700 ring-amber-200",
  screening: "bg-cyan-50 text-cyan-700 ring-cyan-200",
  rirekisho: "bg-slate-100 text-slate-700 ring-slate-200",
  sourcing: "bg-slate-100 text-slate-700 ring-slate-200",
  rejected: "bg-rose-50 text-rose-700 ring-rose-200",
  closed: "bg-slate-100 text-slate-500 ring-slate-200",
};

export function StatusBadge({
  value,
  label,
}: {
  value: string;
  label?: string;
}) {
  const style =
    BADGE_STYLES[value] ?? "bg-slate-100 text-slate-700 ring-slate-200";
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1 ring-inset",
        style
      )}
    >
      {label ?? value}
    </span>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900">
          {title}
        </h1>
        <p className="mt-0.5 text-sm text-slate-500">{description}</p>
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}
