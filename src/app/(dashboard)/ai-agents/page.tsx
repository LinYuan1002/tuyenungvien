import { env, getIntegrationStatus } from "@/lib/env";
import { PageHeader, StatusBadge } from "@/components/shared/data-states";
import { ConnectionTester } from "@/components/dashboard/connection-tester";
import { CommunicationChat } from "@/components/ai/communication-chat";

export default function AiAgentsPage() {
  const integrations = getIntegrationStatus();

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Agents — Communication AI"
        description="Tư vấn ứng viên Tokutei Indonesia đa ngôn ngữ (Bahasa Indonesia · English · Nhật · Việt) dựa trên Knowledge Base, có cơ chế chuyển người thật, tiếp quản hội thoại và đánh giá chất lượng."
      />

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Google Gemini Interactions API
              </h2>
              <StatusBadge
                value={integrations.gemini ? "open" : "pending"}
                label={integrations.gemini ? "Đã cấu hình key" : "Chưa có key"}
              />
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Model mặc định:{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-teal-700">
                {env.GEMINI_MODEL}
              </code>{" "}
              · Giới hạn output: <code>2048 tokens</code> · Thinking:{" "}
              <code>low</code> · Temperature: <code>0.2</code> (chống bịa dữ liệu)
            </p>
          </div>

          <ConnectionTester
            endpoint="/api/ai/test"
            label="Kiểm tra kết nối Gemini"
          />
        </div>
      </section>

      <CommunicationChat />
    </div>
  );
}
