import { NextRequest, NextResponse } from "next/server";
import { AuthError, authErrorToResponse, requireRole } from "@/lib/auth/session";
import { GeminiServiceError } from "@/lib/ai/gemini";
import { getMarketingVideoStatus } from "@/modules/marketing/service";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    await requireRole(["SUPER_ADMIN", "ADMIN", "RECRUITER", "CONSULTANT"]);

    const interactionId =
      request.nextUrl.searchParams.get("interactionId")?.trim() ?? "";

    if (!interactionId) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "MISSING_INTERACTION_ID",
            message: "Thiếu mã tiến trình video (interactionId).",
          },
        },
        { status: 400 }
      );
    }

    const status = await getMarketingVideoStatus(interactionId);

    // If Gemini returned a URI instead of inline base64, fetch it server-side so GEMINI_API_KEY stays private
    if (status.status === "completed" && !status.videoDataUrl && status.videoUri) {
      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (apiKey && status.videoUri.startsWith("https://")) {
        const mediaRes = await fetch(status.videoUri, {
          headers: { "x-goog-api-key": apiKey },
        });
        if (mediaRes.ok) {
          const arrayBuffer = await mediaRes.arrayBuffer();
          const base64 = Buffer.from(arrayBuffer).toString("base64");
          const mimeType = status.mimeType || "video/mp4";
          return NextResponse.json({
            ok: true,
            data: {
              interactionId: status.interactionId,
              status: "completed",
              mimeType,
              videoDataUrl: `data:${mimeType};base64,${base64}`,
            },
          });
        }
      }
    }

    return NextResponse.json({ ok: true, data: status });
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
          code: "MARKETING_VIDEO_STATUS_ERROR",
          message: "Không thể kiểm tra trạng thái video.",
        },
      },
      { status: 500 }
    );
  }
}
