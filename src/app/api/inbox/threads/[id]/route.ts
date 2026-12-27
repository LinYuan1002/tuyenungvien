import { NextRequest, NextResponse } from "next/server";
import { AuthError, authErrorToResponse, requirePermission } from "@/lib/auth/session";

export const runtime = "nodejs";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requirePermission("conversations:write");
    const { id: threadId } = await context.params;

    const { data: thread, error: threadErr } = await ctx.supabase
      .from("conversations")
      .select(
        "id, candidate_id, channel, channel_id, thread_status, primary_language, human_takeover_active, last_message_at, created_at"
      )
      .eq("id", threadId)
      .eq("record_kind", "thread")
      .maybeSingle();

    if (threadErr || !thread) {
      return NextResponse.json(
        { ok: false, error: { code: "THREAD_NOT_FOUND", message: "Không tìm thấy hội thoại trong phạm vi quyền của bạn." } },
        { status: 404 }
      );
    }

    const [messagesRes, revisionsRes, candidateRes, channelRes] = await Promise.all([
      ctx.supabase
        .from("messages")
        .select(
          "id, direction, sender_type, sender_name, original_content, original_language, delivery_status, approved_revision_id, created_at"
        )
        .eq("conversation_id", threadId)
        .order("created_at", { ascending: false })
        .limit(100),
      ctx.supabase
        .from("ai_draft_revisions")
        .select(
          "id, draft_kind, version_number, parent_revision_id, target_language, draft_content, staff_translation_vi, content_sha256, risk_level, risk_flags, created_by_type, created_at"
        )
        .eq("conversation_id", threadId)
        .order("created_at", { ascending: false })
        .limit(20),
      thread.candidate_id
        ? ctx.supabase
            .from("candidates")
            .select("id, full_name, candidate_code, nationality, tokutei_sector, jlpt_level, stage")
            .eq("id", thread.candidate_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      thread.channel_id
        ? ctx.supabase
            .from("communication_channels")
            .select("code, display_name")
            .eq("id", thread.channel_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    // Query returned the newest messages first (desc); reverse to chronological
    // order for rendering without starving recent messages in long threads.
    const messageRows = [...(messagesRes.data ?? [])].reverse();

    const messageIds = messageRows.map((m) => m.id as string);
    const revisionIds = (revisionsRes.data ?? []).map((r) => r.id as string);

    const [translationsRes, approvalsRes] = await Promise.all([
      messageIds.length > 0
        ? ctx.supabase
            .from("message_translations")
            .select("id, message_id, source_language, target_language, translated_content, translator_type, created_at")
            .in("message_id", messageIds)
            .order("created_at", { ascending: false })
        : Promise.resolve({ data: [] }),
      revisionIds.length > 0
        ? ctx.supabase
            .from("approvals")
            .select(
              "id, status, approval_type, draft_revision_id, content_sha256, decided_by, decided_at, invalidated_at, invalidation_reason, created_at"
            )
            .in("draft_revision_id", revisionIds)
            .order("created_at", { ascending: false })
        : Promise.resolve({ data: [] }),
    ]);

    const transByMsg = new Map<string, { target_language: string; translated_content: string }>();
    for (const tr of translationsRes.data ?? []) {
      const mid = tr.message_id as string;
      if (!transByMsg.has(mid)) {
        transByMsg.set(mid, {
          target_language: tr.target_language as string,
          translated_content: tr.translated_content as string,
        });
      }
    }

    const apprByRev = new Map<string, Record<string, unknown>>();
    for (const a of approvalsRes.data ?? []) {
      const rid = a.draft_revision_id as string;
      if (rid && !apprByRev.has(rid)) {
        apprByRev.set(rid, a);
      }
    }

    const messages = messageRows.map((m) => ({
      ...m,
      translation: transByMsg.get(m.id as string) ?? null,
    }));

    const drafts = (revisionsRes.data ?? []).map((r) => ({
      ...r,
      approval: apprByRev.get(r.id as string) ?? null,
    }));

    return NextResponse.json({
      ok: true,
      data: {
        thread: {
          ...thread,
          channel_code: (channelRes.data?.code as string) ?? (thread.channel as string),
          channel_display_name: (channelRes.data?.display_name as string) ?? (thread.channel as string),
        },
        candidate: candidateRes.data ?? null,
        messages,
        drafts,
      },
    });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      { ok: false, error: { code: "THREAD_DETAIL_ERROR", message: "Không thể tải chi tiết hội thoại." } },
      { status: 500 }
    );
  }
}
