import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  AuthError,
  authErrorToResponse,
  requirePermission,
  requireRole,
} from "@/lib/auth/session";
import { JLPT_LEVELS, TOKUTEI_SECTORS } from "@/lib/utils/tokutei";

export const runtime = "nodejs";

const JOB_ORDER_STATUSES = ["draft", "open", "paused", "filled", "closed"] as const;
const GENDER_OPTIONS = ["any", "male", "female"] as const;

const SECTOR_NAME_MAP = new Map(
  TOKUTEI_SECTORS.map((s) => [s.code, s.nameVi])
);

const JOB_ORDER_SELECT =
  "id, order_code, title, company_name, rso_name, tokutei_sector, prefecture, city, required_jlpt, headcount, base_salary_jpy, housing_support, status, requirements_json, deadline_at, created_at";

const createJobOrderSchema = z.object({
  order_code: z
    .string()
    .trim()
    .max(50, "Mã đơn tối đa 50 ký tự.")
    .optional()
    .transform((v) => (v && v.length > 0 ? v.toUpperCase() : undefined)),
  title: z
    .string()
    .trim()
    .max(200, "Tên vị trí tối đa 200 ký tự.")
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  company_name: z
    .string()
    .trim()
    .max(200, "Tên doanh nghiệp tối đa 200 ký tự.")
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  rso_name: z
    .string()
    .trim()
    .max(200)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  tokutei_sector: z
    .string()
    .trim()
    .min(1, "Vui lòng chọn ngành Tokutei.")
    .max(100),
  prefecture: z
    .string()
    .trim()
    .min(1, "Vui lòng chọn tỉnh làm việc.")
    .max(100),
  city: z
    .string()
    .trim()
    .max(100)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  required_jlpt: z.enum(JLPT_LEVELS).default("N4"),
  accept_jft_basic: z.boolean().default(false),
  preferred_gender: z.enum(GENDER_OPTIONS).default("any"),
  headcount: z.coerce
    .number()
    .int("Số lượng tuyển phải là số nguyên.")
    .min(1, "Số lượng tuyển phải lớn hơn 0.")
    .max(9999)
    .default(1),
  base_salary_jpy: z
    .union([z.coerce.number().int().positive("Lương cơ bản phải lớn hơn 0."), z.literal(""), z.null()])
    .optional()
    .transform((v) => (typeof v === "number" && Number.isFinite(v) ? v : null)),
  housing_support: z.boolean().default(true),
  status: z.enum(JOB_ORDER_STATUSES).default("open"),
  deadline_at: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), {
      message: "Hạn nộp phải theo định dạng YYYY-MM-DD.",
    }),
});

function generateOrderCode(): string {
  const now = new Date();
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(now.getUTCDate()).padStart(2, "0");
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `JO-${yyyy}${mm}${dd}-${rand}`;
}

export async function GET() {
  try {
    const ctx = await requirePermission("dashboard:view");
    const { data, error } = await ctx.supabase
      .from("job_orders")
      .select(JOB_ORDER_SELECT)
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "JOB_ORDERS_LIST_FAILED",
            message: error.message || "Không thể tải danh sách đơn tuyển dụng.",
          },
        },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, data: data ?? [] });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "JOB_ORDERS_LIST_ERROR",
          message: "Lỗi khi tải danh sách đơn tuyển dụng.",
        },
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole(["SUPER_ADMIN", "ADMIN"]);
    const body = await request.json().catch(() => null);
    const parsed = createJobOrderSchema.safeParse(body);

    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: firstIssue?.message ?? "Dữ liệu đơn tuyển dụng không hợp lệ.",
            details: parsed.error.flatten().fieldErrors,
          },
        },
        { status: 400 }
      );
    }

    const input = parsed.data;
    const orderCode = input.order_code ?? generateOrderCode();
    const sectorLabel = SECTOR_NAME_MAP.get(input.tokutei_sector) ?? input.tokutei_sector;
    const derivedTitle = input.title ?? `${sectorLabel} — ${input.prefecture}`;
    const derivedCompany = input.company_name ?? input.rso_name ?? "—";

    const { data, error } = await ctx.supabase
      .from("job_orders")
      .insert({
        order_code: orderCode,
        title: derivedTitle,
        company_name: derivedCompany,
        rso_name: input.rso_name,
        tokutei_sector: input.tokutei_sector,
        prefecture: input.prefecture,
        city: input.city,
        required_jlpt: input.required_jlpt,
        headcount: input.headcount,
        base_salary_jpy: input.base_salary_jpy,
        housing_support: input.housing_support,
        status: input.status,
        requirements_json: {
          preferred_gender: input.preferred_gender,
          accept_jft_basic:
            input.required_jlpt === "JFT-Basic" ? true : input.accept_jft_basic,
        },
        deadline_at: input.deadline_at,
        owner_id: ctx.user.id,
      })
      .select(JOB_ORDER_SELECT)
      .single();

    if (error) {
      if (error.code === "23505") {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: "DUPLICATE_ORDER_CODE",
              message: `Mã đơn "${orderCode}" đã tồn tại. Vui lòng nhập mã khác hoặc để trống để tự sinh.`,
            },
          },
          { status: 409 }
        );
      }

      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "JOB_ORDER_CREATE_FAILED",
            message: error.message || "Không thể tạo đơn tuyển dụng mới.",
          },
        },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, data }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "JOB_ORDER_CREATE_ERROR",
          message: "Lỗi khi tạo đơn tuyển dụng mới.",
        },
      },
      { status: 500 }
    );
  }
}
