import { OverviewClient } from "@/components/dashboard/overview-client";
import { fetchOverviewMetrics } from "@/lib/dashboard/queries";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  // Server-render the first paint with real data instead of shipping a loading
  // skeleton and waiting for a client -> API -> Supabase waterfall.
  const result = await fetchOverviewMetrics();
  return <OverviewClient initialResult={result} />;
}
