import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requireAuth } from "@/lib/auth/session";

export const runtime = "nodejs";

const uuidSchema = z.string().uuid("ID API key không hợp lệ.");

const patchKeySchema = z.object({
  label: z.string().trim().min(2).max(80).optional(),
  modelName: z.string().trim().min(2).max(120).optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireAuth();
    const { id } = await context.params;
    const idCheck = uuidSchema.safeParse(id);
    if (!idCheck.success) {
      return NextResponse.json(
        { ok: false, error: { code: "INVALID_ID", message: "ID không hợp lệ." } },
        { status: 400 }
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = patchKeySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Dữ liệu cập nhật không hợp lệ.",
          },
        },
        { status: 400 }
      );
    }

    const input = parsed.data;
    let previousDefaultIds: string[] = [];
    if (input.isDefault === true) {
      const { data: prevDefaults } = await ctx.supabase
        .from("user_ai_connections")
        .select("id")
        .eq("user_id", ctx.user.id)
        .eq("is_default", true)
        .neq("id", idCheck.data);
      previousDefaultIds = (prevDefaults ?? []).map((row) => row.id as string);
      if (previousDefaultIds.length > 0) {
        const { error: resetErr } = await ctx.supabase
          .from("user_ai_connections")
          .update({ is_default: false })
          .eq("user_id", ctx.user.id)
          .in("id", previousDefaultIds);
        if (resetErr) {
          return NextResponse.json(
            {
              ok: false,
              error: {
                code: "AI_KEY_UPDATE_FAILED",
                message: "Không thể cập nhật cấu hình API key.",
              },
            },
            { status: 500 }
          );
        }
      }
    }

    const updates: Record<string, unknown> = {};
    if (input.label !== undefined) updates.label = input.label;
    if (input.modelName !== undefined) updates.model_name = input.modelName;
    if (input.isDefault !== undefined) updates.is_default = input.isDefault;
    if (input.isActive !== undefined) updates.is_active = input.isActive;

    const { data, error } = await ctx.supabase
      .from("user_ai_connections")
      .update(updates)
      .eq("id", idCheck.data)
      .eq("user_id", ctx.user.id)
      .select(
        "id, provider, label, model_name, masked_key, is_default, is_active, created_at, updated_at"
      )
      .maybeSingle();

    if (error || !data) {
      if (input.isDefault === true && previousDefaultIds.length > 0) {
        // Best-effort rollback of the default flag if promoting this key failed.
        await ctx.supabase
          .from("user_ai_connections")
          .update({ is_default: true })
          .eq("user_id", ctx.user.id)
          .in("id", previousDefaultIds);
      }
      if (!error && !data) {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: "NOT_FOUND",
              message: "Không tìm thấy API key cần cập nhật.",
            },
          },
          { status: 404 }
        );
      }
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "AI_KEY_UPDATE_FAILED",
            message: "Không thể cập nhật cấu hình API key.",
          },
        },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, data });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "AI_KEY_UPDATE_ERROR",
          message: "Lỗi khi cập nhật API key.",
        },
      },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireAuth();
    const { id } = await context.params;
    const idCheck = uuidSchema.safeParse(id);
    if (!idCheck.success) {
      return NextResponse.json(
        { ok: false, error: { code: "INVALID_ID", message: "ID không hợp lệ." } },
        { status: 400 }
      );
    }

    const { data: deleted, error } = await ctx.supabase
      .from("user_ai_connections")
      .delete()
      .eq("id", idCheck.data)
      .eq("user_id", ctx.user.id)
      .select("id")
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "AI_KEY_DELETE_FAILED",
            message: "Không thể xóa API key.",
          },
        },
        { status: 500 }
      );
    }

    if (!deleted) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "NOT_FOUND",
            message: "Không tìm thấy API key cần xóa.",
          },
        },
        { status: 404 }
      );
    }

    return NextResponse.json({ ok: true, data: { id: idCheck.data } });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "AI_KEY_DELETE_ERROR",
          message: "Lỗi khi xóa API key.",
        },
      },
      { status: 500 }
    );
  }
}
