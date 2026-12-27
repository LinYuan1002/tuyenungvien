import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requireRole } from "@/lib/auth/session";
import { encryptApiKey, maskApiKey } from "@/modules/ai-providers/crypto";

export const runtime = "nodejs";

const connectAccountSchema = z.object({
  channelCode: z.enum(["whatsapp", "messenger", "instagram", "zalo_oa"]),
  accountName: z
    .string()
    .trim()
    .min(2, "Tên tài khoản / Fanpage cần ít nhất 2 ký tự.")
    .max(120),
  externalAccountId: z
    .string()
    .trim()
    .min(2, "Vui lòng nhập ID trang / số điện thoại / OA ID.")
    .max(120),
  accessToken: z
    .string()
    .trim()
    .min(10, "Access Token không hợp lệ (quá ngắn).")
    .max(2000),
  appSecret: z.string().trim().max(500).optional().nullable(),
  verifyToken: z.string().trim().max(200).optional().nullable(),
});

export async function GET() {
  try {
    const ctx = await requireRole(["SUPER_ADMIN", "ADMIN"]);

    const { data, error } = await ctx.supabase
      .from("channel_accounts")
      .select(
        "id, account_name, external_account_id, status, metadata, updated_at, communication_channels(code, display_name)"
      )
      .order("updated_at", { ascending: false });

    if (error) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "CHANNEL_ACCOUNTS_LIST_FAILED",
            message: "Không thể tải danh sách tài khoản mạng xã hội.",
          },
        },
        { status: 500 }
      );
    }

    const accounts = (data ?? []).map((row) => {
      const meta =
        row.metadata && typeof row.metadata === "object"
          ? (row.metadata as Record<string, unknown>)
          : {};
      const ch = row.communication_channels as unknown as {
        code?: string;
        display_name?: string;
      } | null;

      return {
        id: row.id as string,
        channelCode: ch?.code ?? "unknown",
        channelDisplayName: ch?.display_name ?? ch?.code ?? "Social Channel",
        accountName: row.account_name as string,
        externalAccountId: row.external_account_id as string,
        status: row.status as string,
        maskedToken:
          typeof meta.masked_token === "string" ? meta.masked_token : "••••••••",
        hasAppSecret: Boolean(meta.encrypted_app_secret),
        verifyTokenSet: Boolean(meta.verify_token || meta.encrypted_verify_token),
        updatedAt: row.updated_at as string,
      };
    });

    return NextResponse.json({ ok: true, data: { accounts } });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "CHANNEL_ACCOUNTS_LIST_ERROR",
          message: "Lỗi khi tải danh sách tài khoản mạng xã hội.",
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
    const parsed = connectAccountSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message:
              parsed.error.issues[0]?.message ??
              "Dữ liệu kết nối tài khoản mạng xã hội không hợp lệ.",
          },
        },
        { status: 400 }
      );
    }

    const input = parsed.data;

    const { data: channelRow, error: chErr } = await ctx.supabase
      .from("communication_channels")
      .select("id, code")
      .eq("code", input.channelCode)
      .maybeSingle();

    if (chErr || !channelRow) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "CHANNEL_NOT_FOUND",
            message: `Không tìm thấy kênh ${input.channelCode} trong communication_channels.`,
          },
        },
        { status: 404 }
      );
    }

    const encryptedToken = encryptApiKey(input.accessToken);
    const maskedToken = maskApiKey(input.accessToken);
    const encryptedAppSecret = input.appSecret?.trim()
      ? encryptApiKey(input.appSecret.trim())
      : null;
    const encryptedVerifyToken = input.verifyToken?.trim()
      ? encryptApiKey(input.verifyToken.trim())
      : null;

    const { data: saved, error: saveErr } = await ctx.supabase
      .from("channel_accounts")
      .upsert(
        {
          channel_id: channelRow.id,
          account_name: input.accountName,
          external_account_id: input.externalAccountId,
          credential_env_ref: `DB_ENCRYPTED_${input.channelCode.toUpperCase()}`,
          webhook_verify_ref: input.verifyToken?.trim()
            ? `DB_VERIFY_${input.channelCode.toUpperCase()}`
            : null,
          status: "active",
          metadata: {
            encrypted_token: encryptedToken,
            masked_token: maskedToken,
            ...(encryptedAppSecret
              ? { encrypted_app_secret: encryptedAppSecret }
              : {}),
            // Never persist verify_token in plaintext inside metadata JSONB.
            ...(encryptedVerifyToken
              ? { encrypted_verify_token: encryptedVerifyToken }
              : {}),
            connected_via: "settings_ui",
          },
          created_by: ctx.profile.id,
        },
        { onConflict: "channel_id,external_account_id" }
      )
      .select("id, account_name, external_account_id, status, updated_at")
      .single();

    if (saveErr || !saved) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "CHANNEL_ACCOUNT_SAVE_FAILED",
            message: "Không thể lưu kết nối mạng xã hội.",
          },
        },
        { status: 500 }
      );
    }

    // Automatically enable channel in communication_channels
    await ctx.supabase
      .from("communication_channels")
      .update({ is_enabled: true })
      .eq("id", channelRow.id);

    return NextResponse.json(
      {
        ok: true,
        data: {
          id: saved.id,
          channelCode: input.channelCode,
          accountName: saved.account_name,
          externalAccountId: saved.external_account_id,
          maskedToken,
          status: saved.status,
          updatedAt: saved.updated_at,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "CHANNEL_ACCOUNT_SAVE_ERROR",
          message: "Lỗi khi lưu kết nối mạng xã hội.",
        },
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const ctx = await requireRole(["SUPER_ADMIN", "ADMIN"]);
    const id = request.nextUrl.searchParams.get("id")?.trim() ?? "";
    const uuidCheck = z.string().uuid().safeParse(id);
    if (!uuidCheck.success) {
      return NextResponse.json(
        {
          ok: false,
          error: { code: "INVALID_ID", message: "ID tài khoản kênh không hợp lệ." },
        },
        { status: 400 }
      );
    }

    // Migration 0005 grants SELECT, INSERT, UPDATE (not DELETE) on channel_accounts to authenticated,
    // so disconnecting safely marks status='disconnected' and wipes encrypted_token from metadata!
    const { error } = await ctx.supabase
      .from("channel_accounts")
      .update({
        status: "disconnected",
        metadata: { disconnected_at: new Date().toISOString() },
      })
      .eq("id", uuidCheck.data);

    if (error) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "CHANNEL_ACCOUNT_DISCONNECT_FAILED",
            message: "Không thể ngắt kết nối tài khoản kênh.",
          },
        },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, data: { id: uuidCheck.data } });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "CHANNEL_ACCOUNT_DISCONNECT_ERROR",
          message: "Lỗi khi ngắt kết nối tài khoản kênh.",
        },
      },
      { status: 500 }
    );
  }
}
