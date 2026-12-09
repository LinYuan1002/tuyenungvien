import { PageHeader } from "@/components/shared/data-states";
import { ConsultantInboxClient } from "@/components/inbox/consultant-inbox-client";

export const dynamic = "force-dynamic";

export default function ConsultantInboxPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Consultant Inbox"
        description="Hộp thư tư vấn đa ngôn ngữ 2 chiều (Indonesia / Nhật / Việt / Anh) — đọc tiếng Việt, soạn tiếng Việt, AI tự dịch và duyệt gửi an toàn."
      />
      <ConsultantInboxClient />
    </div>
  );
}
