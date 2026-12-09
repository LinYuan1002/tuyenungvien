import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requireRole } from "@/lib/auth/session";
import { decryptApiKey } from "@/modules/ai-providers/crypto";
import { testSocialCredentialsLive } from "@/modules/omnichannel/channel-credentials";

export const runtime = "nodejs";
export const maxDuration = 60;

const testSchema = z.union([
  z.object({
    accountId: z.string().uuid(),
  }),
  z.object({
    channelCode: z.enum(["whatsapp", "messenger", "instagram", "zalo_oa"]),
    externalAccountId: z.string().trim().min(2).max(120),
    accessToken: z.string().trim().min(10).max(2000),
  }),
]);

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole(["SUPER_ADMIN", "ADMIN"]);
    const body = await request.json().catch(() => null);
    const parsed = testSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Vui lòng nhập đầy đủ ID trang/số và Access Token để kiểm tra.",
          },
        },
        { status: 400 }
      );
    }

    let channelCode: "whatsapp" | "messenger" | "instagram" | "zalo_oa";
    let externalAccountId: string;
    let accessToken: string;

    if ("accountId" in parsed.data) {
      const { data, error } = await ctx.supabase
        .from("channel_accounts")
        .select(
          "external_account_id, metadata, communication_channels(code)"
        )
        .eq("id", parsed.data.accountId)
        .maybeSingle();

      const meta =
        data?.metadata && typeof data.metadata === "object"
          ? (data.metadata as Record<string, unknown>)
          : null;
      const ch = data?.communication_channels as unknown as {
        code?: string;
      } | null;

      if (
        error ||
        !data ||
        !meta ||
        typeof meta.encrypted_token !== "string" ||
        !ch?.code
      ) {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: "NOT_FOUND",
              message: "Không tìm thấy thông tin token đã lưu cho tài khoản này.",
            },
          },
          { status: 404 }
        );
      }

      channelCode = ch.code as "whatsapp" | "messenger" | "instagram" | "zalo_oa";
      externalAccountId = data.external_account_id as string;
      accessToken = decryptApiKey(meta.encrypted_token);
    } else {
      channelCode = parsed.data.channelCode;
      externalAccountId = parsed.data.externalAccountId;
      accessToken = parsed.data.accessToken;
    }

    const result = await testSocialCredentialsLive({
      channelCode,
      externalAccountId,
      accessToken,
    });

    if (!result.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "SOCIAL_TEST_FAILED",
            message: result.message,
          },
        },
        { status: 400 }
      );
    }

    return NextResponse.json({ ok: true, data: result });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "SOCIAL_TEST_ERROR",
          message: "Lỗi khi kiểm tra kết nối mạng xã hội.",
        },
      },
      { status: 500 }
    );
  }
}
