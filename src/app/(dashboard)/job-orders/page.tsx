import { fetchJobOrders } from "@/lib/dashboard/queries";
import { requireAuth } from "@/lib/auth/session";
import { ErrorState, PageHeader } from "@/components/shared/data-states";
import { JobOrdersClient } from "@/components/job-orders/job-orders-client";

export const dynamic = "force-dynamic";

export default async function JobOrdersPage() {
  const [result, authCtx] = await Promise.all([
    fetchJobOrders(),
    requireAuth().catch(() => null),
  ]);

  const canManage =
    authCtx?.role === "SUPER_ADMIN" || authCtx?.role === "ADMIN";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Job Orders"
        description="Danh sách đơn tuyển dụng Tokutei (求人票 — Kyujinhyo) đồng bộ từ bảng job_orders."
      />

      {result.status === "error" ? (
        <ErrorState
          code={result.code}
          message={result.message}
          hint={result.hint}
        />
      ) : (
        <JobOrdersClient
          initialJobOrders={result.data}
          canManage={canManage}
        />
      )}
    </div>
  );
}
