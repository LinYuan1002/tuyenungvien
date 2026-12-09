import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requireRole } from "@/lib/auth/session";
import { JLPT_LEVELS } from "@/lib/utils/tokutei";

export const runtime = "nodejs";

const JOB_ORDER_STATUSES = ["draft", "open", "paused", "filled", "closed"] as const;
const uuidSchema = z.string().uuid("ID đơn tuyển dụng không hợp lệ.");

const updateJobOrderSchema = z.object({
  order_code: z
    .string()
    .trim()
    .min(1, "Mã đơn không được để trống.")
    .max(50)
    .transform((v) => v.toUpperCase())
    .optional(),
  title: z.string().trim().min(2).max(200).optional(),
  company_name: z.string().trim().min(2).max(200).optional(),
  rso_name: z
    .string()
    .trim()
    .max(200)
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null))
    .optional(),
  tokutei_sector: z.string().trim().min(1).max(100).optional(),
  prefecture: z.string().trim().min(1).max(100).optional(),
  city: z
    .string()
    .trim()
    .max(100)
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null))
    .optional(),
  required_jlpt: z.enum(JLPT_LEVELS).optional(),
  headcount: z.coerce.number().int().min(1).max(9999).optional(),
  base_salary_jpy: z
    .union([z.coerce.number().int().positive("Lương cơ bản phải lớn hơn 0."), z.literal(""), z.null()])
    .transform((v) => (typeof v === "number" && Number.isFinite(v) ? v : null))
    .optional(),
  housing_support: z.boolean().optional(),
  status: z.enum(JOB_ORDER_STATUSES).optional(),
  deadline_at: z
    .string()
    .trim()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), {
      message: "Hạn nộp phải theo định dạng YYYY-MM-DD.",
    })
    .optional(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole(["SUPER_ADMIN", "ADMIN"]);
    const { id } = await context.params;
    const idCheck = uuidSchema.safeParse(id);
    if (!idCheck.success) {
      return NextResponse.json(
        { ok: false, error: { code: "INVALID_ID", message: "ID đơn tuyển dụng không hợp lệ." } },
        { status: 400 }
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = updateJobOrderSchema.safeParse(body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: firstIssue?.message ?? "Dữ liệu cập nhật đơn tuyển không hợp lệ.",
            details: parsed.error.flatten().fieldErrors,
          },
        },
        { status: 400 }
      );
    }

    const updates = Object.fromEntries(
      Object.entries(parsed.data).filter(([, value]) => value !== undefined)
    );
    if (Object.keys(updates).length === 0) {
      return NextResponse.json(
        { ok: false, error: { code: "EMPTY_UPDATE", message: "Không có trường dữ liệu nào cần cập nhật." } },
        { status: 400 }
      );
    }

    const { data, error } = await ctx.supabase
      .from("job_orders")
      .update(updates)
      .eq("id", idCheck.data)
      .select(
        "id, order_code, title, company_name, rso_name, tokutei_sector, prefecture, city, required_jlpt, headcount, base_salary_jpy, housing_support, status, deadline_at, created_at"
      )
      .single();

    if (error) {
      if (error.code === "23505") {
        return NextResponse.json(
          { ok: false, error: { code: "DUPLICATE_ORDER_CODE", message: "Mã đơn tuyển dụng đã tồn tại." } },
          { status: 409 }
        );
      }
      if (error.code === "PGRST116") {
        return NextResponse.json(
          { ok: false, error: { code: "NOT_FOUND", message: "Không tìm thấy đơn tuyển dụng." } },
          { status: 404 }
        );
      }
      return NextResponse.json(
        { ok: false, error: { code: "JOB_ORDER_UPDATE_FAILED", message: error.message || "Không thể cập nhật đơn tuyển." } },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, data });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      { ok: false, error: { code: "JOB_ORDER_UPDATE_ERROR", message: "Lỗi khi cập nhật đơn tuyển dụng." } },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireRole(["SUPER_ADMIN", "ADMIN"]);
    const { id } = await context.params;
    const idCheck = uuidSchema.safeParse(id);
    if (!idCheck.success) {
      return NextResponse.json(
        { ok: false, error: { code: "INVALID_ID", message: "ID đơn tuyển dụng không hợp lệ." } },
        { status: 400 }
      );
    }

    const { error } = await ctx.supabase
      .from("job_orders")
      .delete()
      .eq("id", idCheck.data);

    if (error) {
      return NextResponse.json(
        { ok: false, error: { code: "JOB_ORDER_DELETE_FAILED", message: error.message || "Không thể xóa đơn tuyển dụng." } },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, data: { id: idCheck.data } });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      { ok: false, error: { code: "JOB_ORDER_DELETE_ERROR", message: "Lỗi khi xóa đơn tuyển dụng." } },
      { status: 500 }
    );
  }
}
