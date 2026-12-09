import { NextResponse } from "next/server";
import { fetchOverviewMetrics } from "@/lib/dashboard/queries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const result = await fetchOverviewMetrics();

  if (result.status === "error") {
    const httpStatus =
      result.code === "UNAUTHENTICATED" || result.code === "SESSION_EXPIRED"
        ? 401
        : result.code === "FORBIDDEN" ||
            result.code === "ACCOUNT_INACTIVE" ||
            result.code === "AUTH_OR_RLS_DENIED"
          ? 403
          : result.code === "MISSING_CONFIG" || result.code === "SCHEMA_NOT_READY"
            ? 503
            : 500;
    return NextResponse.json(
      {
        ok: false,
        status: "error",
        error: {
          code: result.code,
          message: result.message,
          hint: result.hint,
        },
      },
      { status: httpStatus }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      status: result.status,
      data: result.data,
    },
    { status: 200 }
  );
}
