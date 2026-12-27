import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requireRole } from "@/lib/auth/session";
import { JLPT_LEVELS, TOKUTEI_SECTORS } from "@/lib/utils/tokutei";

export const runtime = "nodejs";

const JOB_ORDER_STATUSES = ["draft", "open", "paused", "filled", "closed"] as const;
const GENDER_OPTIONS = ["any", "male", "female"] as const;
const uuidSchema = z.string().uuid("ID đơn tuyển dụng không hợp lệ.");

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [yearStr, monthStr, dayStr] = value.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

const headcountSchema = z
  .union([
    z.number(),
    z.string().trim().regex(/^\d+$/, "Số lượng tuyển phải là số nguyên."),
  ])
  .transform((v) => (typeof v === "string" ? Number(v) : v))
  .pipe(
    z
      .number()
      .int("Số lượng tuyển phải là số nguyên.")
      .min(1, "Số lượng tuyển phải lớn hơn 0.")
      .max(9999)
  )
  .optional();

const salarySchema = z
  .union([
    z.number().int().positive("Lương cơ bản phải lớn hơn 0."),
    z
      .string()
      .trim()
      .regex(/^\d+$/, "Lương cơ bản phải là số nguyên dương.")
      .transform(Number)
      .pipe(z.number().int().positive("Lương cơ bản phải lớn hơn 0.")),
    z.literal(""),
    z.null(),
  ])
  .transform((v) =>
    typeof v === "number" && Number.isFinite(v) ? v : null
  )
  .optional();

const SECTOR_NAME_MAP = new Map(
  TOKUTEI_SECTORS.map((s) => [s.code, s.nameVi])
);

const JOB_ORDER_SELECT =
  "id, order_code, title, company_name, rso_name, tokutei_sector, prefecture, city, required_jlpt, headcount, base_salary_jpy, housing_support, status, requirements_json, deadline_at, created_at";

const updateJobOrderSchema = z.object({
  order_code: z
    .string()
    .trim()
    .min(1, "Mã đơn không được để trống.")
    .max(50)
    .transform((v) => v.toUpperCase())
    .optional(),
  title: z.string().trim().min(1).max(200).optional(),
  company_name: z.string().trim().min(1).max(200).optional(),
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
  accept_jft_basic: z.boolean().optional(),
  preferred_gender: z.enum(GENDER_OPTIONS).optional(),
  headcount: headcountSchema,
  base_salary_jpy: salarySchema,
  housing_support: z.boolean().optional(),
  status: z.enum(JOB_ORDER_STATUSES).optional(),
  deadline_at: z
    .string()
    .trim()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine((v) => v === null || isValidIsoDate(v), {
      message: "Hạn nộp phải là ngày hợp lệ theo định dạng YYYY-MM-DD.",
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

    const { preferred_gender, accept_jft_basic, ...rest } = parsed.data;
    const updates: Record<string, unknown> = Object.fromEntries(
      Object.entries(rest).filter(([, value]) => value !== undefined)
    );

    if (
      preferred_gender !== undefined ||
      accept_jft_basic !== undefined ||
      rest.required_jlpt !== undefined ||
      (rest.tokutei_sector && !rest.title) ||
      (rest.prefecture && !rest.title)
    ) {
      const { data: existing } = await ctx.supabase
        .from("job_orders")
        .select("tokutei_sector, prefecture, required_jlpt, requirements_json")
        .eq("id", idCheck.data)
        .maybeSingle();

      if (
        preferred_gender !== undefined ||
        accept_jft_basic !== undefined ||
        rest.required_jlpt === "JFT-Basic"
      ) {
        const currentReq =
          existing?.requirements_json && typeof existing.requirements_json === "object"
            ? (existing.requirements_json as Record<string, unknown>)
            : {};
        const nextJlpt =
          rest.required_jlpt ?? (existing?.required_jlpt as string | undefined);
        const nextAcceptJft =
          nextJlpt === "JFT-Basic"
            ? true
            : accept_jft_basic !== undefined
              ? accept_jft_basic
              : Boolean(currentReq.accept_jft_basic);

        updates.requirements_json = {
          ...currentReq,
          ...(preferred_gender !== undefined ? { preferred_gender } : {}),
          accept_jft_basic: nextAcceptJft,
        };
      }

      if ((rest.tokutei_sector || rest.prefecture) && !rest.title) {
        const nextSector = rest.tokutei_sector ?? (existing?.tokutei_sector as string | undefined) ?? "";
        const nextPrefecture = rest.prefecture ?? (existing?.prefecture as string | undefined) ?? "";
        const sectorLabel = SECTOR_NAME_MAP.get(nextSector) ?? nextSector;
        if (sectorLabel && nextPrefecture) {
          updates.title = `${sectorLabel} — ${nextPrefecture}`;
        }
      }
    }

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
      .select(JOB_ORDER_SELECT)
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
        { ok: false, error: { code: "JOB_ORDER_UPDATE_FAILED", message: "Không thể cập nhật đơn tuyển." } },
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

    const { data: deleted, error } = await ctx.supabase
      .from("job_orders")
      .delete()
      .eq("id", idCheck.data)
      .select("id")
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { ok: false, error: { code: "JOB_ORDER_DELETE_FAILED", message: "Không thể xóa đơn tuyển dụng." } },
        { status: 500 }
      );
    }

    if (!deleted) {
      return NextResponse.json(
        { ok: false, error: { code: "NOT_FOUND", message: "Không tìm thấy đơn tuyển dụng." } },
        { status: 404 }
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
