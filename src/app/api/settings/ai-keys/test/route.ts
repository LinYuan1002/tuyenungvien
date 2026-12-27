import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requireAuth } from "@/lib/auth/session";
import { sanitizeGeminiErrorDetail } from "@/lib/ai/gemini";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { decryptApiKey } from "@/modules/ai-providers/crypto";
import { testProviderConnection } from "@/modules/ai-providers/client";
import type { AiProviderCode } from "@/modules/ai-providers/registry";

export const runtime = "nodejs";
export const maxDuration = 60;

const testSchema = z.union([
  z.object({
    connectionId: z.string().uuid(),
  }),
  z.object({
    provider: z.enum(["gemini", "openrouter"]),
    apiKey: z.string().trim().min(10),
    modelName: z.string().trim().min(2).max(120),
  }),
]);

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireAuth();
    const rate = checkRateLimit(`${ctx.user.id}:settings:ai-key-test`, 15, 60_000);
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
    const parsed = testSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Vui lòng nhập đầy đủ nhà cung cấp, model và API Key để kiểm tra.",
          },
        },
        { status: 400 }
      );
    }

    let provider: AiProviderCode;
    let apiKey: string;
    let modelName: string;

    if ("connectionId" in parsed.data) {
      const { data, error } = await ctx.supabase
        .from("user_ai_connections")
        .select("provider, model_name, encrypted_api_key")
        .eq("id", parsed.data.connectionId)
        .eq("user_id", ctx.user.id)
        .maybeSingle();

      if (error || !data?.encrypted_api_key) {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: "NOT_FOUND",
              message: "Không tìm thấy API key cần kiểm tra.",
            },
          },
          { status: 404 }
        );
      }

      provider = data.provider as AiProviderCode;
      modelName = data.model_name as string;
      apiKey = decryptApiKey(data.encrypted_api_key as string);
    } else {
      provider = parsed.data.provider;
      apiKey = parsed.data.apiKey;
      modelName = parsed.data.modelName;
    }

    const result = await testProviderConnection({
      provider,
      apiKey,
      modelName,
    });

    return NextResponse.json({ ok: true, data: result });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "AI_KEY_TEST_FAILED",
          message:
            error instanceof Error
              ? sanitizeGeminiErrorDetail(error.message) ||
                "Kiểm tra kết nối API key thất bại."
              : "Kiểm tra kết nối API key thất bại.",
        },
      },
      { status: 400 }
    );
  }
}
