import { getIntegrationStatus } from "@/lib/env";

function StatusPill({ label, active }: { label: string; active: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700">
      <span
        className={`h-2 w-2 rounded-full ${
          active ? "bg-emerald-500" : "bg-amber-400"
        }`}
      />
      {label}
    </span>
  );
}

export function Topbar() {
  const status = getIntegrationStatus();

  return (
    <header className="flex h-16 items-center justify-between border-b border-slate-200 bg-white px-6">
      <div>
        <h1 className="text-sm font-semibold text-slate-900">
          Trung tâm Điều hành Tuyển dụng Tokutei
        </h1>
        <p className="text-xs text-slate-500">
          AI Operating System · Quản trị ứng viên, đơn tuyển &amp; hồ sơ COE/Visa
        </p>
      </div>

      <div className="flex items-center gap-2">
        <StatusPill label="Supabase" active={status.supabase} />
        <StatusPill label="Gemini AI" active={status.gemini} />
        <StatusPill label="n8n" active={status.n8n} />
      </div>
    </header>
  );
}
