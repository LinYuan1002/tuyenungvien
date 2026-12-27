import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { isUsableN8nSecret, verifyN8nSignature } from "@/lib/n8n/client";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  classifyPostgrestError,
  SupabaseServiceError,
} from "@/lib/supabase/errors";
import {
  CANDIDATE_LOCATION_VALUES,
  CANDIDATE_STAGE_VALUES,
} from "@/modules/candidates/schema";
import {
  DEFAULT_CANDIDATE_NATIONALITY,
  HOME_COUNTRY_LOCATION_STATUS,
  JLPT_LEVELS,
} from "@/lib/utils/tokutei";
import {
  runCandidateScreeningAI,
  withRetry,
} from "@/lib/ai/screening-agent";
import { GeminiServiceError, sanitizeGeminiErrorDetail } from "@/lib/ai/gemini";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const intakePayloadSchema = z.object({
  idempotency_key: z.string().trim().min(4).max(120).optional(),
  workflow_execution_id: z.string().trim().max(120).optional(),
  source_channel: z.string().trim().max(50).default("n8n_intake"),
  candidate_code: z.string().trim().min(2).max(50).optional(),
  full_name: z.string().trim().min(2, "Họ tên phải có ít nhất 2 ký tự").max(150),
  full_name_kana: z.string().trim().max(150).optional().nullable(),
  email: z.string().trim().email("Email không hợp lệ").optional().nullable(),
  phone: z.string().trim().min(6).max(30).optional().nullable(),
  nationality: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .default(DEFAULT_CANDIDATE_NATIONALITY),
  jlpt_level: z.enum(JLPT_LEVELS).default("NONE"),
  tokutei_sector: z.string().trim().min(2).max(80),
  tokutei_cert_passed: z.boolean().default(false),
  location_status: z
    .enum(CANDIDATE_LOCATION_VALUES)
    .default(HOME_COUNTRY_LOCATION_STATUS),
  current_prefecture: z.string().trim().max(80).optional().nullable(),
  visa_expires_at: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "visa_expires_at phải theo định dạng YYYY-MM-DD")
    .optional()
    .nullable(),
  notes: z.string().max(4000).optional().nullable(),
  skip_ai_screening: z.boolean().optional().default(false),
});

const CANDIDATE_STAGE_SET = new Set<string>(CANDIDATE_STAGE_VALUES);
const MAX_WEBHOOK_SKEW_MS = 10 * 60 * 1000;

function buildGeneratedCandidateCode(): string {
  const jst = new Date(Date.now() + 9 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)
    .replace(/-/g, "");
  return `N8N-${jst}-${crypto
    .randomBytes(4)
    .toString("hex")
    .toUpperCase()}`;
}

interface DuplicateCandidateRow {
  id: string;
  candidate_code: string | null;
  full_name: string;
  stage: string;
}

async function findDuplicateCandidate(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  input: {
    candidate_code?: string | null;
    email?: string | null;
    phone?: string | null;
  }
): Promise<DuplicateCandidateRow | null> {
  const lookups: Array<{
    column: "candidate_code" | "email" | "phone";
    value: string;
  }> = [];
  if (input.candidate_code) {
    lookups.push({ column: "candidate_code", value: input.candidate_code });
  }
  if (input.email) {
    lookups.push({ column: "email", value: input.email });
  }
  if (input.phone) {
    lookups.push({ column: "phone", value: input.phone });
  }

  // Each lookup uses an explicit .eq() column filter instead of building a
  // raw PostgREST `.or()` filter string from user-supplied values.
  for (const lookup of lookups) {
    const { data } = await supabase
      .from("candidates")
      .select("id, candidate_code, full_name, stage")
      .eq(lookup.column, lookup.value)
      .limit(1)
      .maybeSingle();
    if (data) return data as DuplicateCandidateRow;
  }
  return null;
}

function verifyWebhookAuth(request: NextRequest, rawBody: string): {
  authorized: boolean;
  method: "hmac" | "secret_header" | "none";
  reason?: string;
} {
  const configuredSecret =
    process.env.N8N_WEBHOOK_SECRET?.trim() || env.N8N_WEBHOOK_SECRET?.trim();

  if (!isUsableN8nSecret(configuredSecret)) {
    return {
      authorized: false,
      method: "none",
      reason: "N8N_WEBHOOK_SECRET chưa được cấu hình an toàn trên server.",
    };
  }

  // Method 1: HMAC-SHA256 signature of raw request body
  const signature = request.headers.get("x-recruitmentos-signature");
  if (signature && verifyN8nSignature(rawBody, signature, configuredSecret)) {
    return { authorized: true, method: "hmac" };
  }

  // Method 2: Shared secret header (timing-safe comparison) for simple n8n HTTP Request auth
  const headerSecret =
    request.headers.get("x-n8n-webhook-secret") ??
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
    null;

  if (headerSecret) {
    const a = Buffer.from(headerSecret, "utf8");
    const b = Buffer.from(configuredSecret, "utf8");
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { authorized: true, method: "secret_header" };
    }
  }

  return {
    authorized: false,
    method: "none",
    reason: "Xác thực webhook n8n thất bại (sai hoặc thiếu chữ ký/secret header).",
  };
}

async function logExecution(params: {
  supabase: ReturnType<typeof createSupabaseAdminClient>;
  action: "N8N_INTAKE_SUCCESS" | "N8N_INTAKE_DUPLICATE" | "N8N_INTAKE_FAILED";
  entityId?: string | null;
  executionId: string;
  idempotencyKey?: string;
  metadata: Record<string, unknown>;
  dashboardAlertTitle: string;
  dashboardAlertDescription: string;
  alertLevel: "info" | "warning" | "error";
}) {
  try {
    await params.supabase.from("audit_logs").insert({
      actor_role: "n8n_webhook",
      action: params.action,
      entity_type: "n8n_candidate_intake",
      entity_id: params.entityId ?? null,
      after_data: params.metadata,
      metadata: {
        execution_id: params.executionId,
        idempotency_key: params.idempotencyKey ?? null,
        level: params.alertLevel,
      },
    });
  } catch {
    // Non-fatal logging guard
  }

  try {
    await params.supabase.from("activities").insert({
      candidate_id: params.entityId ?? null,
      activity_type: "n8n_event",
      title: params.dashboardAlertTitle,
      description: params.dashboardAlertDescription,
      payload: {
        execution_id: params.executionId,
        action: params.action,
        level: params.alertLevel,
        ...params.metadata,
      },
    });
  } catch {
    // Non-fatal alert guard
  }
}

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  const executionId =
    request.headers.get("x-n8n-execution-id")?.trim() || crypto.randomUUID();
  const rawBody = await request.text();

  // 1. Webhook Authentication
  const auth = verifyWebhookAuth(request, rawBody);
  if (!auth.authorized) {
    return NextResponse.json(
      {
        ok: false,
        executionId,
        error: {
          code: "WEBHOOK_UNAUTHORIZED",
          message: auth.reason ?? "Unauthorized webhook request.",
        },
      },
      { status: 401 }
    );
  }

  let supabase: ReturnType<typeof createSupabaseAdminClient>;
  try {
    supabase = createSupabaseAdminClient();
  } catch {
    // error handled below
    return NextResponse.json(
      {
        ok: false,
        executionId,
        error: {
          code: "SUPABASE_CONFIG_ERROR",
          message: "Thiếu cấu hình Supabase server.",
        },
      },
      { status: 503 }
    );
  }

  // 1b. Optional replay window check when the caller sends a signed timestamp header
  const timestampHeader = request.headers.get("x-recruitmentos-timestamp");
  if (timestampHeader) {
    const parsedTs = Number(timestampHeader);
    const tsMs = Number.isFinite(parsedTs)
      ? parsedTs < 1e12
        ? parsedTs * 1000
        : parsedTs
      : Date.parse(timestampHeader);
    if (Number.isNaN(tsMs) || Math.abs(Date.now() - tsMs) > MAX_WEBHOOK_SKEW_MS) {
      return NextResponse.json(
        {
          ok: false,
          executionId,
          error: {
            code: "WEBHOOK_TIMESTAMP_INVALID",
            message: "Timestamp của webhook nằm ngoài cửa sổ cho phép.",
          },
        },
        { status: 401 }
      );
    }
  }

  // 2. Parse & Validate Input Payload
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    await logExecution({
      supabase,
      action: "N8N_INTAKE_FAILED",
      executionId,
      metadata: { stage: "parse_json", reason: "Invalid JSON body" },
      dashboardAlertTitle: "n8n Candidate Intake thất bại (JSON không hợp lệ)",
      dashboardAlertDescription: `Execution ${executionId} gửi body không phải JSON hợp lệ.`,
      alertLevel: "error",
    });
    return NextResponse.json(
      {
        ok: false,
        executionId,
        error: { code: "INVALID_JSON", message: "Body webhook phải là JSON hợp lệ." },
      },
      { status: 400 }
    );
  }

  const validated = intakePayloadSchema.safeParse(parsedJson);
  if (!validated.success) {
    const fieldErrors = validated.error.flatten().fieldErrors;
    await logExecution({
      supabase,
      action: "N8N_INTAKE_FAILED",
      executionId,
      metadata: { stage: "validation", fieldErrors },
      dashboardAlertTitle: "n8n Candidate Intake thất bại (Dữ liệu không hợp lệ)",
      dashboardAlertDescription: `Execution ${executionId} lỗi kiểm tra dữ liệu: ${JSON.stringify(fieldErrors)}`,
      alertLevel: "error",
    });
    return NextResponse.json(
      {
        ok: false,
        executionId,
        error: {
          code: "VALIDATION_ERROR",
          message: "Dữ liệu ứng viên từ n8n không hợp lệ.",
          details: fieldErrors,
        },
      },
      { status: 400 }
    );
  }

  const input = validated.data;
  const idempotencyKey =
    request.headers.get("x-idempotency-key")?.trim() ||
    input.idempotency_key ||
    undefined;

  try {
    // 3a. Idempotency check (anti-duplicate webhook delivery)
    if (idempotencyKey) {
      const { data: prevExec } = await supabase
        .from("audit_logs")
        .select("id, entity_id, after_data, created_at")
        .eq("entity_type", "n8n_candidate_intake")
        .eq("action", "N8N_INTAKE_SUCCESS")
        .contains("metadata", { idempotency_key: idempotencyKey })
        .limit(1)
        .maybeSingle();

      if (prevExec) {
        return NextResponse.json(
          {
            ok: true,
            executionId,
            deduplicated: true,
            reason: "IDEMPOTENCY_KEY_ALREADY_PROCESSED",
            candidateId: prevExec.entity_id,
            latencyMs: Date.now() - startedAt,
          },
          { status: 200 }
        );
      }
    }

    // 3b. Candidate Deduplication (by candidate_code, email, or phone)
    const existingCand = await findDuplicateCandidate(supabase, input);
    if (existingCand) {
      await logExecution({
        supabase,
        action: "N8N_INTAKE_DUPLICATE",
        entityId: existingCand.id,
        executionId,
        idempotencyKey,
        metadata: {
          matched_candidate_id: existingCand.id,
          matched_code: existingCand.candidate_code,
          incoming_name: input.full_name,
        },
        dashboardAlertTitle: `n8n phát hiện hồ sơ trùng lặp: ${existingCand.full_name}`,
        dashboardAlertDescription: `Bỏ qua tạo mới cho "${input.full_name}" vì trùng với hồ sơ ${existingCand.candidate_code ?? existingCand.id.slice(0, 8)}.`,
        alertLevel: "warning",
      });

      return NextResponse.json(
        {
          ok: true,
          executionId,
          deduplicated: true,
          reason: "CANDIDATE_ALREADY_EXISTS",
          candidate: existingCand,
          latencyMs: Date.now() - startedAt,
        },
        { status: 200 }
      );
    }

    // 4. Insert Candidate into Supabase (with retry on transient network error)
    let generatedCode = input.candidate_code || buildGeneratedCandidateCode();
    const insertCandidate = async (codeValue: string) =>
      withRetry(
        async () => {
          const { data, error } = await supabase
            .from("candidates")
            .insert({
              candidate_code: codeValue,
              full_name: input.full_name,
              full_name_kana: input.full_name_kana ?? null,
              email: input.email ?? null,
              phone: input.phone ?? null,
              nationality: input.nationality,
              jlpt_level: input.jlpt_level,
              tokutei_sector: input.tokutei_sector,
              tokutei_cert_passed: input.tokutei_cert_passed,
              location_status: input.location_status,
              current_prefecture: input.current_prefecture ?? null,
              visa_expires_at: input.visa_expires_at ?? null,
              source_channel: input.source_channel,
              stage: "sourcing",
              notes: input.notes ?? null,
            })
            .select("*")
            .single();

          if (error) {
            throw classifyPostgrestError(error, "ứng viên");
          }
          return data;
        },
        { maxAttempts: 2, baseDelayMs: 400 }
      );

    let createdCandidate: Awaited<
      ReturnType<typeof insertCandidate>
    >["value"] | null = null;
    for (let codeAttempt = 0; codeAttempt < 3; codeAttempt += 1) {
      try {
        const { value } = await insertCandidate(generatedCode);
        createdCandidate = value;
        break;
      } catch (insertErr) {
        const isConflict =
          insertErr instanceof SupabaseServiceError &&
          insertErr.code === "CONFLICT";
        if (!isConflict) throw insertErr;
        if (input.candidate_code) break;
        generatedCode = buildGeneratedCandidateCode();
      }
    }

    if (!createdCandidate) {
      // Lost a concurrent duplicate race: resolve it as an idempotent duplicate.
      const raceDup = await findDuplicateCandidate(supabase, input);
      if (raceDup) {
        await logExecution({
          supabase,
          action: "N8N_INTAKE_DUPLICATE",
          entityId: raceDup.id,
          executionId,
          idempotencyKey,
          metadata: {
            matched_candidate_id: raceDup.id,
            matched_code: raceDup.candidate_code,
            incoming_name: input.full_name,
            race_resolved: true,
          },
          dashboardAlertTitle: `n8n phát hiện hồ sơ trùng lặp: ${raceDup.full_name}`,
          dashboardAlertDescription: `Bỏ qua tạo mới cho "${input.full_name}" vì trùng với hồ sơ ${raceDup.candidate_code ?? raceDup.id.slice(0, 8)}.`,
          alertLevel: "warning",
        });
        return NextResponse.json(
          {
            ok: true,
            executionId,
            deduplicated: true,
            reason: "CANDIDATE_ALREADY_EXISTS",
            candidate: raceDup,
            latencyMs: Date.now() - startedAt,
          },
          { status: 200 }
        );
      }
      throw new Error("Không thể tạo hồ sơ ứng viên sau khi thử lại.");
    }

    // 5. Call Gemini Screening AI (with retry + model fallback)
    let screeningOutput: Awaited<ReturnType<typeof runCandidateScreeningAI>> | null =
      null;
    let screeningError: string | null = null;

    if (!input.skip_ai_screening) {
      try {
        screeningOutput = await runCandidateScreeningAI({
          candidate_code: createdCandidate.candidate_code,
          full_name: createdCandidate.full_name,
          nationality: createdCandidate.nationality,
          jlpt_level: createdCandidate.jlpt_level,
          tokutei_sector: createdCandidate.tokutei_sector,
          tokutei_cert_passed: createdCandidate.tokutei_cert_passed,
          location_status: createdCandidate.location_status,
          current_prefecture: createdCandidate.current_prefecture,
          visa_expires_at: createdCandidate.visa_expires_at,
          notes: createdCandidate.notes,
        });

        // 6. Save AI classification & score back to Supabase
        const safeMatchScore = Math.max(
          0,
          Math.min(
            100,
            Math.round(Number(screeningOutput.result.match_score) || 0)
          )
        );
        const safeStage = CANDIDATE_STAGE_SET.has(
          screeningOutput.result.recommended_stage
        )
          ? screeningOutput.result.recommended_stage
          : createdCandidate.stage;
        await supabase
          .from("candidates")
          .update({
            stage: safeStage,
            ai_match_score: safeMatchScore,
            ai_summary_vi: screeningOutput.result.summary_vi,
            ai_summary_ja: screeningOutput.result.summary_ja,
          })
          .eq("id", createdCandidate.id);
      } catch (aiErr) {
        screeningError =
          aiErr instanceof GeminiServiceError
            ? `${aiErr.code}: ${sanitizeGeminiErrorDetail(aiErr.message)}`
            : "Screening AI gặp lỗi hệ thống tạm thời.";
      }
    }

    // 7. Create Dashboard Notification & Execution Log
    const finalStage =
      screeningOutput &&
      CANDIDATE_STAGE_SET.has(screeningOutput.result.recommended_stage)
        ? screeningOutput.result.recommended_stage
        : createdCandidate.stage;
    const alertTitle = screeningOutput
      ? `n8n Intake: ${createdCandidate.full_name} [${screeningOutput.result.eligibility_status} · ${screeningOutput.result.match_score}%]`
      : `n8n Intake: Đã tiếp nhận ${createdCandidate.full_name} (chờ sàng lọc AI)`;

    const alertDesc = screeningOutput
      ? `${screeningOutput.result.summary_vi} | Giai đoạn: ${finalStage}`
      : `Đã lưu ứng viên vào Supabase nhưng Screening AI gặp lỗi: ${screeningError ?? "bỏ qua"}`;

    await logExecution({
      supabase,
      action: "N8N_INTAKE_SUCCESS",
      entityId: createdCandidate.id,
      executionId,
      idempotencyKey,
      metadata: {
        auth_method: auth.method,
        candidate_code: createdCandidate.candidate_code,
        stage: finalStage,
        screening: screeningOutput
          ? {
              model: screeningOutput.model,
              attempts: screeningOutput.attempts,
              latency_ms: screeningOutput.latencyMs,
              eligibility_status: screeningOutput.result.eligibility_status,
              match_score: Math.max(
                0,
                Math.min(100, Math.round(Number(screeningOutput.result.match_score) || 0))
              ),
              priority: screeningOutput.result.priority,
            }
          : null,
        screening_error: screeningError,
        total_latency_ms: Date.now() - startedAt,
      },
      dashboardAlertTitle: alertTitle,
      dashboardAlertDescription: alertDesc,
      alertLevel: screeningError ? "warning" : "info",
    });

    return NextResponse.json(
      {
        ok: true,
        executionId,
        deduplicated: false,
        authMethod: auth.method,
        candidate: {
          id: createdCandidate.id,
          candidate_code: createdCandidate.candidate_code,
          full_name: createdCandidate.full_name,
          stage: finalStage,
        },
        screening: screeningOutput
          ? {
              model: screeningOutput.model,
              attempts: screeningOutput.attempts,
              latencyMs: screeningOutput.latencyMs,
              ...screeningOutput.result,
            }
          : null,
        screeningError,
        latencyMs: Date.now() - startedAt,
      },
      { status: 201 }
    );
  } catch (error) {
    const errMessage = sanitizeGeminiErrorDetail(
      error instanceof Error ? error.message : "Unknown intake error"
    );

    await logExecution({
      supabase,
      action: "N8N_INTAKE_FAILED",
      executionId,
      idempotencyKey,
      metadata: {
        stage: "processing",
        candidate_name: input.full_name,
        error: errMessage,
      },
      dashboardAlertTitle: `n8n Candidate Intake THẤT BẠI: ${input.full_name}`,
      dashboardAlertDescription: `Execution ${executionId} lỗi: ${errMessage}`,
      alertLevel: "error",
    });

    return NextResponse.json(
      {
        ok: false,
        executionId,
        error: {
          code: "INTAKE_FAILED",
          message: "Không thể xử lý webhook tiếp nhận ứng viên.",
        },
      },
      { status: 500 }
    );
  }
}
