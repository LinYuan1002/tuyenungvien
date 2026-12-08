import { fetchOverviewMetrics } from "@/lib/dashboard/queries";
import {
  EmptyState,
  ErrorState,
  PageHeader,
} from "@/components/shared/data-states";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage() {
  const result = await fetchOverviewMetrics();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        description="Phân tích phễu chuyển đổi và phân bổ nguồn ứng viên Tokutei từ dữ liệu thực tế trên Supabase."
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
          title="Chưa đủ dữ liệu để tổng hợp biểu đồ"
          description="Khi có ứng viên và hồ sơ ứng tuyển trong Supabase, các chỉ số chuyển đổi và biểu đồ phân bổ ngành sẽ tự động cập nhật."
        />
      )}

      {result.status === "success" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
            <h2 className="text-sm font-semibold text-slate-900">
              Tỷ trọng từng giai đoạn Pipeline
            </h2>
            <p className="text-xs text-slate-500">
              Tổng số {result.data.totals.candidates} ứng viên đang theo dõi
            </p>
            <div className="mt-5 space-y-3">
              {result.data.pipelineBreakdown.map((stage) => {
                const pct =
                  result.data.totals.candidates > 0
                    ? Math.round(
                        (stage.count / result.data.totals.candidates) * 100
                      )
                    : 0;
                return (
                  <div key={stage.key} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700">
                        {stage.labelVi}{" "}
                        <span className="text-slate-400">({stage.labelJa})</span>
                      </span>
                      <span className="font-semibold text-teal-700">
                        {stage.count} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-teal-600"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
            <h2 className="text-sm font-semibold text-slate-900">
              Tỷ trọng theo ngành Tokutei Ginou
            </h2>
            <p className="text-xs text-slate-500">
              Thống kê dựa trên trường <code>tokutei_sector</code> thực tế
            </p>
            <div className="mt-5 space-y-3">
              {result.data.sectorBreakdown.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-400">
                  Chưa có dữ liệu ngành nghề.
                </p>
              ) : (
                result.data.sectorBreakdown.map((sector) => {
                  const pct =
                    result.data.totals.candidates > 0
                      ? Math.round(
                          (sector.count / result.data.totals.candidates) * 100
                        )
                      : 0;
                  return (
                    <div key={sector.code} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-700">
                          {sector.nameVi}
                        </span>
                        <span className="font-semibold text-slate-800">
                          {sector.count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-teal-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
