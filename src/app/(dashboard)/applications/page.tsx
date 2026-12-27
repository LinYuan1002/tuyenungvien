import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/**
 * Legacy route kept for bookmarks/integrations.
 * Applications (hồ sơ ứng tuyển) now live inside the unified Candidates workspace
 * so candidate profiles and per-job applications are no longer duplicated.
 */
export default function ApplicationsPage() {
  redirect("/candidates?view=applications");
}
