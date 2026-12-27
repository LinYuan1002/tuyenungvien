import { createHash } from "node:crypto";

export type DraftKind = "outbound_reply" | "profile_update" | "followup_reminder";

export interface DraftHashInput {
  draftKind: DraftKind;
  targetLanguage: string;
  draftContent: string;
  suggestedPayload?: Record<string, unknown>;
}

/**
 * Canonical UTF-8 text normalization (exact mirror of PostgreSQL public.canonicalize_draft_text):
 * 1. Normalize CRLF (\r\n) and CR (\r) line endings to LF (\n)
 * 2. Trim leading and trailing whitespace
 */
export function canonicalizeDraftText(rawText: string): string {
  return (rawText ?? "").replace(/\r\n?/g, "\n").trim();
}

/**
 * Normalizes a language code to lowercase trimmed form (e.g. " ID " -> "id").
 */
export function normalizeLanguageTag(lang: string): string {
  return (lang ?? "").trim().toLowerCase();
}

/**
 * Deterministic key-sorted JSON serialization for profile_update payloads.
 * Note: For profile_update records persisted to PostgreSQL, the DB trigger
 * public.enforce_draft_revision_integrity computes the final authoritative hash
 * over PostgreSQL jsonb::text.
 */
/**
 * PostgreSQL jsonb::text orders object keys by UTF-8 byte length first,
 * then bytewise (shorter keys before longer; ties broken by memcmp).
 */
function comparePgJsonbKeys(a: string, b: string): number {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return ab.length - bb.length;
  return Buffer.compare(ab, bb);
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(", ")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort(comparePgJsonbKeys);
  return `{${keys
    .map((k) => `${JSON.stringify(k)}: ${stableStringify(obj[k])}`)
    .join(", ")}}`;
}

/**
 * Computes Canonical Hash v1 (UTF-8 SHA-256) matching PostgreSQL Migration 0005 Revision 3:
 *   outbound_reply / followup_reminder:
 *     'v1|' + kind + '|' + lang + '|' + canonical_text
 *   profile_update:
 *     'v1|' + kind + '|' + lang + '|' + canonical_text + '|' + json_payload
 */
export function computeDraftContentSha256(input: DraftHashInput): string {
  const kind = input.draftKind.trim().toLowerCase();
  const lang = normalizeLanguageTag(input.targetLanguage);
  const canonical = canonicalizeDraftText(input.draftContent);

  const preimage =
    kind === "profile_update"
      ? `v1|${kind}|${lang}|${canonical}|${stableStringify(input.suggestedPayload ?? {})}`
      : `v1|${kind}|${lang}|${canonical}`;

  return createHash("sha256").update(preimage, "utf8").digest("hex");
}
