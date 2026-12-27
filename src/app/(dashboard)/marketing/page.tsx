import { fetchJobOrders } from "@/lib/dashboard/queries";
import { requireAuth } from "@/lib/auth/session";
import { getMarketingIntegrationFlags } from "@/modules/marketing/service";
import { PageHeader, ErrorState } from "@/components/shared/data-states";
import {
  MarketingStudioClient,
  type MarketingLogItem,
} from "@/components/marketing/marketing-studio-client";

export const dynamic = "force-dynamic";

export default async function MarketingPage() {
  const [jobsResult, authCtx] = await Promise.all([
    fetchJobOrders(),
    requireAuth().catch(() => null),
  ]);
  const integrations = await getMarketingIntegrationFlags(
    authCtx ? { supabase: authCtx.supabase, userId: authCtx.user.id } : undefined
  );

  const role = authCtx?.role ?? "VIEWER";
  const canGenerate = [
    "SUPER_ADMIN",
    "ADMIN",
    "RECRUITER",
    "CONSULTANT",
  ].includes(role);
  const canPublish = role === "SUPER_ADMIN" || role === "ADMIN";

  let recentLogs: MarketingLogItem[] = [];
  if (authCtx && canPublish) {
    const { data } = await authCtx.supabase
      .from("activities")
      .select("id, title, description, payload, created_at")
      .eq("activity_type", "n8n_event")
      .order("created_at", { ascending: false })
      .limit(20);

    recentLogs = (data ?? [])
      .filter((row) => {
        const p = row.payload as Record<string, unknown> | null;
        return p?.kind === "marketing_post";
      })
      .slice(0, 10)
      .map((row) => {
        const p = (row.payload ?? {}) as Record<string, unknown>;
        return {
          id: row.id as string,
          title: row.title as string,
          description: (row.description as string | null) ?? null,
          language: typeof p.language === "string" ? p.language : "id",
          channels: Array.isArray(p.channels)
            ? p.channels.filter((c): c is string => typeof c === "string")
            : [],
          anySucceeded: Boolean(p.any_succeeded),
          approvedBy:
            typeof p.approved_by === "string" ? p.approved_by : "Admin",
          createdAt: row.created_at as string,
        };
      });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Phòng Marketing AI"
        description="Tạo nội dung đa ngôn ngữ (Bahasa Indonesia / Việt / Nhật) cho ứng viên Indonesia, prompt ảnh & video chuẩn theo đơn hàng (luôn có bản Offline dự phòng), tạo ảnh/video bằng Gemini AI, duyệt và đăng bài lên Facebook, Instagram & n8n."
      />

      {jobsResult.status === "error" ? (
        <ErrorState
          code={jobsResult.code}
          message={jobsResult.message}
          hint={jobsResult.hint}
        />
      ) : (
        <MarketingStudioClient
          jobOrders={jobsResult.data}
          integrations={integrations}
          canGenerate={canGenerate}
          canPublish={canPublish}
          initialLogs={recentLogs}
        />
      )}
    </div>
  );
}
