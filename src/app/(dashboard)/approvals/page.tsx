import { fetchApprovals } from "@/lib/dashboard/queries";
import {
  EmptyState,
  ErrorState,
  PageHeader,
  StatusBadge,
} from "@/components/shared/data-states";

export const dynamic = "force-dynamic";

export default async function ApprovalsPage() {
  const result = await fetchApprovals();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Approval Center"
        description="Trung tâm phê duyệt Human-in-the-Loop cho Rirekisho, gửi hồ sơ doanh nghiệp Nhật, Naitei và nộp COE."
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
          title="Không có yêu cầu phê duyệt nào"
          description="Mọi yêu cầu duyệt từ Recruiter, Document Specialist hoặc đề xuất từ AI Agent sẽ xuất hiện tại đây."
        />
      )}

      {result.status === "success" && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
                <tr>
                  <th className="px-5 py-3">Loại phê duyệt</th>
                  <th className="px-5 py-3">Đối tượng</th>
                  <th className="px-5 py-3">Ghi chú đề xuất</th>
                  <th className="px-5 py-3">Trạng thái</th>
                  <th className="px-5 py-3">Thời gian tạo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {result.data.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/80">
                    <td className="px-5 py-3.5 font-semibold text-slate-900">
                      {item.approval_type}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-[11px] text-slate-500">
                      {item.entity_type} · {item.entity_id.slice(0, 8)}
                    </td>
                    <td className="max-w-md px-5 py-3.5 text-slate-600">
                      {item.request_notes ?? "—"}
                    </td>
                    <td className="px-5 py-3.5">
                      <StatusBadge value={item.status} />
                    </td>
                    <td className="px-5 py-3.5 text-slate-500">
                      {new Date(item.created_at).toLocaleString("vi-VN")}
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
