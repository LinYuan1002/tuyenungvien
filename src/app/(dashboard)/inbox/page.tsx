import { PageHeader } from "@/components/shared/data-states";
import {
  ConsultantInboxClient,
  type InboxInitialData,
} from "@/components/inbox/consultant-inbox-client";
import { requirePermission } from "@/lib/auth/session";
import { loadInboxThreads } from "@/modules/omnichannel/inbox-queries";

export const dynamic = "force-dynamic";

export default async function ConsultantInboxPage() {
  // Server-render the thread list (and candidate picker) so the first paint has
  // real conversations instead of empty -> fetch -> fill. Polling stays client-side.
  let initialData: InboxInitialData | undefined;
  try {
    const ctx = await requirePermission("conversations:write");
    const { threads, candidates } = await loadInboxThreads(ctx.supabase);
    initialData = { role: ctx.role, threads, candidates };
  } catch {
    // Fall back to the existing client fetch (e.g. role without inbox access
    // or transient DB error) instead of crashing the page.
    initialData = undefined;
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Ban Chuyên Viên Tư Vấn & CSKH"
        description="Hộp thư kiểu Messenger đa ngôn ngữ 2 chiều cho ứng viên Indonesia (Bahasa Indonesia / English / Nhật / Việt): đọc bản dịch Tiếng Việt tức thì, gõ Tiếng Việt tự chuyển sang ngôn ngữ ứng viên, và bật chế độ AI trực thay khi bạn bận."
      />
      <ConsultantInboxClient initialData={initialData} />
    </div>
  );
}
