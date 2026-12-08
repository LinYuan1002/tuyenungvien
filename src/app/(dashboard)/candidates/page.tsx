import { CandidatesClient } from "@/components/candidates/candidates-client";

export const dynamic = "force-dynamic";

export default async function CandidatesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q } = await searchParams;
  return <CandidatesClient initialQuery={q ?? ""} />;
}
