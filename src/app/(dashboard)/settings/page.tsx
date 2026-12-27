import { env, getIntegrationStatus } from "@/lib/env";
import { PageHeader, StatusBadge } from "@/components/shared/data-states";
import { ConnectionTester } from "@/components/dashboard/connection-tester";
import { ChannelConnectionsPanel } from "@/components/settings/channel-connections-panel";
import { WhatsAppWebPanel } from "@/components/settings/whatsapp-web-panel";
import { UserAiKeysPanel } from "@/components/settings/user-ai-keys-panel";
import { UserAiProfilePanel } from "@/components/settings/user-ai-profile-panel";

const RBAC_MATRIX = [
  { role: "SUPER_ADMIN", scope: "Toàn quyền hệ thống, gán/thu hồi vai trò profiles.role, cấu hình kênh, duyệt mọi approval" },
  { role: "ADMIN", scope: "Quản trị tuyển dụng, bật/tắt kênh mạng xã hội, duyệt mọi loại approval (trừ đổi role admin/super_admin)" },
  { role: "RECRUITER", scope: "Đọc/ghi ứng viên phụ trách & intake pool, tạo yêu cầu duyệt, xem hội thoại" },
  { role: "CONSULTANT", scope: "Tư vấn ứng viên đa ngôn ngữ trong Inbox, duyệt outbound_reply mức rủi ro low/medium trong phạm vi ứng viên" },
  { role: "DOCUMENT_STAFF", scope: "Quản lý & xác minh giấy tờ hồ sơ COE/Visa của ứng viên trong phạm vi phụ trách" },
  { role: "VIEWER", scope: "Chỉ đọc danh mục non-PII (Job Orders, Knowledge Base đã duyệt); bị chặn đọc PII ứng viên & tin nhắn" },
] as const;

export default function SettingsPage() {
  const integrations = getIntegrationStatus();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Cấu hình hạ tầng, kết nối WhatsApp (QR như WhatsApp Web hoặc Cloud API chính thức), mạng xã hội chính thức (Meta / Zalo OA) và ma trận phân quyền 6 vai trò."
      />

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              Kết nối Supabase
            </h2>
            <StatusBadge
              value={integrations.supabase ? "open" : "pending"}
              label={integrations.supabase ? "Đã cấu hình" : "Chưa cấu hình"}
            />
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Môi trường hiện tại:{" "}
            <strong className="text-slate-800">{env.NODE_ENV}</strong> ·
            Publishable Key cho frontend/SSR, Secret Key chỉ chạy server-side.
          </p>
          <div className="mt-4">
            <ConnectionTester
              endpoint="/api/supabase/test"
              label="Kiểm tra kết nối Supabase"
            />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              Kết nối Google Gemini API
            </h2>
            <StatusBadge
              value={integrations.gemini ? "open" : "pending"}
              label={integrations.gemini ? "Đã cấu hình" : "Chưa cấu hình"}
            />
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Model mặc định:{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-teal-700">
              {env.GEMINI_MODEL}
            </code>{" "}
            · API key được khóa tuyệt đối ở phía server.
          </p>
          <div className="mt-4">
            <ConnectionTester
              endpoint="/api/ai/test"
              label="Kiểm tra kết nối Gemini"
            />
          </div>
        </div>
      </section>

      <UserAiKeysPanel />

      <UserAiProfilePanel />

      <WhatsAppWebPanel appUrl={env.NEXT_PUBLIC_APP_URL} />

      <ChannelConnectionsPanel appUrl={env.NEXT_PUBLIC_APP_URL} />

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">
            Ma trận phân quyền 6 vai trò chuẩn (Migration 0005 Revision 3)
          </h2>
          <p className="text-xs text-slate-500">
            Thực thi đồng bộ tại tầng PostgreSQL RLS & Triggers qua{" "}
            <code>202612080005_security_rls_grants.sql</code>
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
              <tr>
                <th className="px-5 py-3">Vai trò (Role)</th>
                <th className="px-5 py-3">Phạm vi quyền hạn</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {RBAC_MATRIX.map((row) => (
                <tr key={row.role}>
                  <td className="px-5 py-3 font-mono font-semibold text-teal-700">
                    {row.role}
                  </td>
                  <td className="px-5 py-3 text-slate-600">{row.scope}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
