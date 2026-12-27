import { PageHeader } from "@/components/shared/data-states";
import {
  ApprovalCenterClient,
  type ApprovalInitialData,
} from "@/components/approvals/approval-center-client";
import { requirePermission } from "@/lib/auth/session";
import { listApprovalsWithRevisions } from "@/modules/approvals/engine";

export const dynamic = "force-dynamic";

export default async function ApprovalsPage() {
  // Prefetch the default "Chờ duyệt" queue on the server for immediate first paint.
  let initialData: ApprovalInitialData | undefined;
  try {
    const ctx = await requirePermission("approvals:read");
    const items = await listApprovalsWithRevisions(ctx, {
      status: "pending",
      limit: 50,
    });
    initialData = { role: ctx.role, items };
  } catch {
    // Fall back to the existing client fetch (e.g. VIEWER lacks approvals:read).
    initialData = undefined;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Approval Center"
        description="Trung tâm phê duyệt Approval-First gắn mã băm SHA-256 cho bản nháp AI đa ngôn ngữ, cập nhật hồ sơ ứng viên, Rirekisho, Naitei và COE."
      />
      <ApprovalCenterClient initialData={initialData} />
    </div>
  );
}
