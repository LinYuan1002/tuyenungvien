import { NextResponse } from "next/server";
import { AuthError, authErrorToResponse, requirePermission } from "@/lib/auth/session";
import { loadInboxThreads } from "@/modules/omnichannel/inbox-queries";

export const runtime = "nodejs";

export async function GET() {
  try {
    const ctx = await requirePermission("conversations:write");
    const { threads, candidates } = await loadInboxThreads(ctx.supabase);

    return NextResponse.json({
      ok: true,
      data: {
        role: ctx.role,
        threads,
        candidates,
      },
    });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      { ok: false, error: { code: "INBOX_THREADS_ERROR", message: "Không thể tải danh sách hội thoại." } },
      { status: 500 }
    );
  }
}
