import { NextResponse } from "next/server";
import {
  AuthError,
  authErrorToResponse,
  requirePermission,
} from "@/lib/auth/session";
import {
  GeminiServiceError,
  getGeminiModel,
  testGeminiConnection,
} from "@/lib/ai/gemini";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  const model = getGeminiModel();

  try {
    await requirePermission("system:diagnostics");
    const result = await testGeminiConnection(model);
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof AuthError) {
      return authErrorToResponse(error);
    }
    if (error instanceof GeminiServiceError) {
      return NextResponse.json(
        {
          ok: false,
          model,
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
        model,
        error: {
          code: "UNKNOWN_ERROR",
          message: "Lỗi không xác định khi kiểm tra kết nối Gemini API.",
          hint: "Kiểm tra lại cấu hình biến môi trường và log server.",
        },
      },
      { status: 500 }
    );
  }
}
