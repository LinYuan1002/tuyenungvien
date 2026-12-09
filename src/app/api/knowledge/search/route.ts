import { NextRequest, NextResponse } from "next/server";
import { AuthError, authErrorToResponse, requireAuth } from "@/lib/auth/session";
import { retrieveApprovedKnowledge } from "@/modules/knowledge/retrieval";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireAuth();
    const { searchParams } = new URL(request.url);
    const query = (searchParams.get("q") ?? "").trim();
    const tokuteiSector = searchParams.get("sector")?.trim() || null;
    const languageCode = searchParams.get("lang")?.trim() || null;
    const limitParam = Number(searchParams.get("limit") ?? "5");
    const limit = Number.isFinite(limitParam) ? limitParam : 5;

    const result = await retrieveApprovedKnowledge(ctx.supabase, {
      query,
      tokuteiSector,
      languageCode,
      limit,
    });

    return NextResponse.json({
      ok: true,
      data: {
        query,
        source: result.source,
        approvedOnly: true,
        count: result.chunks.length,
        chunks: result.chunks,
      },
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return authErrorToResponse(error);
    }
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "KNOWLEDGE_SEARCH_FAILED",
          message: "Không thể truy vấn Knowledge Base lúc này.",
        },
      },
      { status: 500 }
    );
  }
}
