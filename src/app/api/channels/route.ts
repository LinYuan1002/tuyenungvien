import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requireAuth, requireRole } from "@/lib/auth/session";
import { listChannelAdapters } from "@/modules/omnichannel/registry";

export const runtime = "nodejs";

function webhookPathForChannel(code: string): string | null {
  if (code === "whatsapp" || code === "messenger" || code === "instagram") {
    return "/api/webhooks/meta";
  }
  if (code === "zalo_oa") {
    return "/api/webhooks/zalo-oa";
  }
  if (code === "website_chat") {
    return "/api/channels/website-chat/inbound";
  }
  return null;
}

export async function GET() {
  try {
    const ctx = await requireAuth();
    const adapters = listChannelAdapters();

    const { data: dbChannels } = await ctx.supabase
      .from("communication_channels")
      .select("id, code, display_name, is_enabled, official_api_only")
      .order("code", { ascending: true });

    const { data: activeAccounts } = await ctx.supabase
      .from("channel_accounts")
      .select("channel_id, status")
      .eq("status", "active");

    const activeAccountCountByChannelId = new Map<string, number>();
    for (const acc of activeAccounts ?? []) {
      const cid = acc.channel_id as string;
      activeAccountCountByChannelId.set(
        cid,
        (activeAccountCountByChannelId.get(cid) ?? 0) + 1
      );
    }

    const dbMap = new Map((dbChannels ?? []).map((c) => [c.code as string, c]));

    const channels = adapters.map((adapter) => {
      const dbRow = dbMap.get(adapter.code);
      const activeDbAccounts = dbRow?.id
        ? (activeAccountCountByChannelId.get(dbRow.id as string) ?? 0)
        : 0;
      return {
        ...adapter,
        isConfigured: adapter.isConfigured || activeDbAccounts > 0,
        activeDbAccounts,
        isEnabledInDb: Boolean(dbRow?.is_enabled),
        webhookPath: webhookPathForChannel(adapter.code),
      };
    });

    return NextResponse.json({
      ok: true,
      data: {
        role: ctx.role,
        officialApisOnly: true,
        count: channels.length,
        channels,
      },
    });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      { ok: false, error: { code: "CHANNELS_LIST_ERROR", message: "Không thể tải danh sách kênh giao tiếp." } },
      { status: 500 }
    );
  }
}

const toggleChannelSchema = z.object({
  code: z.enum(["website_chat", "whatsapp", "messenger", "instagram", "zalo_oa", "telegram", "line"]),
  isEnabled: z.boolean(),
});

export async function PATCH(request: NextRequest) {
  try {
    const ctx = await requireRole(["SUPER_ADMIN", "ADMIN"]);
    const body = await request.json().catch(() => null);
    const parsed = toggleChannelSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: { code: "VALIDATION_ERROR", message: "Dữ liệu cập nhật kênh không hợp lệ." } },
        { status: 400 }
      );
    }

    const { data, error } = await ctx.supabase
      .from("communication_channels")
      .update({ is_enabled: parsed.data.isEnabled })
      .eq("code", parsed.data.code)
      .select("code, is_enabled")
      .single();

    if (error || !data) {
      return NextResponse.json(
        { ok: false, error: { code: "CHANNEL_UPDATE_FAILED", message: error?.message || "Không thể cập nhật trạng thái kênh." } },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, data });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      { ok: false, error: { code: "CHANNEL_UPDATE_ERROR", message: "Lỗi khi bật/tắt kênh giao tiếp." } },
      { status: 500 }
    );
  }
}
