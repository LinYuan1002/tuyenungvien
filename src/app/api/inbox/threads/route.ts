import { NextResponse } from "next/server";
import { AuthError, authErrorToResponse, requirePermission } from "@/lib/auth/session";

export const runtime = "nodejs";

export async function GET() {
  try {
    const ctx = await requirePermission("conversations:write");

    const [threadsRes, channelsRes, candidatesRes] = await Promise.all([
      ctx.supabase
        .from("conversations")
        .select(
          "id, candidate_id, channel, channel_id, thread_status, primary_language, human_takeover_active, last_message_at, created_at"
        )
        .eq("record_kind", "thread")
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .limit(50),
      ctx.supabase
        .from("communication_channels")
        .select("id, code, display_name"),
      ctx.supabase
        .from("candidates")
        .select("id, full_name, candidate_code, nationality, tokutei_sector, jlpt_level")
        .order("created_at", { ascending: false })
        .limit(50),
    ]);

    const channelMap = new Map(
      (channelsRes.data ?? []).map((c) => [c.id as string, c])
    );
    const candidateMap = new Map(
      (candidatesRes.data ?? []).map((c) => [c.id as string, c])
    );

    const threads = (threadsRes.data ?? []).map((t) => {
      const ch = t.channel_id ? channelMap.get(t.channel_id as string) : null;
      const cand = t.candidate_id ? candidateMap.get(t.candidate_id as string) : null;
      return {
        ...t,
        channel_code: (ch?.code as string) ?? (t.channel as string),
        channel_display_name: (ch?.display_name as string) ?? (t.channel as string),
        candidate: cand ?? null,
      };
    });

    return NextResponse.json({
      ok: true,
      data: {
        role: ctx.role,
        threads,
        candidates: candidatesRes.data ?? [],
      },
    });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      { ok: false, error: { code: "INBOX_THREADS_ERROR", message: "Không thể tải danh sách hội thoại." } },
      { status: 500 }
    );
  }
}
