import { fetchJobOrders } from "@/lib/dashboard/queries";
import {
  EmptyState,
  ErrorState,
  PageHeader,
  StatusBadge,
} from "@/components/shared/data-states";

export const dynamic = "force-dynamic";

export default async function JobOrdersPage() {
  const result = await fetchJobOrders();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Job Orders"
        description="Danh sách đơn tuyển dụng Tokutei (求人票 — Kyujinhyo) đồng bộ từ bảng job_orders."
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
          title="Chưa có đơn tuyển dụng nào"
          description="Chưa có bản ghi trong bảng job_orders trên Supabase. Thêm đơn tuyển mới hoặc chạy seed ở môi trường dev."
        />
      )}

      {result.status === "success" && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
                <tr>
                  <th className="px-5 py-3">Mã đơn</th>
                  <th className="px-5 py-3">Vị trí &amp; Doanh nghiệp</th>
                  <th className="px-5 py-3">Ngành</th>
                  <th className="px-5 py-3">Khu vực</th>
                  <th className="px-5 py-3">Yêu cầu</th>
                  <th className="px-5 py-3 text-right">Lương cơ bản (JPY)</th>
                  <th className="px-5 py-3">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {result.data.map((job) => (
                  <tr key={job.id} className="hover:bg-slate-50/80">
                    <td className="px-5 py-3.5 font-mono text-[11px] text-slate-500">
                      {job.order_code}
                    </td>
                    <td className="px-5 py-3.5">
                      <p className="font-semibold text-slate-900">{job.title}</p>
                      <p className="text-[11px] text-slate-500">
                        {job.company_name}
                      </p>
                    </td>
                    <td className="px-5 py-3.5 text-slate-600">
                      {job.tokutei_sector}
                    </td>
                    <td className="px-5 py-3.5 text-slate-600">
                      {job.prefecture}
                    </td>
                    <td className="px-5 py-3.5 text-slate-700">
                      {job.required_jlpt} · {job.headcount} người
                    </td>
                    <td className="px-5 py-3.5 text-right font-semibold text-slate-900">
                      {job.base_salary_jpy
                        ? `¥${job.base_salary_jpy.toLocaleString("en-US")}`
                        : "—"}
                    </td>
                    <td className="px-5 py-3.5">
                      <StatusBadge value={job.status} />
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
