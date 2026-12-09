import { PageHeader } from "@/components/shared/data-states";
import { ApprovalCenterClient } from "@/components/approvals/approval-center-client";

export const dynamic = "force-dynamic";

export default function ApprovalsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Approval Center"
        description="Trung tâm phê duyệt Approval-First gắn mã băm SHA-256 cho bản nháp AI đa ngôn ngữ, cập nhật hồ sơ ứng viên, Rirekisho, Naitei và COE."
      />
      <ApprovalCenterClient />
    </div>
  );
}
