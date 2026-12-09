import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { GeminiServiceError } from "@/lib/ai/gemini";
import { AuthError, authErrorToResponse, requirePermission } from "@/lib/auth/session";
import { ingestWebsiteChatInbound } from "@/modules/omnichannel/website-chat-service";

export const runtime = "nodejs";
export const maxDuration = 60;

const inboundSchema = z.object({
  candidateId: z.string().uuid("candidateId phải là UUID hợp lệ."),
  messageContent: z.string().trim().min(1, "Nội dung tin nhắn không được để trống.").max(5000),
  senderName: z.string().trim().max(160).optional().nullable(),
  externalThreadId: z.string().trim().max(120).optional().nullable(),
  externalMessageId: z.string().trim().max(160).optional().nullable(),
  candidateLanguageHint: z.string().trim().max(16).optional().nullable(),
  generateAiDraft: z.boolean().optional().default(true),
});

export async function POST(request: NextRequest) {
  try {
    const ctx = await requirePermission("conversations:write");
    const body = await request.json().catch(() => null);
    const parsed = inboundSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Dữ liệu tin nhắn Website Chat không hợp lệ.",
            details: parsed.error.flatten(),
          },
        },
        { status: 400 }
      );
    }

    const result = await ingestWebsiteChatInbound(ctx, parsed.data);
    return NextResponse.json({ ok: true, data: result });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    if (error instanceof GeminiServiceError) {
      return NextResponse.json(
        { ok: false, error: { code: error.code, message: error.message, hint: error.hint } },
        { status: error.httpStatus }
      );
    }
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "WEBSITE_CHAT_INBOUND_ERROR",
          message: error instanceof Error ? error.message : "Không thể xử lý tin nhắn Website Chat.",
        },
      },
      { status: 500 }
    );
  }
}
