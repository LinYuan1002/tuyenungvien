import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasPermission } from "@/lib/auth/roles";
import {
  AuthError,
  authErrorToResponse,
  requireRole,
} from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  DEFAULT_CANDIDATE_NATIONALITY,
  HOME_COUNTRY_LOCATION_STATUS,
} from "@/lib/utils/tokutei";
import {
  buildNonDestructiveCandidatePatch,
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

const extractTextBodySchema = z.object({
  text: z
    .string()
    .trim()
    .min(5, "Nội dung tin nhắn cần ít nhất 5 ký tự.")
    .max(15000, "Nội dung tin nhắn tối đa 15.000 ký tự."),
  sourceChannel: z.string().trim().max(50).optional().default("manual"),
  quick: z.boolean().optional().default(false),
  save: z.boolean().optional().default(false),
  candidateId: z.string().uuid().optional().nullable(),
  overwriteExisting: z.boolean().optional().default(false),
  fields: z.record(z.string(), z.unknown()).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole([
      "SUPER_ADMIN",
      "ADMIN",
      "RECRUITER",
      "CONSULTANT",
      "DOCUMENT_STAFF",
    ]);

    const rate = checkRateLimit(
      `${ctx.user.id}:candidates:extract-text`,
      20,
      60_000
    );
    if (!rate.allowed) {
      return jsonNoStore(
        {
          ok: false,
          error: {
            code: "RATE_LIMITED",
            message: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít giây.",
          },
        },
        429,
        { "Retry-After": String(rate.retryAfterSeconds) }
      );
    }

    const rawBody = await request.json().catch(() => null);
    if (!rawBody || typeof rawBody !== "object") {
      return jsonNoStore(
        {
          ok: false,
          error: {
            code: "INVALID_JSON",
            message: "Body yêu cầu phải là JSON hợp lệ.",
          },
        },
        400
      );
    }

    const parsed = extractTextBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonNoStore(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Dữ liệu văn bản tin nhắn không hợp lệ.",
            details: parsed.error.flatten().fieldErrors,
          },
        },
        400
      );
    }

    const {
      text,
      sourceChannel,
      quick,
      save,
      candidateId: requestedCandidateId,
      overwriteExisting,
      fields: providedFields,
    } = parsed.data;

    let extraction: CandidateExtractionResult =
      await extractCandidateFromMessages({
        messages: [{ direction: "inbound", content: text }],
        quick: Boolean(quick || (save && providedFields)),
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

    let deduplicated = false;
    let updatedFields: string[] = [];
    let candidate: Record<string, unknown> | null = null;

    if (save) {
      const ef = extraction.fields;
      let existingCandidate: Record<string, unknown> | null = null;

      if (requestedCandidateId) {
        const { data, error } = await ctx.supabase
          .from("candidates")
          .select("*")
          .eq("id", requestedCandidateId)
          .maybeSingle();

        if (error || !data) {
          return jsonNoStore(
            {
              ok: false,
              error: {
                code: "CANDIDATE_NOT_FOUND",
                message: "Không tìm thấy hồ sơ ứng viên cần cập nhật.",
              },
            },
            404
          );
        }
        existingCandidate = data as Record<string, unknown>;
      } else {
        if (ef.email) {
          const { data } = await ctx.supabase
            .from("candidates")
            .select("*")
            .eq("email", ef.email)
            .order("updated_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          if (data) {
            existingCandidate = data as Record<string, unknown>;
            deduplicated = true;
          }
        }

        if (!existingCandidate && ef.phone) {
          const { data } = await ctx.supabase
            .from("candidates")
            .select("*")
            .eq("phone", ef.phone)
            .order("updated_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          if (data) {
            existingCandidate = data as Record<string, unknown>;
            deduplicated = true;
          }
        }
      }

      if (existingCandidate) {
        if (!hasPermission(ctx.role, "candidates:update")) {
          throw new AuthError(
            "FORBIDDEN",
            `Vai trò ${ctx.role} không có quyền cập nhật hồ sơ ứng viên (candidates:update).`,
            403
          );
        }

        const existingId = existingCandidate.id as string;
        const { patch, updatedFields: patchedCols } =
          buildNonDestructiveCandidatePatch(existingCandidate, ef, {
            overwriteExisting,
          });

        if (Object.keys(patch).length > 0) {
          const { data: updatedRow, error: updateErr } = await ctx.supabase
            .from("candidates")
            .update(patch)
            .eq("id", existingId)
            .select("*")
            .single();

          if (updateErr || !updatedRow) {
            return jsonNoStore(
              {
                ok: false,
                error: {
                  code: "CANDIDATE_UPDATE_FAILED",
                  message: "Không thể cập nhật thông tin vào hồ sơ ứng viên.",
                },
              },
              500
            );
          }
          candidate = updatedRow as Record<string, unknown>;
          updatedFields = patchedCols;
        } else {
          candidate = existingCandidate;
        }
      } else {
        if (!hasPermission(ctx.role, "candidates:create")) {
          throw new AuthError(
            "FORBIDDEN",
            `Vai trò ${ctx.role} không có quyền thêm mới ứng viên (candidates:create).`,
            403
          );
        }

        const codeSuffix = randomBytes(4).toString("hex").toUpperCase();
        const insertPayload: Record<string, unknown> = {
          candidate_code: `MSG-${codeSuffix}`,
          full_name:
            ef.full_name && !isPlaceholderFullName(ef.full_name)
              ? ef.full_name
              : "Ứng viên từ tin nhắn",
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
          source_channel: (sourceChannel || "manual").slice(0, 50),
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
                message: "Không thể lưu hồ sơ ứng viên mới từ tin nhắn.",
              },
            },
            500
          );
        }

        candidate = createdRow as Record<string, unknown>;
        updatedFields = Object.entries(ef)
          .filter(([, v]) => v !== null && v !== undefined && v !== "")
          .map(([k]) => (k === "notes_summary" ? "notes" : k));
      }

      if (candidate && typeof candidate.id === "string") {
        const snippet = text.replace(/\s+/g, " ").trim().slice(0, 600);
        await ctx.supabase.from("activities").insert({
          candidate_id: candidate.id,
          activity_type: "note",
          title: "Trích xuất thông tin ứng viên từ tin nhắn",
          description: `[Kênh: ${sourceChannel || "manual"}] Trích đoạn: "${snippet}"`,
          actor_id: ctx.user.id,
          payload: {
            source: "candidates_extract_text",
            source_channel: sourceChannel || "manual",
            deduplicated,
            extraction_source: extraction.source,
            updated_fields: updatedFields,
          },
        });
      }
    }

    return jsonNoStore({
      ok: true,
      data: {
        extraction,
        saved: Boolean(save),
        deduplicated,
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
