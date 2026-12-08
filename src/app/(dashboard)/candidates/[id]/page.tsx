import Link from "next/link";
import { resolveServerSupabase } from "@/lib/supabase/resolve-client";
import { uuidParamSchema } from "@/modules/candidates/schema";
import { getCandidateDetail } from "@/modules/candidates/service";
import { SupabaseServiceError } from "@/lib/supabase/errors";
import { ErrorState } from "@/components/shared/data-states";
import { CandidateDetailClient } from "@/components/candidates/candidate-detail-client";

export const dynamic = "force-dynamic";

export default async function CandidateDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const parsedId = uuidParamSchema.safeParse(id);

  if (!parsedId.success) {
    return (
      <div className="space-y-4">
        <ErrorState
          code="INVALID_ID"
          message="Mã định danh ứng viên không đúng định dạng UUID."
          hint="Quay lại danh sách ứng viên và chọn một hồ sơ hợp lệ."
        />
        <Link
          href="/candidates"
          className="inline-block text-xs font-semibold text-teal-700 hover:underline"
        >
          ← Quay lại danh sách Candidates
        </Link>
      </div>
    );
  }

  try {
    const { supabase } = await resolveServerSupabase();
    const detail = await getCandidateDetail(supabase, parsedId.data);
    return <CandidateDetailClient initialData={detail} />;
  } catch (error) {
    const err =
      error instanceof SupabaseServiceError
        ? error
        : {
            code: "UNKNOWN_ERROR",
            message: "Không thể tải chi tiết hồ sơ ứng viên.",
            hint: "Kiểm tra kết nối Supabase và SQL migration.",
          };

    return (
      <div className="space-y-4">
        <ErrorState code={err.code} message={err.message} hint={err.hint} />
        <Link
          href="/candidates"
          className="inline-block text-xs font-semibold text-teal-700 hover:underline"
        >
          ← Quay lại danh sách Candidates
        </Link>
      </div>
    );
  }
}
