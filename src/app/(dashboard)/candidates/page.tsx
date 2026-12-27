import { CandidatesClient } from "@/components/candidates/candidates-client";

export const dynamic = "force-dynamic";

export default async function CandidatesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; view?: string }>;
}) {
  const { q, view } = await searchParams;
  return (
    <CandidatesClient
      initialQuery={q ?? ""}
      initialView={view === "applications" ? "applications" : "candidates"}
    />
  );
}
