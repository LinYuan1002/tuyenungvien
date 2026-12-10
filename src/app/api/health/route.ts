import { NextResponse } from "next/server";
import {
  env,
  getDeploymentEnvironment,
  getIntegrationStatus,
} from "@/lib/env";
import type { HealthResponse } from "@/types/domain";

export async function GET() {
  const payload: HealthResponse = {
    status: "ok",
    app: env.NEXT_PUBLIC_APP_NAME,
    timestamp: new Date().toISOString(),
    environment: getDeploymentEnvironment(),
    integrations: getIntegrationStatus(),
  };

  return NextResponse.json(payload, { status: 200 });
}
