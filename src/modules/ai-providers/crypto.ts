import "server-only";
import crypto from "node:crypto";

const ENCRYPTION_VERSION = "v1";

function deriveAesKey(): Buffer {
  const secret =
    process.env.AI_KEY_ENCRYPTION_SECRET?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.N8N_WEBHOOK_SECRET?.trim();

  if (!secret) {
    throw new Error(
      "Thiếu biến bí mật server (AI_KEY_ENCRYPTION_SECRET hoặc SUPABASE_SECRET_KEY) để mã hóa API key."
    );
  }

  return crypto
    .createHash("sha256")
    .update(`recruitment-os:user-ai-key:${secret}`)
    .digest();
}

export function encryptApiKey(plainApiKey: string): string {
  const key = deriveAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plainApiKey.trim(), "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    ENCRYPTION_VERSION,
    iv.toString("base64"),
    tag.toString("base64"),
    encrypted.toString("base64"),
  ].join(":");
}

export function decryptApiKey(payload: string): string {
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== ENCRYPTION_VERSION) {
    throw new Error("Định dạng dữ liệu API key mã hóa không hợp lệ.");
  }
  const key = deriveAesKey();
  const iv = Buffer.from(parts[1]!, "base64");
  const tag = Buffer.from(parts[2]!, "base64");
  const ciphertext = Buffer.from(parts[3]!, "base64");

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function maskApiKey(plainApiKey: string): string {
  const trimmed = plainApiKey.trim();
  if (trimmed.length <= 8) {
    return "••••••••";
  }
  const prefix = trimmed.slice(0, 6);
  const suffix = trimmed.slice(-4);
  return `${prefix}••••${suffix}`;
}
