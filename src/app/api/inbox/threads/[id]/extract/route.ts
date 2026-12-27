import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasPermission } from "@/lib/auth/roles";
import {
  AuthError,
  authErrorToResponse,
  requirePermission,
} from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  DEFAULT_CANDIDATE_NATIONALITY,
  HOME_COUNTRY_LOCATION_STATUS,
} from "@/lib/utils/tokutei";
import {
  buildNonDestructiveCandidatePatch,
  extractPhoneFromHint,
  isPlaceholderFullName,
  normalizeExtractedFields,
  summarizeExtractionEvidence,
  type CandidateExtractionResult,
  type ExtractedCandidateFields,
} from "@/modules/candidates/message-extractor";
import { extractCandidateFromMessages } from "@/modules/candidates/message-extraction-service";
import { handleSupabaseRouteError } from "@/modules/candidates/service";

export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function jsonNoStore(body: unknown, status = 200, extraHeaders?: Record<string, string>) {
  return NextResponse.json(body, {
    status,
    headers: { ...NO_STORE_HEADERS, ...(extraHeaders ?? {}) },
  });
}

const extractBodySchema = z.object({
  apply: z.boolean().optional().default(false),
  overwriteExisting: z.boolean().optional().default(false),
  quick: z.boolean().optional().default(false),
  fields: z.record(z.string(), z.unknown()).optional(),
});

function resolveSenderPhoneHint(thread: {
  external_thread_id?: unknown;
  channel?: unknown;
  metadata?: unknown;
}, channelCode: string): string | null {
  const meta =
    thread.metadata &&
    typeof thread.metadata === "object" &&
    !Array.isArray(thread.metadata)
      ? (thread.metadata as Record<string, unknown>)
      : null;

  const fromJid =
    extractPhoneFromHint(typeof meta?.wa_jid === "string" ? meta.wa_jid : null) ??
    extractPhoneFromHint(typeof meta?.wa_from === "string" ? meta.wa_from : null);
  if (fromJid) return fromJid;

  const extId =
    typeof thread.external_thread_id === "string"
      ? thread.external_thread_id.trim()
      : "";
  if (!extId) return null;

  if (extId.startsWith("waweb:") || extId.includes("@s.whatsapp.net") || extId.includes("@c.us")) {
    return extractPhoneFromHint(extId);
  }

  if (channelCode === "whatsapp" || channelCode === "zalo_oa" || channelCode === "phone") {
    return extractPhoneFromHint(extId);
  }

  return null;
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requirePermission("conversations:write");
    const { id } = await context.params;

    const idParsed = z.string().uuid("ID hội thoại không hợp lệ.").safeParse(id);
    if (!idParsed.success) {
      return jsonNoStore(
        {
          ok: false,
          error: {
            code: "INVALID_THREAD_ID",
            message: "ID hội thoại phải là UUID hợp lệ.",
          },
        },
        400
      );
    }
    const threadId = idParsed.data;

    const rate = checkRateLimit(`${ctx.user.id}:inbox:extract`, 20, 60_000);
    if (!rate.allowed) {
      return jsonNoStore(
        {
          ok: false,
          error: {
            code: "RATE_LIMITED",
            message: "Bạn đang trích xuất quá nhanh. Vui lòng thử lại sau ít giây.",
          },
        },
        429,
        { "Retry-After": String(rate.retryAfterSeconds) }
      );
    }

    const rawBody = await request.json().catch(() => ({}));
    const bodyParsed = extractBodySchema.safeParse(rawBody ?? {});
    if (!bodyParsed.success) {
      return jsonNoStore(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Tham số trích xuất thông tin không hợp lệ.",
            details: bodyParsed.error.flatten().fieldErrors,
          },
        },
        400
      );
    }

    const { apply, overwriteExisting, quick, fields: providedFields } = bodyParsed.data;

    const { data: thread, error: threadErr } = await ctx.supabase
      .from("conversations")
      .select(
        "id, candidate_id, channel, channel_id, external_thread_id, primary_language, metadata"
      )
      .eq("id", threadId)
      .eq("record_kind", "thread")
      .maybeSingle();

    if (threadErr || !thread) {
      return jsonNoStore(
        {
          ok: false,
          error: {
            code: "THREAD_NOT_FOUND",
            message: "Không tìm thấy hội thoại trong phạm vi quyền của bạn.",
          },
        },
        404
      );
    }

    const [messagesRes, candidateRes, channelRes] = await Promise.all([
      ctx.supabase
        .from("messages")
        .select("id, direction, sender_name, original_content, created_at")
        .eq("conversation_id", threadId)
        .order("created_at", { ascending: true })
        .limit(100),
      thread.candidate_id
        ? ctx.supabase
            .from("candidates")
            .select("*")
            .eq("id", thread.candidate_id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      thread.channel_id
        ? ctx.supabase
            .from("communication_channels")
            .select("code")
            .eq("id", thread.channel_id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    const channelCode =
      (channelRes.data?.code as string | undefined) ??
      (typeof (thread.metadata as Record<string, unknown> | null)?.channel_code === "string"
        ? ((thread.metadata as Record<string, unknown>).channel_code as string)
        : (thread.channel as string) || "inbox");

    const messageInputs = (messagesRes.data ?? []).map((m) => ({
      direction: (m.direction as string | undefined) ?? "inbound",
      sender_name: (m.sender_name as string | null) ?? null,
      content: (m.original_content as string) ?? "",
    }));

    const latestInboundSender =
      [...messageInputs]
        .reverse()
        .find(
          (m) =>
            m.direction === "inbound" &&
            m.sender_name &&
            !isPlaceholderFullName(m.sender_name)
        )?.sender_name ?? null;

    const senderPhoneHint = resolveSenderPhoneHint(thread, channelCode);

    let extraction: CandidateExtractionResult = await extractCandidateFromMessages({
      messages: messageInputs,
      hints: {
        senderPhone: senderPhoneHint,
        senderName: latestInboundSender,
        language: (thread.primary_language as string | null) ?? null,
      },
      quick: Boolean(quick || (apply && providedFields)),
      userContext: {
        supabase: ctx.supabase,
        userId: ctx.user.id,
      },
    });

    if (providedFields) {
      const normalizedOverrides = normalizeExtractedFields(providedFields);
      const mergedFields: ExtractedCandidateFields = {
        ...extraction.fields,
        ...normalizedOverrides,
      };
      const summary = summarizeExtractionEvidence(mergedFields);
      extraction = {
        ...extraction,
        fields: mergedFields,
        detectedCount: summary.detectedCount,
        evidence: summary.evidence,
        confidence: summary.confidence,
      };
    }

    let candidateId: string | null = (thread.candidate_id as string | null) ?? null;
    let candidate: Record<string, unknown> | null =
      (candidateRes.data as Record<string, unknown> | null) ?? null;
    let updatedFields: string[] = [];

    if (apply) {
      const ef = extraction.fields;

      if (candidateId && candidate) {
        if (!hasPermission(ctx.role, "candidates:update")) {
          throw new AuthError(
            "FORBIDDEN",
            `Vai trò ${ctx.role} không có quyền cập nhật hồ sơ ứng viên (candidates:update).`,
            403
          );
        }

        const { patch, updatedFields: patchedCols } =
          buildNonDestructiveCandidatePatch(candidate, ef, {
            overwriteExisting,
          });

        if (Object.keys(patch).length > 0) {
          const { data: updatedRow, error: updateErr } = await ctx.supabase
            .from("candidates")
            .update(patch)
            .eq("id", candidateId)
            .select("*")
            .single();

          if (updateErr || !updatedRow) {
            return jsonNoStore(
              {
                ok: false,
                error: {
                  code: "CANDIDATE_UPDATE_FAILED",
                  message: "Không thể cập nhật hồ sơ ứng viên từ tin nhắn.",
                },
              },
              500
            );
          }

          candidate = updatedRow as Record<string, unknown>;
          updatedFields = patchedCols;
        }
      } else {
        if (!hasPermission(ctx.role, "candidates:create")) {
          throw new AuthError(
            "FORBIDDEN",
            `Vai trò ${ctx.role} không có quyền tạo mới hồ sơ ứng viên (candidates:create).`,
            403
          );
        }

        const codeSuffix = randomBytes(4).toString("hex").toUpperCase();
        const insertPayload: Record<string, unknown> = {
          candidate_code: `INB-${codeSuffix}`,
          full_name:
            ef.full_name && !isPlaceholderFullName(ef.full_name)
              ? ef.full_name
              : "Ứng viên hộp thư",
          full_name_kana: ef.full_name_kana ?? null,
          phone: ef.phone ?? null,
          email: ef.email ?? null,
          date_of_birth: ef.date_of_birth ?? null,
          gender: ef.gender ?? null,
          nationality: ef.nationality || DEFAULT_CANDIDATE_NATIONALITY,
          jlpt_level: ef.jlpt_level || "NONE",
          tokutei_sector: ef.tokutei_sector || "pending_classification",
          tokutei_cert_passed: ef.tokutei_cert_passed ?? false,
          location_status: ef.location_status || HOME_COUNTRY_LOCATION_STATUS,
          current_prefecture: ef.current_prefecture ?? null,
          visa_type: ef.visa_type ?? null,
          visa_expires_at: ef.visa_expires_at ?? null,
          source_channel: String(channelCode || "inbox").slice(0, 50),
          stage: "sourcing",
          notes: ef.notes_summary ? ef.notes_summary.slice(0, 4000) : null,
          created_by: ctx.user.id,
        };

        const { data: createdRow, error: createErr } = await ctx.supabase
          .from("candidates")
          .insert(insertPayload)
          .select("*")
          .single();

        if (createErr || !createdRow) {
          return jsonNoStore(
            {
              ok: false,
              error: {
                code: "CANDIDATE_CREATE_FAILED",
                message: "Không thể tạo mới hồ sơ ứng viên từ hội thoại này.",
              },
            },
            500
          );
        }

        candidate = createdRow as Record<string, unknown>;
        candidateId = createdRow.id as string;
        updatedFields = Object.entries(ef)
          .filter(([, v]) => v !== null && v !== undefined && v !== "")
          .map(([k]) => (k === "notes_summary" ? "notes" : k));

        await ctx.supabase
          .from("conversations")
          .update({ candidate_id: candidateId })
          .eq("id", threadId);
      }

      if (candidateId) {
        await ctx.supabase.from("activities").insert({
          candidate_id: candidateId,
          activity_type: "note",
          title: "Trích xuất thông tin ứng viên từ tin nhắn",
          description:
            updatedFields.length > 0
              ? `Đã cập nhật các trường: ${updatedFields.join(", ")}. ${
                  extraction.fields.notes_summary ?? ""
                }`
                  .trim()
                  .slice(0, 2000)
              : (
                  extraction.fields.notes_summary ??
                  "Đã chạy trích xuất thông tin từ hội thoại Inbox."
                ).slice(0, 2000),
          actor_id: ctx.user.id,
          payload: {
            source: "inbox_thread_extract",
            thread_id: threadId,
            extraction_source: extraction.source,
            extraction_model: extraction.model,
            updated_fields: updatedFields,
          },
        });
      }
    }

    return jsonNoStore({
      ok: true,
      data: {
        threadId,
        candidateId,
        extraction,
        applied: Boolean(apply),
        updatedFields,
        candidate,
      },
    });
  } catch (error) {
    if (error instanceof AuthError) {
      const res = authErrorToResponse(error);
      res.headers.set("Cache-Control", "no-store");
      return res;
    }
    const { status, body } = handleSupabaseRouteError(error);
    return jsonNoStore(body, status);
  }
}
