import { PageHeader } from "@/components/shared/data-states";
import { ConsultantInboxClient } from "@/components/inbox/consultant-inbox-client";

export const dynamic = "force-dynamic";

export default function ConsultantInboxPage() {
  return (
    <div className="space-y-5">
      <PageHeader
        title="Ban Chuyên Viên Tư Vấn & CSKH"
        description="Hộp thư kiểu Messenger đa ngôn ngữ 2 chiều (Indonesia / Nhật / Việt / Anh): đọc bản dịch Tiếng Việt tức thì, gõ Tiếng Việt tự chuyển sang ngôn ngữ ứng viên, và bật chế độ AI trực thay khi bạn bận."
      />
      <ConsultantInboxClient />
    </div>
  );
}
