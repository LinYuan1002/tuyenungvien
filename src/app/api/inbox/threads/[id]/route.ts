import { NextRequest, NextResponse } from "next/server";
import { AuthError, authErrorToResponse, requirePermission } from "@/lib/auth/session";
import { isWhatsAppWebConversation } from "@/modules/whatsapp-web/protocol";

export const runtime = "nodejs";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requirePermission("conversations:write");
    const { id: threadId } = await context.params;

    // Stage 1: thread row + messages + draft revisions run in parallel
    // (messages/revisions only need threadId, not the thread row).
    const [threadRes, messagesRes, revisionsRes] = await Promise.all([
      ctx.supabase
        .from("conversations")
        .select(
          "id, candidate_id, channel, channel_id, external_thread_id, thread_status, primary_language, human_takeover_active, last_message_at, created_at, metadata"
        )
        .eq("id", threadId)
        .eq("record_kind", "thread")
        .maybeSingle(),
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
    ]);

    const thread = threadRes.data;
    const threadErr = threadRes.error;

    if (threadErr || !thread) {
      return NextResponse.json(
        { ok: false, error: { code: "THREAD_NOT_FOUND", message: "Không tìm thấy hội thoại trong phạm vi quyền của bạn." } },
        { status: 404 }
      );
    }

    // Query returned the newest messages first (desc); reverse to chronological
    // order for rendering without starving recent messages in long threads.
    const messageRows = [...(messagesRes.data ?? [])].reverse();
    const messageIds = messageRows.map((m) => m.id as string);
    const revisionIds = (revisionsRes.data ?? []).map((r) => r.id as string);

    // Stage 2: translations, approvals, candidate & channel in one parallel burst.
    const [translationsRes, approvalsRes, candidateRes, channelRes] = await Promise.all([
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

    const translationsByMsg = new Map<
      string,
      Record<
        string,
        {
          target_language: string;
          translated_content: string;
          translator_type: string;
          created_at: string | null;
        }
      >
    >();
    for (const tr of translationsRes.data ?? []) {
      const mid = tr.message_id as string;
      const lang = tr.target_language as string;
      if (!translationsByMsg.has(mid)) translationsByMsg.set(mid, {});
      const bucket = translationsByMsg.get(mid)!;
      if (!bucket[lang]) {
        bucket[lang] = {
          target_language: lang,
          translated_content: tr.translated_content as string,
          translator_type: (tr.translator_type as string) ?? "ai",
          created_at: (tr.created_at as string | null) ?? null,
        };
      }
    }

    // Outbound messages delivered from a staff/AI draft already carry the staff's
    // original Vietnamese meaning (`staff_translation_vi`) on the linked revision.
    // Expose it instantly as the `vi` translation without an extra Gemini call.
    const revisionViById = new Map<
      string,
      { staff_translation_vi: string; created_at: string | null }
    >();
    for (const rev of revisionsRes.data ?? []) {
      const viText = rev.staff_translation_vi as string | null | undefined;
      if (rev.id && typeof viText === "string" && viText.trim()) {
        revisionViById.set(rev.id as string, {
          staff_translation_vi: viText,
          created_at: (rev.created_at as string | null) ?? null,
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

    const messages = messageRows.map((m) => {
      const mid = m.id as string;
      const translations = { ...(translationsByMsg.get(mid) ?? {}) };
      const originalLang = String(m.original_language ?? "").toLowerCase();
      if (
        m.direction === "outbound" &&
        m.approved_revision_id &&
        originalLang !== "vi" &&
        !translations.vi
      ) {
        const revVi = revisionViById.get(m.approved_revision_id as string);
        if (revVi?.staff_translation_vi.trim()) {
          translations.vi = {
            target_language: "vi",
            translated_content: revVi.staff_translation_vi.trim(),
            translator_type: "ai_draft_vi",
            created_at: revVi.created_at,
          };
        }
      }
      const primaryTranslation = translations.vi ?? Object.values(translations)[0] ?? null;
      return {
        ...m,
        translation: primaryTranslation,
        translations,
      };
    });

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
          is_wa_web: isWhatsAppWebConversation({
            metadata: thread.metadata,
            external_thread_id: (thread.external_thread_id as string | null) ?? null,
          }),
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
