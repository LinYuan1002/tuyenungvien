import { NextResponse } from "next/server";
import {
  AuthError,
  authErrorToResponse,
  requireAuth,
} from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { profile } = await requireAuth();
    return NextResponse.json(
      {
        ok: true,
        user: {
          id: profile.id,
          email: profile.email,
          fullName: profile.fullName,
          role: profile.role,
          isActive: profile.isActive,
        },
      },
      { status: 200 }
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return authErrorToResponse(error);
    }
    return NextResponse.json(
      {
        ok: false,
        error: { code: "UNAUTHENTICATED", message: "Chưa đăng nhập." },
      },
      { status: 401 }
    );
  }
}
