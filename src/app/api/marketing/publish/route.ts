import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requireRole } from "@/lib/auth/session";
import { dispatchMarketingPublish } from "@/modules/marketing/service";

export const runtime = "nodejs";
export const maxDuration = 60;

const publishRequestSchema = z.object({
  approved: z.literal(true, {
    errorMap: () => ({
      message:
        "Bắt buộc xác nhận phê duyệt của nhân sự trước khi đăng bài lên mạng xã hội.",
    }),
  }),
  channels: z
    .array(z.enum(["n8n", "facebook", "instagram"]))
    .min(1, "Vui lòng chọn ít nhất 1 kênh đăng bài."),
  headline: z.string().trim().min(2, "Tiêu đề bài đăng không được trống.").max(300),
  caption: z.string().trim().min(10, "Nội dung bài đăng quá ngắn.").max(5000),
  hashtags: z.array(z.string().trim().max(80)).max(20).default([]),
  language: z.enum(["id", "vi", "ja"]).default("id"),
  jobOrderId: z.string().uuid().optional().nullable(),
  jobOrderCode: z.string().trim().max(50).optional().nullable(),
  imageDataUrl: z.string().max(8_000_000).optional().nullable(),
  imagePublicUrl: z
    .string()
    .trim()
    .url("URL ảnh công khai phải là đường dẫn HTTPS hợp lệ.")
    .optional()
    .nullable()
    .or(z.literal("")),
  videoInteractionId: z.string().trim().max(200).optional().nullable(),
});

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole(["SUPER_ADMIN", "ADMIN"]);

    const body = await request.json().catch(() => null);
    const parsed = publishRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message:
              parsed.error.issues[0]?.message ??
              "Dữ liệu đăng bài không hợp lệ.",
          },
        },
        { status: 400 }
      );
    }

    const input = parsed.data;
    const results = await dispatchMarketingPublish({
      channels: input.channels,
      headline: input.headline,
      caption: input.caption,
      hashtags: input.hashtags,
      language: input.language,
      jobOrderId: input.jobOrderId,
      jobOrderCode: input.jobOrderCode,
      imageDataUrl: input.imageDataUrl,
      imagePublicUrl: input.imagePublicUrl || null,
      videoInteractionId: input.videoInteractionId,
      approvedByEmail: ctx.profile.email,
    });

    const anySucceeded = results.some((r) => r.ok);

    // Log audit/activity record in public.activities (RLS allows super_admin/admin)
    await ctx.supabase.from("activities").insert({
      candidate_id: null,
      job_order_id: input.jobOrderId ?? null,
      activity_type: "n8n_event",
      title: `[Marketing] ${input.jobOrderCode ? `${input.jobOrderCode} · ` : ""}${input.headline.slice(0, 80)}`,
      description: input.caption.slice(0, 300),
      actor_id: ctx.user.id,
      payload: {
        kind: "marketing_post",
        language: input.language,
        channels: input.channels,
        approved_by: ctx.profile.email,
        results,
        any_succeeded: anySucceeded,
        has_image: Boolean(input.imageDataUrl || input.imagePublicUrl),
        has_video: Boolean(input.videoInteractionId),
      },
    });

    return NextResponse.json({
      ok: anySucceeded,
      data: {
        anySucceeded,
        results,
      },
      ...(anySucceeded
        ? {}
        : {
            error: {
              code: "SOCIAL_PUBLISH_INCOMPLETE",
              message:
                "Chưa kênh nào đăng thành công. Xem chi tiết từng kênh bên dưới.",
            },
          }),
    });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "MARKETING_PUBLISH_ERROR",
          message: "Lỗi khi xuất bản bài đăng Marketing.",
        },
      },
      { status: 500 }
    );
  }
}
