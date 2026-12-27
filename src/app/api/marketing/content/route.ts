import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requireRole } from "@/lib/auth/session";
import { GeminiServiceError } from "@/lib/ai/gemini";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { generateMarketingContent } from "@/modules/marketing/service";

export const runtime = "nodejs";
export const maxDuration = 60;

const contentRequestSchema = z
  .object({
    jobOrderId: z.string().uuid().optional().nullable(),
    customTopic: z.string().trim().max(500).optional().nullable(),
    language: z.enum(["id", "vi", "ja"]).default("id"),
    platform: z.enum(["facebook", "instagram", "tiktok"]).default("facebook"),
    tone: z.enum(["friendly", "urgent", "professional"]).default("friendly"),
    extraNotes: z.string().trim().max(1500).optional().nullable(),
    /** If true, skip AI and build complete content + image/video prompts instantly from templates. */
    quick: z.boolean().optional(),
  })
  .refine((d) => Boolean(d.jobOrderId || d.customTopic?.trim()), {
    message: "Vui lòng chọn một đơn hàng (Job Order) hoặc nhập chủ đề bài đăng.",
  });

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole([
      "SUPER_ADMIN",
      "ADMIN",
      "RECRUITER",
      "CONSULTANT",
    ]);

    const rate = checkRateLimit(`${ctx.user.id}:marketing:content`, 20, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "RATE_LIMITED",
            message: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít giây.",
          },
        },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSeconds) },
        }
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = contentRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message:
              parsed.error.issues[0]?.message ??
              "Dữ liệu tạo nội dung không hợp lệ.",
          },
        },
        { status: 400 }
      );
    }

    const input = parsed.data;
    let jobOrderContext = null;

    if (input.jobOrderId) {
      const { data: job, error } = await ctx.supabase
        .from("job_orders")
        .select(
          "order_code, title, tokutei_sector, prefecture, city, required_jlpt, headcount, base_salary_jpy, housing_support, requirements_json, deadline_at"
        )
        .eq("id", input.jobOrderId)
        .maybeSingle();

      if (error || !job) {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: "JOB_ORDER_NOT_FOUND",
              message: "Không tìm thấy đơn tuyển dụng đã chọn.",
            },
          },
          { status: 404 }
        );
      }

      const reqJson =
        job.requirements_json && typeof job.requirements_json === "object"
          ? (job.requirements_json as Record<string, unknown>)
          : {};

      const rawGender = reqJson.preferred_gender;
      const preferred_gender: "any" | "male" | "female" =
        rawGender === "male" || rawGender === "female" || rawGender === "any"
          ? rawGender
          : "any";

      jobOrderContext = {
        order_code: job.order_code as string,
        title: job.title as string,
        tokutei_sector: job.tokutei_sector as string,
        sub_sector:
          typeof reqJson.sub_sector === "string" ? reqJson.sub_sector : null,
        prefecture: job.prefecture as string,
        city: (job.city as string | null) ?? null,
        required_jlpt: job.required_jlpt as string,
        accept_jft_basic: Boolean(reqJson.accept_jft_basic),
        preferred_gender,
        headcount: Number(job.headcount),
        base_salary_jpy:
          typeof job.base_salary_jpy === "number" ? job.base_salary_jpy : null,
        housing_support: Boolean(job.housing_support),
        order_type:
          typeof reqJson.order_type === "string" ? reqJson.order_type : null,
        target_nationality:
          typeof reqJson.target_nationality === "string"
            ? reqJson.target_nationality
            : null,
        deadline_at: (job.deadline_at as string | null) ?? null,
      };
    }

    const result = await generateMarketingContent(
      {
        jobOrder: jobOrderContext,
        customTopic: input.customTopic,
        language: input.language,
        platform: input.platform,
        tone: input.tone,
        extraNotes: input.extraNotes,
      },
      { supabase: ctx.supabase, userId: ctx.user.id },
      { quick: input.quick === true }
    );

    return NextResponse.json({
      ok: true,
      data: result,
      meta: {
        isFallback: Boolean(result.isFallback),
        fallbackReason: result.fallbackReason ?? null,
        model: result.model,
      },
    });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    if (error instanceof GeminiServiceError) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: error.code,
            message: error.message,
            hint: error.hint,
          },
        },
        { status: error.httpStatus }
      );
    }
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "MARKETING_CONTENT_ERROR",
          message: "Không thể tạo nội dung Marketing lúc này.",
        },
      },
      { status: 500 }
    );
  }
}
