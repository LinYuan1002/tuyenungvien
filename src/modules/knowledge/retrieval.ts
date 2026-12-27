import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { TOKUTEI_KNOWLEDGE_BASE } from "@/lib/ai/knowledge-base";

export interface RetrievedKnowledgeChunk {
  chunkId: string | null;
  documentId: string;
  docCode: string;
  title: string;
  category: string;
  languageCode: string;
  content: string;
  score: number;
  source: "database_approved" | "builtin_fallback";
}

export interface KnowledgeSearchOptions {
  query: string;
  tokuteiSector?: string | null;
  languageCode?: string | null;
  limit?: number;
}

function tokenizeQuery(query: string): string[] {
  return Array.from(
    new Set(
      (query ?? "")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 2)
    )
  ).slice(0, 16);
}

function scoreTextMatch(text: string, tokens: string[]): number {
  if (tokens.length === 0) return 0;
  const lower = text.toLowerCase();
  let score = 0;
  for (const token of tokens) {
    if (lower.includes(token)) {
      score += token.length >= 4 ? 2 : 1;
    }
  }
  return score;
}

function isSchemaNotReadyError(error: { code?: string | null; message?: string | null }): boolean {
  const code = error.code ?? "";
  const msg = (error.message ?? "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("could not find the table")
  );
}

/** Current calendar date (YYYY-MM-DD) in Japan Standard Time (UTC+9, no DST). */
function todayInJapan(): string {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * Approved-Only Knowledge Retrieval Service.
 * - Strictly queries public.knowledge_documents WHERE status = 'approved' (also enforced by RLS).
 * - Unapproved ('draft', 'in_review', 'archived') documents are NEVER returned or cited.
 * - Falls back to verified built-in TOKUTEI_KNOWLEDGE_BASE ONLY when the DB has 0 approved documents.
 */
export async function retrieveApprovedKnowledge(
  supabase: SupabaseClient,
  options: KnowledgeSearchOptions
): Promise<{
  chunks: RetrievedKnowledgeChunk[];
  source: "database_approved" | "builtin_fallback";
}> {
  const limit = Math.min(Math.max(options.limit ?? 5, 1), 10);
  const tokens = tokenizeQuery(options.query);
  const today = todayInJapan();

  // 1. Query approved knowledge documents (RLS-scoped + explicit status='approved' filter)
  const { data: docs, error: docError } = await supabase
    .from("knowledge_documents")
    .select("id, doc_code, title, category, tokutei_sector, language_code, effective_from, effective_until")
    .eq("status", "approved")
    .order("doc_code", { ascending: true })
    .limit(500);

  if (docError && !isSchemaNotReadyError(docError)) {
    // Never silently degrade to the builtin KB on real DB errors (RLS/network/etc.).
    throw new Error("Không thể truy vấn Knowledge Base đã phê duyệt.");
  }

  if (!docError && docs && docs.length > 0) {
    const activeDocs = docs.filter((d) => {
      if (d.effective_from && d.effective_from > today) return false;
      if (d.effective_until && d.effective_until < today) return false;
      if (options.tokuteiSector && d.tokutei_sector && d.tokutei_sector !== options.tokuteiSector) {
        return false;
      }
      return true;
    });

    if (activeDocs.length > 0) {
      const docMap = new Map(activeDocs.map((d) => [d.id as string, d]));
      const docIds = activeDocs.map((d) => d.id as string);

      const { data: chunkRows, error: chunkError } = await supabase
        .from("knowledge_chunks")
        .select("id, document_id, chunk_index, content")
        .in("document_id", docIds)
        .order("chunk_index", { ascending: true })
        .limit(1000);

      if (chunkError && !isSchemaNotReadyError(chunkError)) {
        throw new Error("Không thể truy vấn các đoạn Knowledge Base đã phê duyệt.");
      }

      if (!chunkError && chunkRows && chunkRows.length > 0) {
        const scored: RetrievedKnowledgeChunk[] = [];
        for (const row of chunkRows) {
          const doc = docMap.get(row.document_id as string);
          if (!doc) continue;
          const baseScore = scoreTextMatch(`${doc.title} ${doc.category} ${row.content}`, tokens);
          const langBoost =
            options.languageCode && doc.language_code === options.languageCode ? 1 : 0;
          const totalScore = baseScore + (baseScore > 0 ? langBoost : 0);

          if (totalScore > 0 || tokens.length === 0) {
            scored.push({
              chunkId: row.id as string,
              documentId: doc.id as string,
              docCode: doc.doc_code as string,
              title: doc.title as string,
              category: doc.category as string,
              languageCode: doc.language_code as string,
              content: row.content as string,
              score: totalScore,
              source: "database_approved",
            });
          }
        }

        scored.sort((a, b) => b.score - a.score);
        return {
          chunks: scored.slice(0, limit),
          source: "database_approved",
        };
      }
    }

    // Approved docs exist in DB, but none matched this query -> return empty (do NOT invent!)
    return {
      chunks: [],
      source: "database_approved",
    };
  }

  // 2. Built-in verified fallback ONLY when DB has 0 approved documents yet
  const fallbackScored: RetrievedKnowledgeChunk[] = TOKUTEI_KNOWLEDGE_BASE.map((art) => ({
    chunkId: null,
    documentId: art.id,
    docCode: art.id,
    title: art.topic,
    category: "tokutei_core",
    languageCode: "vi",
    content: art.content,
    score: scoreTextMatch(`${art.topic} ${art.content}`, tokens),
    source: "builtin_fallback" as const,
  }))
    .filter((item) => item.score > 0 || tokens.length === 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  return {
    chunks: fallbackScored,
    source: "builtin_fallback",
  };
}
