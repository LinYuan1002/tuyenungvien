import { fetchApplications } from "@/lib/dashboard/queries";
import {
  EmptyState,
  ErrorState,
  PageHeader,
  StatusBadge,
} from "@/components/shared/data-states";

export const dynamic = "force-dynamic";

export default async function ApplicationsPage() {
  const result = await fetchApplications();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Applications"
        description="Theo dõi tiến trình ghép ứng viên ↔ đơn tuyển, phỏng vấn, Naitei và hồ sơ COE/Visa."
      />

      {result.status === "error" && (
        <ErrorState
          code={result.code}
          message={result.message}
          hint={result.hint}
        />
      )}

      {result.status === "empty" && (
        <EmptyState
          title="Chưa có hồ sơ ứng tuyển nào"
          description="Chưa có bản ghi ghép nối trong bảng applications trên Supabase."
        />
      )}

      {result.status === "success" && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
                <tr>
                  <th className="px-5 py-3">Ứng viên</th>
                  <th className="px-5 py-3">Đơn tuyển</th>
                  <th className="px-5 py-3">Giai đoạn</th>
                  <th className="px-5 py-3">AI Match</th>
                  <th className="px-5 py-3">Lịch phỏng vấn</th>
                  <th className="px-5 py-3">Ngày Naitei</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {result.data.map((app) => (
                  <tr key={app.id} className="hover:bg-slate-50/80">
                    <td className="px-5 py-3.5">
                      <p className="font-semibold text-slate-900">
                        {app.candidates?.full_name ?? app.candidate_id.slice(0, 8)}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {app.candidates?.candidate_code ?? "—"} ·{" "}
                        {app.candidates?.jlpt_level ?? "—"}
                      </p>
                    </td>
                    <td className="px-5 py-3.5">
                      <p className="font-medium text-slate-800">
                        {app.job_orders?.title ?? app.job_order_id.slice(0, 8)}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {app.job_orders?.company_name ?? "—"}
                      </p>
                    </td>
                    <td className="px-5 py-3.5">
                      <StatusBadge value={app.stage} />
                    </td>
                    <td className="px-5 py-3.5 font-semibold text-teal-700">
                      {app.ai_match_score !== null ? `${app.ai_match_score}%` : "—"}
                    </td>
                    <td className="px-5 py-3.5 text-slate-600">
                      {app.interview_scheduled_at
                        ? new Date(app.interview_scheduled_at).toLocaleString("vi-VN")
                        : "—"}
                    </td>
                    <td className="px-5 py-3.5 text-slate-600">
                      {app.naitei_date ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
