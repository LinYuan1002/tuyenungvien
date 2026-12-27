import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isWhatsAppWebConversation } from "@/modules/whatsapp-web/protocol";

export interface InboxCandidateOption {
  id: string;
  full_name: string;
  candidate_code: string | null;
  nationality: string;
  tokutei_sector: string;
  jlpt_level?: string | null;
}

export interface InboxThreadSummary {
  id: string;
  candidate_id: string | null;
  channel: string;
  channel_id?: string | null;
  external_thread_id?: string | null;
  thread_status: string;
  primary_language: string;
  human_takeover_active?: boolean | null;
  last_message_at: string | null;
  created_at?: string | null;
  metadata?: Record<string, unknown> | null;
  channel_code: string;
  channel_display_name: string;
  is_wa_web: boolean;
  candidate: InboxCandidateOption | null;
}

/**
 * Shared loader for the Consultant Inbox thread list.
 * Used by both GET /api/inbox/threads and the server-rendered /inbox page so the
 * first paint arrives with data (no client -> API waterfall) while polling keeps
 * using the same query shape.
 */
export async function loadInboxThreads(supabase: SupabaseClient): Promise<{
  threads: InboxThreadSummary[];
  candidates: InboxCandidateOption[];
}> {
  const [threadsRes, channelsRes, candidatesRes] = await Promise.all([
    supabase
      .from("conversations")
      .select(
        "id, candidate_id, channel, channel_id, external_thread_id, thread_status, primary_language, human_takeover_active, last_message_at, created_at, metadata"
      )
      .eq("record_kind", "thread")
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(50),
    supabase.from("communication_channels").select("id, code, display_name"),
    supabase
      .from("candidates")
      .select("id, full_name, candidate_code, nationality, tokutei_sector, jlpt_level")
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  const channelMap = new Map(
    (channelsRes.data ?? []).map((c) => [c.id as string, c])
  );
  const candidateMap = new Map(
    (candidatesRes.data ?? []).map((c) => [c.id as string, c])
  );

  const threads = (threadsRes.data ?? []).map((t) => {
    const ch = t.channel_id ? channelMap.get(t.channel_id as string) : null;
    const cand = t.candidate_id ? candidateMap.get(t.candidate_id as string) : null;
    return {
      ...t,
      channel_code: (ch?.code as string) ?? (t.channel as string),
      channel_display_name: (ch?.display_name as string) ?? (t.channel as string),
      is_wa_web: isWhatsAppWebConversation({
        metadata: t.metadata,
        external_thread_id: (t.external_thread_id as string | null) ?? null,
      }),
      candidate: cand ?? null,
    };
  }) as InboxThreadSummary[];

  return {
    threads,
    candidates: (candidatesRes.data ?? []) as InboxCandidateOption[],
  };
}
