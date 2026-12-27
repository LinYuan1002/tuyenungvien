import {
  CandidatesClient,
  type InitialCandidatesState,
} from "@/components/candidates/candidates-client";
import { AuthError } from "@/lib/auth/session";
import { SupabaseServiceError } from "@/lib/supabase/errors";
import { resolveServerSupabase } from "@/lib/supabase/resolve-client";
import { listCandidatesQuerySchema } from "@/modules/candidates/schema";
import { listCandidates } from "@/modules/candidates/service";
import { fetchApplications, type ApplicationRow } from "@/lib/dashboard/queries";

export const dynamic = "force-dynamic";

function toErrorState(error: unknown): InitialCandidatesState {
  if (error instanceof AuthError) {
    return {
      status: "error",
      code: error.code,
      message: error.message,
      hint: "Vui lòng đăng nhập lại hoặc liên hệ quản trị viên để được cấp quyền.",
    };
  }
  if (error instanceof SupabaseServiceError) {
    return {
      status: "error",
      code: error.code,
      message: error.message,
      hint: error.hint,
    };
  }
  return {
    status: "error",
    code: "UNKNOWN_ERROR",
    message: "Không thể tải danh sách ứng viên từ Supabase.",
    hint: "Kiểm tra kết nối Supabase và đảm bảo đã chạy SQL migrations.",
  };
}

export default async function CandidatesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; view?: string }>;
}) {
  const { q, view } = await searchParams;
  const initialView = view === "applications" ? "applications" : "candidates";
  const initialQuery = q ?? "";

  // Prefetch the first screen on the server so the browser renders data on the
  // first HTML payload instead of a skeleton + client fetch waterfall.
  let initialCandidates: InitialCandidatesState | undefined;
  let initialApplications: ApplicationRow[] | undefined;

  try {
    const parsed = listCandidatesQuerySchema.safeParse({
      q: initialQuery,
      limit: "50",
      offset: "0",
    });

    if (!parsed.success) {
      initialCandidates = {
        status: "error",
        code: "INVALID_QUERY",
        message: "Tham số truy vấn danh sách ứng viên không hợp lệ.",
        hint: "Xóa bộ lọc / từ khóa tìm kiếm và tải lại trang.",
      };
    } else {
      const { supabase } = await resolveServerSupabase();
      const [listResult, appsResult] = await Promise.all([
        listCandidates(supabase, parsed.data),
        initialView === "applications" ? fetchApplications() : Promise.resolve(null),
      ]);

      initialCandidates =
        listResult.items.length === 0
          ? { status: "empty" }
          : {
              status: "success",
              items: listResult.items,
              total: listResult.total,
            };

      if (appsResult && appsResult.status !== "error") {
        initialApplications = appsResult.data;
      }
    }
  } catch (error) {
    initialCandidates = toErrorState(error);
  }

  return (
    <CandidatesClient
      initialQuery={initialQuery}
      initialView={initialView}
      initialCandidates={initialCandidates}
      initialApplications={initialApplications}
    />
  );
}
