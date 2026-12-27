import { AlertTriangle, Inbox, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { PIPELINE_STAGES } from "@/lib/utils/tokutei";

/**
 * Vietnamese labels for raw status/keys passed to `StatusBadge`, so pages
 * never render mixed-language badges like `rirekisho` / `pending` / `approved`.
 */
const STATUS_LABELS_VI: Readonly<Record<string, string>> = {
  ...Object.fromEntries(PIPELINE_STAGES.map((s) => [s.key, s.labelVi])),
  pending: "Chờ duyệt",
  approved: "Đã duyệt",
  cancelled: "Đã hủy",
  open: "Đang mở",
  paused: "Tạm dừng",
  filled: "Đã tuyển đủ",
  closed: "Đã đóng",
  draft: "Bản nháp",
  active: "Đang hoạt động",
  inactive: "Tạm ẩn",
  connected: "Đã kết nối",
  disconnected: "Chưa kết nối",
};

export function LoadingState({ label = "Đang tải dữ liệu thực tế từ Supabase..." }: { label?: string }) {
  return (
    <div className="space-y-6" aria-busy="true" aria-label={label}>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="surface-card p-5"
          >
            <div className="skeleton-shimmer h-3 w-24 rounded" />
            <div className="skeleton-shimmer mt-4 h-8 w-16 rounded-lg" />
            <div className="skeleton-shimmer mt-3 h-3 w-32 rounded" />
          </div>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="surface-card skeleton-shimmer h-64 lg:col-span-2" />
        <div className="surface-card skeleton-shimmer h-64" />
      </div>
      <div className="surface-card skeleton-shimmer h-56" />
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
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#cfc7b7] bg-white/85 px-6 py-14 text-center shadow-xs">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#12211e] text-[#e2ac41] shadow-sm">
        <Inbox className="h-6 w-6" />
      </div>
      <h3 className="font-heading mt-5 text-base font-bold text-[#17211e]">
        {title}
      </h3>
      <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-[#6e7269]">
        {description}
      </p>
      {action ? <div className="mt-6">{action}</div> : null}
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
      className="rounded-2xl border border-rose-200 bg-rose-50/80 p-5 text-rose-950 shadow-xs"
    >
      <div className="flex items-start gap-3.5">
        <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-700">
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
  open: "bg-[#eaf5f2] text-[#0b5048] ring-[#a8d7cd]",
  approved: "bg-[#ecf7f1] text-[#145a41] ring-[#a7dcc1]",
  onboarded: "bg-[#ecf7f1] text-[#145a41] ring-[#a7dcc1]",
  naitei: "bg-[#eaf5f2] text-[#0b5048] ring-[#a8d7cd]",
  interview: "bg-[#eef5f8] text-[#215067] ring-[#b6d7e5]",
  coe_visa: "bg-[#f0eff7] text-[#3c395e] ring-[#c5c3e2]",
  pending: "bg-[#fdf8ec] text-[#82560d] ring-[#f3dca6]",
  screening: "bg-[#eaf5f2] text-[#0e665b] ring-[#a8d7cd]",
  rirekisho: "bg-[#f0ece3] text-[#3d4641] ring-[#e3dcd0]",
  sourcing: "bg-[#f0ece3] text-[#3d4641] ring-[#e3dcd0]",
  rejected: "bg-[#fdf3f1] text-[#842d22] ring-[#f4c8c0]",
  closed: "bg-[#f0ece3] text-[#6e7269] ring-[#e3dcd0]",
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
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset",
        style
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-80" />
      {label ?? STATUS_LABELS_VI[value] ?? value}
    </span>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  eyebrow = "Recruitment OS · Tokutei Ginou",
}: {
  title: string;
  description: string;
  actions?: React.ReactNode;
  eyebrow?: string;
}) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <div className="eyebrow">
          <span className="h-px w-6 bg-[#c98d1f]" />
          {eyebrow}
        </div>
        <h1 className="font-heading mt-2.5 text-[26px] leading-tight font-extrabold tracking-[-0.03em] text-[#17211e] sm:text-[30px]">
          {title}
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#5f6762]">
          {description}
        </p>
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}
