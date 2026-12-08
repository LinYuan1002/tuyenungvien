import { NextResponse } from "next/server";
import { env, getIntegrationStatus } from "@/lib/env";
import type { HealthResponse } from "@/types/domain";

export async function GET() {
  const payload: HealthResponse = {
    status: "ok",
    app: env.NEXT_PUBLIC_APP_NAME,
    timestamp: new Date().toISOString(),
    environment: env.NODE_ENV,
    integrations: getIntegrationStatus(),
  };

  return NextResponse.json(payload, { status: 200 });
}
