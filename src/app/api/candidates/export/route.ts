import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, requireRole } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { classifyPostgrestError } from "@/lib/supabase/errors";
import { JLPT_LEVELS } from "@/lib/utils/tokutei";
import {
  buildCandidatesExcelBuffer,
  type CandidateExcelRow,
  type MessageExcelRow,
} from "@/modules/candidates/excel-exporter";
import {
  CANDIDATE_STAGE_VALUES,
  type CandidateRecord,
} from "@/modules/candidates/schema";
import { handleSupabaseRouteError } from "@/modules/candidates/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

const emptyToUndefined = (val: unknown): unknown => {
  if (typeof val === "string" && val.trim() === "") {
    return undefined;
  }
  return val;
};

const exportQuerySchema = z.object({
  q: z.preprocess(emptyToUndefined, z.string().trim().max(120).optional()),
  nationality: z.preprocess(
    emptyToUndefined,
    z.string().trim().max(80).optional()
  ),
  sector: z.preprocess(emptyToUndefined, z.string().trim().max(80).optional()),
  jlpt: z.preprocess(emptyToUndefined, z.enum(JLPT_LEVELS).optional()),
  stage: z.preprocess(
    emptyToUndefined,
    z.enum(CANDIDATE_STAGE_VALUES).optional()
  ),
  source: z.preprocess(emptyToUndefined, z.string().trim().max(50).optional()),
  candidateId: z.preprocess(
    emptyToUndefined,
    z.string().trim().uuid("candidateId phải là UUID hợp lệ.").optional()
  ),
  threadId: z.preprocess(
    emptyToUndefined,
    z.string().trim().uuid("threadId phải là UUID hợp lệ.").optional()
  ),
  includeMessages: z
    .preprocess(emptyToUndefined, z.enum(["true", "false"]).optional())
    .default("true"),
  limit: z
    .preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(1000).optional()
    )
    .default(500),
});

interface RawMessageRecord {
  id: string;
  conversation_id: string;
  candidate_id: string;
  direction: string;
  sender_name: string | null;
  original_content: string;
  original_language: string;
  approved_revision_id?: string | null;
  created_at: string;
}

function chunkArray<T>(items: readonly T[], chunkSize: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    chunks.push(items.slice(i, i + chunkSize));
  }
  return chunks;
}

function buildFilterSummary(query: z.infer<typeof exportQuerySchema>): string {
  const parts: string[] = [];
  if (query.threadId) parts.push(`threadId=${query.threadId}`);
  if (query.candidateId) parts.push(`candidateId=${query.candidateId}`);
  if (query.q) parts.push(`q=${query.q}`);
  if (query.nationality) parts.push(`nationality=${query.nationality}`);
  if (query.sector) parts.push(`sector=${query.sector}`);
  if (query.jlpt) parts.push(`jlpt=${query.jlpt}`);
  if (query.stage) parts.push(`stage=${query.stage}`);
  if (query.source) parts.push(`source=${query.source}`);
  return parts.join(", ");
}

export async function GET(request: NextRequest) {
  try {
    // Restrict export to operational staff roles because workbook contains PII and chat history.
    const ctx = await requireRole([
      "SUPER_ADMIN",
      "ADMIN",
      "RECRUITER",
      "CONSULTANT",
      "DOCUMENT_STAFF",
    ]);

    const rate = checkRateLimit(`${ctx.user.id}:candidates:export`, 15, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "RATE_LIMITED",
            message:
              "Bạn đã xuất Excel quá số lần cho phép trong 1 phút. Vui lòng thử lại sau.",
          },
        },
        {
          status: 429,
          headers: {
            ...NO_STORE_HEADERS,
            "Retry-After": String(rate.retryAfterSeconds),
          },
        }
      );
    }

    const rawParams = Object.fromEntries(
      request.nextUrl.searchParams.entries()
    );
    const parsedQuery = exportQuerySchema.safeParse(rawParams);
    if (!parsedQuery.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "INVALID_QUERY",
            message: "Tham số truy vấn xuất Excel không hợp lệ.",
            details: parsedQuery.error.flatten().fieldErrors,
          },
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const query = parsedQuery.data;
    const includeMessages = query.includeMessages !== "false";

    let candidateRecords: CandidateRecord[] = [];
    let presetThreadChannelMap: Map<string, string> | null = null;

    if (query.threadId) {
      const { data: thread, error: threadErr } = await ctx.supabase
        .from("conversations")
        .select("id, candidate_id, channel, channel_id")
        .eq("id", query.threadId)
        .eq("record_kind", "thread")
        .maybeSingle();

      if (threadErr) {
        throw classifyPostgrestError(threadErr, "hội thoại");
      }

      if (!thread) {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: "THREAD_NOT_FOUND",
              message: "Không tìm thấy hội thoại trong phạm vi quyền của bạn.",
            },
          },
          { status: 404, headers: NO_STORE_HEADERS }
        );
      }

      let resolvedChannel = String(thread.channel ?? "internal");
      if (thread.channel_id) {
        const { data: channelRow } = await ctx.supabase
          .from("communication_channels")
          .select("code")
          .eq("id", thread.channel_id)
          .maybeSingle();
        if (channelRow?.code) {
          resolvedChannel = String(channelRow.code);
        }
      }
      presetThreadChannelMap = new Map([[String(thread.id), resolvedChannel]]);

      if (thread.candidate_id) {
        const { data: candRow, error: candErr } = await ctx.supabase
          .from("candidates")
          .select("*")
          .eq("id", thread.candidate_id)
          .maybeSingle();
        if (candErr) {
          throw classifyPostgrestError(candErr, "ứng viên");
        }
        if (candRow) {
          candidateRecords = [candRow as CandidateRecord];
        }
      }
    } else {
      let candReq = ctx.supabase
        .from("candidates")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(query.limit);

      if (query.candidateId) {
        candReq = candReq.eq("id", query.candidateId);
      }
      if (query.nationality) {
        candReq = candReq.eq("nationality", query.nationality);
      }
      if (query.sector) {
        candReq = candReq.eq("tokutei_sector", query.sector);
      }
      if (query.jlpt) {
        candReq = candReq.eq("jlpt_level", query.jlpt);
      }
      if (query.stage) {
        candReq = candReq.eq("stage", query.stage);
      }
      if (query.source) {
        candReq = candReq.eq("source_channel", query.source);
      }
      if (query.q) {
        const safeQ = query.q
          .replace(/[%_,()."\x27\\:*]/g, "")
          .trim()
          .slice(0, 120);
        if (safeQ) {
          candReq = candReq.or(
            `full_name.ilike.%${safeQ}%,email.ilike.%${safeQ}%,phone.ilike.%${safeQ}%,candidate_code.ilike.%${safeQ}%`
          );
        }
      }

      const { data: candRows, error: candErr } = await candReq;
      if (candErr) {
        throw classifyPostgrestError(candErr, "ứng viên");
      }
      candidateRecords = (candRows ?? []) as CandidateRecord[];
    }

    const candidateById = new Map<string, CandidateRecord>();
    for (const cand of candidateRecords) {
      candidateById.set(cand.id, cand);
    }
    const candidateIds = [...candidateById.keys()];

    let rawMessagesDesc: RawMessageRecord[] = [];

    if (includeMessages) {
      if (query.threadId) {
        const { data: msgRows, error: msgErr } = await ctx.supabase
          .from("messages")
          .select(
            "id, conversation_id, candidate_id, direction, sender_name, original_content, original_language, approved_revision_id, created_at"
          )
          .eq("conversation_id", query.threadId)
          .order("created_at", { ascending: false })
          .limit(1000);

        if (msgErr) {
          throw classifyPostgrestError(msgErr, "tin nhắn");
        }
        rawMessagesDesc = (msgRows ?? []) as RawMessageRecord[];

        const fallbackCandidateId = rawMessagesDesc[0]?.candidate_id;
        if (candidateRecords.length === 0 && fallbackCandidateId) {
          const { data: fallbackCand } = await ctx.supabase
            .from("candidates")
            .select("*")
            .eq("id", fallbackCandidateId)
            .maybeSingle();
          if (fallbackCand) {
            const record = fallbackCand as CandidateRecord;
            candidateRecords = [record];
            candidateById.set(record.id, record);
          }
        }
      } else if (candidateIds.length > 0) {
        const chunks = chunkArray(candidateIds, 150);
        const chunkResults = await Promise.all(
          chunks.map((idsChunk) =>
            ctx.supabase
              .from("messages")
              .select(
                "id, conversation_id, candidate_id, direction, sender_name, original_content, original_language, approved_revision_id, created_at"
              )
              .in("candidate_id", idsChunk)
              .order("created_at", { ascending: false })
              .limit(1000)
          )
        );

        for (const res of chunkResults) {
          if (res.error) {
            throw classifyPostgrestError(res.error, "tin nhắn");
          }
          if (res.data) {
            rawMessagesDesc.push(...(res.data as RawMessageRecord[]));
          }
        }

        if (chunks.length > 1) {
          rawMessagesDesc.sort((a, b) =>
            b.created_at.localeCompare(a.created_at)
          );
          rawMessagesDesc = rawMessagesDesc.slice(0, 1000);
        }
      }
    }

    // Resolve conversation channels and Vietnamese translations in batch
    const threadChannelMap = new Map<string, string>(
      presetThreadChannelMap ?? []
    );
    const missingThreadIds = [
      ...new Set(
        rawMessagesDesc
          .map((m) => m.conversation_id)
          .filter((tid) => Boolean(tid) && !threadChannelMap.has(tid))
      ),
    ];

    if (missingThreadIds.length > 0) {
      const threadChunks = chunkArray(missingThreadIds, 150);
      const threadResults = await Promise.all(
        threadChunks.map((tids) =>
          ctx.supabase
            .from("conversations")
            .select("id, channel, channel_id")
            .in("id", tids)
        )
      );

      const channelIdsToLookup = new Set<string>();
      const threadToChannelId = new Map<string, string>();

      for (const res of threadResults) {
        for (const row of res.data ?? []) {
          const tid = String(row.id);
          const fallbackChannel = String(row.channel ?? "internal");
          threadChannelMap.set(tid, fallbackChannel);
          if (row.channel_id) {
            const cid = String(row.channel_id);
            channelIdsToLookup.add(cid);
            threadToChannelId.set(tid, cid);
          }
        }
      }

      if (channelIdsToLookup.size > 0) {
        const { data: channelRows } = await ctx.supabase
          .from("communication_channels")
          .select("id, code")
          .in("id", [...channelIdsToLookup]);

        const codeById = new Map<string, string>();
        for (const ch of channelRows ?? []) {
          if (ch.id && ch.code) {
            codeById.set(String(ch.id), String(ch.code));
          }
        }
        for (const [tid, cid] of threadToChannelId) {
          const code = codeById.get(cid);
          if (code) {
            threadChannelMap.set(tid, code);
          }
        }
      }
    }

    const viTranslationByMsgId = new Map<string, string>();
    const messageIds = rawMessagesDesc.map((m) => m.id);

    if (messageIds.length > 0) {
      const msgChunks = chunkArray(messageIds, 150);
      const trResults = await Promise.all(
        msgChunks.map((mids) =>
          ctx.supabase
            .from("message_translations")
            .select("message_id, translated_content, created_at")
            .eq("target_language", "vi")
            .in("message_id", mids)
            .order("created_at", { ascending: false })
        )
      );

      for (const res of trResults) {
        for (const tr of res.data ?? []) {
          const mid = String(tr.message_id);
          const text =
            typeof tr.translated_content === "string"
              ? tr.translated_content.trim()
              : "";
          if (mid && text && !viTranslationByMsgId.has(mid)) {
            viTranslationByMsgId.set(mid, text);
          }
        }
      }

      // Fallback for outbound messages approved from staff/AI draft revisions
      const revisionIds = [
        ...new Set(
          rawMessagesDesc
            .filter(
              (m) =>
                m.direction === "outbound" &&
                Boolean(m.approved_revision_id) &&
                String(m.original_language ?? "").toLowerCase() !== "vi" &&
                !viTranslationByMsgId.has(m.id)
            )
            .map((m) => String(m.approved_revision_id))
        ),
      ];

      if (revisionIds.length > 0) {
        const revChunks = chunkArray(revisionIds, 150);
        const revResults = await Promise.all(
          revChunks.map((rids) =>
            ctx.supabase
              .from("ai_draft_revisions")
              .select("id, staff_translation_vi")
              .in("id", rids)
          )
        );
        const viByRevId = new Map<string, string>();
        for (const res of revResults) {
          for (const rev of res.data ?? []) {
            const text =
              typeof rev.staff_translation_vi === "string"
                ? rev.staff_translation_vi.trim()
                : "";
            if (rev.id && text) {
              viByRevId.set(String(rev.id), text);
            }
          }
        }
        for (const m of rawMessagesDesc) {
          if (m.approved_revision_id && !viTranslationByMsgId.has(m.id)) {
            const text = viByRevId.get(String(m.approved_revision_id));
            if (text) {
              viTranslationByMsgId.set(m.id, text);
            }
          }
        }
      }
    }

    // Aggregate message metrics per candidate (rawMessagesDesc is ordered newest -> oldest)
    const statsByCandidate = new Map<
      string,
      {
        count: number;
        latestMessage: string | null;
        latestMessageVi: string | null;
        lastMessageAt: string | null;
      }
    >();

    for (const msg of rawMessagesDesc) {
      const cid = msg.candidate_id;
      const trVi = viTranslationByMsgId.get(msg.id) ?? null;
      const existing = statsByCandidate.get(cid);
      if (!existing) {
        statsByCandidate.set(cid, {
          count: 1,
          latestMessage: msg.original_content,
          latestMessageVi: trVi,
          lastMessageAt: msg.created_at,
        });
      } else {
        existing.count += 1;
      }
    }

    const candidateExcelRows: CandidateExcelRow[] = candidateRecords.map(
      (cand) => {
        const stats = statsByCandidate.get(cand.id);
        return {
          id: cand.id,
          candidate_code: cand.candidate_code,
          full_name: cand.full_name,
          full_name_kana: cand.full_name_kana,
          phone: cand.phone,
          email: cand.email,
          date_of_birth: cand.date_of_birth,
          gender: cand.gender,
          nationality: cand.nationality,
          jlpt_level: cand.jlpt_level,
          tokutei_sector: cand.tokutei_sector,
          tokutei_cert_passed: Boolean(cand.tokutei_cert_passed),
          location_status: cand.location_status,
          current_prefecture: cand.current_prefecture,
          visa_type: cand.visa_type,
          visa_expires_at: cand.visa_expires_at,
          source_channel: cand.source_channel,
          stage: cand.stage,
          ai_match_score: cand.ai_match_score,
          ai_summary_vi: cand.ai_summary_vi,
          notes: cand.notes,
          latest_message: stats?.latestMessage ?? null,
          latest_message_vi: stats?.latestMessageVi ?? null,
          message_count: stats?.count ?? 0,
          last_message_at: stats?.lastMessageAt ?? null,
          created_at: cand.created_at,
          updated_at: cand.updated_at,
        };
      }
    );

    // Chronological order (oldest -> newest) for Sheet 2 ("Lịch sử Tin nhắn")
    const chronologicalMessages = [...rawMessagesDesc].reverse();
    const messageExcelRows: MessageExcelRow[] = chronologicalMessages.map(
      (msg) => {
        const cand = candidateById.get(msg.candidate_id);
        return {
          id: msg.id,
          created_at: msg.created_at,
          candidate_code: cand?.candidate_code ?? null,
          candidate_name: cand?.full_name ?? msg.sender_name ?? "",
          candidate_phone: cand?.phone ?? null,
          channel: threadChannelMap.get(msg.conversation_id) ?? "internal",
          direction: msg.direction,
          sender_name: msg.sender_name,
          original_language: msg.original_language,
          original_content: msg.original_content,
          translated_vi: viTranslationByMsgId.get(msg.id) ?? null,
        };
      }
    );

    const filterSummary = buildFilterSummary(query);
    const buffer = await buildCandidatesExcelBuffer({
      candidates: candidateExcelRows,
      messages: messageExcelRows,
      exportedBy: ctx.profile.email || ctx.profile.fullName,
      filterSummary,
    });

    // Best-effort immutable audit log entry
    try {
      await ctx.supabase.from("audit_logs").insert({
        actor_id: ctx.user.id,
        actor_role: ctx.role,
        action: "CANDIDATES_EXCEL_EXPORTED",
        entity_type: "candidate",
        entity_id:
          query.candidateId ??
          (candidateRecords.length === 1
            ? (candidateRecords[0]?.id ?? null)
            : null),
        after_data: {
          candidate_count: candidateExcelRows.length,
          message_count: messageExcelRows.length,
          include_messages: includeMessages,
          thread_id: query.threadId ?? null,
          filters: filterSummary || null,
        },
      });
    } catch {
      // Never block Excel download if audit_logs insert is unavailable for the caller's DB grant.
    }

    const dateStr = new Date().toISOString().slice(0, 10);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="ung-vien-tin-nhan-${dateStr}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: error.code,
            message: error.message,
          },
        },
        { status: error.httpStatus, headers: NO_STORE_HEADERS }
      );
    }

    const { status, body } = handleSupabaseRouteError(error);
    return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
  }
}
