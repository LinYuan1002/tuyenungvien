import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import type { HealthResponse } from "@/types/domain";

/**
 * Public liveness probe. Intentionally returns minimal information only
 * (no environment name, no integration/configuration flags).
 */
export async function GET() {
  const payload: HealthResponse = {
    status: "ok",
    app: env.NEXT_PUBLIC_APP_NAME,
    timestamp: new Date().toISOString(),
  };

  return NextResponse.json(payload, { status: 200 });
}
