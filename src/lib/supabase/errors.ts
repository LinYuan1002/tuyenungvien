import "server-only";
import type { PostgrestError } from "@supabase/supabase-js";

export type SupabaseErrorCode =
  | "MISSING_CONFIG"
  | "AUTH_OR_RLS_DENIED"
  | "NOT_FOUND"
  | "CONFLICT"
  | "INVALID_INPUT"
  | "SCHEMA_NOT_READY"
  | "NETWORK_ERROR"
  | "UNKNOWN_ERROR";

export class SupabaseServiceError extends Error {
  readonly code: SupabaseErrorCode;
  readonly httpStatus: number;
  readonly hint: string;

  constructor(options: {
    code: SupabaseErrorCode;
    message: string;
    httpStatus: number;
    hint: string;
    cause?: unknown;
  }) {
    super(options.message, { cause: options.cause });
    this.name = "SupabaseServiceError";
    this.code = options.code;
    this.httpStatus = options.httpStatus;
    this.hint = options.hint;
  }
}

export function classifyPostgrestError(
  error: PostgrestError,
  entityName = "bản ghi"
): SupabaseServiceError {
  const code = error.code ?? "";
  const msg = (error.message ?? "").toLowerCase();

  // Table / relation does not exist (migration not applied yet)
  if (code === "42P01" || code === "PGRST205" || msg.includes("could not find the table")) {
    return new SupabaseServiceError({
      code: "SCHEMA_NOT_READY",
      message: "Bảng dữ liệu chưa tồn tại trên Supabase (chưa chạy database migration).",
      httpStatus: 503,
      hint: "Phê duyệt và chạy SQL migration trong supabase/migrations/ trước khi thao tác dữ liệu.",
      cause: error,
    });
  }

  // Row not found (single() returned 0 rows)
  if (code === "PGRST116") {
    return new SupabaseServiceError({
      code: "NOT_FOUND",
      message: `Không tìm thấy ${entityName} theo mã yêu cầu.`,
      httpStatus: 404,
      hint: "Kiểm tra lại UUID hoặc quyền truy cập đối với bản ghi này.",
      cause: error,
    });
  }

  // RLS / Permission denied
  if (code === "42501" || msg.includes("row-level security") || msg.includes("permission denied")) {
    return new SupabaseServiceError({
      code: "AUTH_OR_RLS_DENIED",
      message: "Bạn không có quyền thực hiện thao tác này theo chính sách bảo mật (RLS / RBAC).",
      httpStatus: 403,
      hint: "Đảm bảo đã đăng nhập bằng tài khoản có vai trò phù hợp trong bảng profiles.",
      cause: error,
    });
  }

  // Unique constraint violation
  if (code === "23505") {
    return new SupabaseServiceError({
      code: "CONFLICT",
      message: `Dữ liệu ${entityName} bị trùng lặp (vi phạm ràng buộc duy nhất).`,
      httpStatus: 409,
      hint: "Kiểm tra các trường duy nhất như email, mã hồ sơ hoặc số điện thoại.",
      cause: error,
    });
  }

  // Invalid UUID / check constraint / foreign key
  if (code === "22P02" || code === "23502" || code === "23503" || code === "23514") {
    return new SupabaseServiceError({
      code: "INVALID_INPUT",
      message: `Dữ liệu đầu vào không hợp lệ cho ${entityName}: ${error.message}`,
      httpStatus: 400,
      hint: "Kiểm tra định dạng UUID, khóa ngoại và các giá trị enum hợp lệ.",
      cause: error,
    });
  }

  return new SupabaseServiceError({
    code: "UNKNOWN_ERROR",
    message: `Lỗi truy vấn Supabase: ${error.message}`,
    httpStatus: 500,
    hint: "Kiểm tra kết nối Supabase và log server để xem chi tiết.",
    cause: error,
  });
}
