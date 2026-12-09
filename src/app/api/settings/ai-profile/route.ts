import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requireAuth } from "@/lib/auth/session";
import { DEFAULT_USER_AI_PROFILE } from "@/modules/ai-providers/profile";

export const runtime = "nodejs";

const upsertProfileSchema = z.object({
  assistantName: z
    .string()
    .trim()
    .min(2, "Tên trợ lý AI cần ít nhất 2 ký tự.")
    .max(100),
  personaStyle: z
    .enum(["friendly", "professional", "energetic", "concise"])
    .default("friendly"),
  defaultLanguage: z.enum(["id", "vi", "ja", "en"]).default("id"),
  contactSignature: z
    .string()
    .trim()
    .max(300)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  customInstructions: z
    .string()
    .trim()
    .max(2000)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  isEnabled: z.boolean().default(true),
});

export async function GET() {
  try {
    const ctx = await requireAuth();
    const { data, error } = await ctx.supabase
      .from("user_ai_profiles")
      .select(
        "assistant_name, persona_style, default_language, contact_signature, custom_instructions, is_enabled, updated_at"
      )
      .eq("user_id", ctx.user.id)
      .maybeSingle();

    if (error) {
      if (
        error.code === "42P01" ||
        error.message?.toLowerCase().includes("user_ai_profiles")
      ) {
        return NextResponse.json({
          ok: true,
          data: {
            migrationRequired: true,
            profile: DEFAULT_USER_AI_PROFILE,
          },
        });
      }
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "AI_PROFILE_GET_FAILED",
            message: error.message || "Không thể tải hồ sơ cá nhân hóa AI.",
          },
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      data: {
        migrationRequired: false,
        profile: data
          ? {
              assistantName: data.assistant_name as string,
              personaStyle: data.persona_style as string,
              defaultLanguage: data.default_language as string,
              contactSignature: (data.contact_signature as string | null) ?? "",
              customInstructions:
                (data.custom_instructions as string | null) ?? "",
              isEnabled: Boolean(data.is_enabled),
            }
          : {
              ...DEFAULT_USER_AI_PROFILE,
              contactSignature: "",
              customInstructions: "",
            },
      },
    });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "AI_PROFILE_GET_ERROR",
          message: "Lỗi khi tải hồ sơ cá nhân hóa AI.",
        },
      },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const ctx = await requireAuth();
    const body = await request.json().catch(() => null);
    const parsed = upsertProfileSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message:
              parsed.error.issues[0]?.message ??
              "Dữ liệu cá nhân hóa AI không hợp lệ.",
          },
        },
        { status: 400 }
      );
    }

    const input = parsed.data;
    const { data, error } = await ctx.supabase
      .from("user_ai_profiles")
      .upsert(
        {
          user_id: ctx.user.id,
          assistant_name: input.assistantName,
          persona_style: input.personaStyle,
          default_language: input.defaultLanguage,
          contact_signature: input.contactSignature,
          custom_instructions: input.customInstructions,
          is_enabled: input.isEnabled,
        },
        { onConflict: "user_id" }
      )
      .select(
        "assistant_name, persona_style, default_language, contact_signature, custom_instructions, is_enabled"
      )
      .single();

    if (error) {
      if (
        error.code === "42P01" ||
        error.message?.toLowerCase().includes("user_ai_profiles")
      ) {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: "MIGRATION_REQUIRED",
              message:
                "Chưa chạy migration 0007 (bảng user_ai_profiles) trên Supabase.",
            },
          },
          { status: 503 }
        );
      }
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "AI_PROFILE_SAVE_FAILED",
            message: error.message || "Không thể lưu cấu hình cá nhân hóa AI.",
          },
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      data: {
        assistantName: data.assistant_name,
        personaStyle: data.persona_style,
        defaultLanguage: data.default_language,
        contactSignature: data.contact_signature ?? "",
        customInstructions: data.custom_instructions ?? "",
        isEnabled: Boolean(data.is_enabled),
      },
    });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "AI_PROFILE_SAVE_ERROR",
          message: "Lỗi khi lưu hồ sơ cá nhân hóa AI.",
        },
      },
      { status: 500 }
    );
  }
}
