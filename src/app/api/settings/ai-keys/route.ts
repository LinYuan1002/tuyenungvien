import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requireAuth } from "@/lib/auth/session";
import { encryptApiKey, maskApiKey } from "@/modules/ai-providers/crypto";

export const runtime = "nodejs";

const createKeySchema = z.object({
  provider: z.enum(["gemini", "openrouter"]),
  label: z.string().trim().min(2, "Tên gợi nhớ cần ít nhất 2 ký tự.").max(80),
  modelName: z.string().trim().min(2, "Vui lòng chọn hoặc nhập tên model.").max(120),
  apiKey: z.string().trim().min(10, "API Key không hợp lệ (quá ngắn).").max(400),
  isDefault: z.boolean().default(true),
});

export async function GET() {
  try {
    const ctx = await requireAuth();
    const { data, error } = await ctx.supabase
      .from("user_ai_connections")
      .select(
        "id, provider, label, model_name, masked_key, is_default, is_active, created_at, updated_at"
      )
      .eq("user_id", ctx.user.id)
      .order("created_at", { ascending: false });

    if (error) {
      // Friendly message if migration 0006 hasn't been executed yet
      if (
        error.code === "42P01" ||
        error.message?.toLowerCase().includes("user_ai_connections")
      ) {
        return NextResponse.json({
          ok: true,
          data: {
            migrationRequired: true,
            keys: [],
          },
        });
      }
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "AI_KEYS_LIST_FAILED",
            message: "Không thể tải danh sách API key của bạn.",
          },
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      data: {
        migrationRequired: false,
        keys: data ?? [],
      },
    });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "AI_KEYS_LIST_ERROR",
          message: "Lỗi khi tải cấu hình AI cá nhân.",
        },
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireAuth();
    const body = await request.json().catch(() => null);
    const parsed = createKeySchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message:
              parsed.error.issues[0]?.message ?? "Dữ liệu API key không hợp lệ.",
          },
        },
        { status: 400 }
      );
    }

    const input = parsed.data;
    const encryptedApiKey = encryptApiKey(input.apiKey);
    const maskedKey = maskApiKey(input.apiKey);

    let previousDefaultIds: string[] = [];
    if (input.isDefault) {
      const { data: prevDefaults } = await ctx.supabase
        .from("user_ai_connections")
        .select("id")
        .eq("user_id", ctx.user.id)
        .eq("is_default", true);
      previousDefaultIds = (prevDefaults ?? []).map((row) => row.id as string);
      if (previousDefaultIds.length > 0) {
        const { error: resetErr } = await ctx.supabase
          .from("user_ai_connections")
          .update({ is_default: false })
          .eq("user_id", ctx.user.id)
          .in("id", previousDefaultIds);
        if (resetErr) {
          return NextResponse.json(
            {
              ok: false,
              error: {
                code: "AI_KEY_CREATE_FAILED",
                message: "Không thể lưu API key.",
              },
            },
            { status: 500 }
          );
        }
      }
    }

    const { data, error } = await ctx.supabase
      .from("user_ai_connections")
      .insert({
        user_id: ctx.user.id,
        provider: input.provider,
        label: input.label,
        model_name: input.modelName,
        encrypted_api_key: encryptedApiKey,
        masked_key: maskedKey,
        is_default: input.isDefault,
        is_active: true,
      })
      .select(
        "id, provider, label, model_name, masked_key, is_default, is_active, created_at, updated_at"
      )
      .single();

    if (error) {
      if (input.isDefault && previousDefaultIds.length > 0) {
        // Best-effort rollback so a failed insert never leaves the user without a default key.
        await ctx.supabase
          .from("user_ai_connections")
          .update({ is_default: true })
          .eq("user_id", ctx.user.id)
          .in("id", previousDefaultIds);
      }
      if (
        error.code === "42P01" ||
        error.message?.toLowerCase().includes("user_ai_connections")
      ) {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: "MIGRATION_REQUIRED",
              message:
                "Chưa chạy migration 0006 (bảng user_ai_connections) trên Supabase.",
            },
          },
          { status: 503 }
        );
      }
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "AI_KEY_CREATE_FAILED",
            message: "Không thể lưu API key.",
          },
        },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, data }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "AI_KEY_CREATE_ERROR",
          message: "Lỗi khi lưu API key.",
        },
      },
      { status: 500 }
    );
  }
}
