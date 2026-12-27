import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requireRole } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  SocialDiscoveryError,
  discoverSocialAccountsForUi,
} from "@/modules/omnichannel/social-discovery";

export const runtime = "nodejs";
export const maxDuration = 30;

const discoverSchema = z.object({
  channelCode: z.enum([
    "meta",
    "messenger",
    "instagram",
    "whatsapp",
    "zalo_oa",
  ]),
  accessToken: z
    .string()
    .trim()
    .min(10, "Access Token quá ngắn — hãy dán token đầy đủ.")
    .max(2000, "Access Token quá dài."),
});

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole(["SUPER_ADMIN", "ADMIN"]);

    const rate = checkRateLimit(
      `${ctx.user.id}:channels:discover`,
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
        429
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = discoverSchema.safeParse(body);
    if (!parsed.success) {
      return jsonNoStore(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message:
              parsed.error.issues[0]?.message ??
              "Dữ liệu tự động nhận diện tài khoản không hợp lệ.",
          },
        },
        400
      );
    }

    const result = await discoverSocialAccountsForUi(parsed.data);
    return jsonNoStore({
      ok: true,
      data: {
        candidates: result.candidates,
        warnings: result.warnings,
      },
    });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    if (error instanceof SocialDiscoveryError) {
      return jsonNoStore(
        {
          ok: false,
          error: { code: error.code, message: error.message },
        },
        400
      );
    }
    return jsonNoStore(
      {
        ok: false,
        error: {
          code: "SOCIAL_DISCOVERY_ERROR",
          message:
            "Không thể tự động nhận diện tài khoản mạng xã hội. Vui lòng thử lại hoặc kết nối thủ công.",
        },
      },
      500
    );
  }
}
