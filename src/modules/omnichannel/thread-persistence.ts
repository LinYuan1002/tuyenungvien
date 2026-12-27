import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CreateConversationInput } from "@/modules/candidates/schema";

const CHANNEL_CODES: Record<CreateConversationInput["channel"], string> = {
  whatsapp: "whatsapp",
  messenger: "messenger",
  instagram: "instagram",
  internal: "internal",
  zalo: "zalo_oa",
  line: "line",
  facebook: "messenger",
  email: "email",
  phone: "phone",
  ai_copilot: "ai_copilot",
};

// Channels accepted directly by conversations.channel after migration 0012.
const DIRECT_CONTACT_CHANNELS = new Set(["whatsapp", "messenger", "instagram"]);

// Legacy fallback keeps inserts working on databases that have not applied
// migration 202612270012_indonesia_contact_channels_config.sql yet.
const LEGACY_CHANNEL_FALLBACK: Record<string, string> = {
  internal: "internal",
  zalo_oa: "zalo",
  line: "line",
  messenger: "facebook",
  instagram: "facebook",
  email: "email",
  phone: "phone",
  ai_copilot: "ai_copilot",
  website_chat: "internal",
  whatsapp: "internal",
  telegram: "internal",
};

export function resolveStoredConversationChannel(channelCode: string): {
  primary: string;
  legacyFallback: string;
} {
  const legacyFallback = LEGACY_CHANNEL_FALLBACK[channelCode] ?? "internal";
  return {
    primary: DIRECT_CONTACT_CHANNELS.has(channelCode) ? channelCode : legacyFallback,
    legacyFallback,
  };
}

export type ThreadChannel = CreateConversationInput["channel"] | "website_chat";

export async function getOrCreateCandidateThread(
  supabase: SupabaseClient,
  params: {
    candidateId: string;
    channel: ThreadChannel;
    externalThreadId?: string | null;
    primaryLanguage?: string;
    senderName?: string;
  }
): Promise<string> {
  const channelCode = CHANNEL_CODES[params.channel as CreateConversationInput["channel"]]
    ?? params.channel;
  const { primary: storedChannel, legacyFallback } =
    resolveStoredConversationChannel(channelCode);

  const { data: channel, error: channelError } = await supabase
    .from("communication_channels")
    .select("id")
    .eq("code", channelCode)
    .maybeSingle();

  if (channelError || !channel) {
    throw new Error(`Không tìm thấy kênh hội thoại ${channelCode}: ${channelError?.message ?? "missing channel"}`);
  }

  // Match by channel_id (not the legacy text column) so threads created before
  // migration 0012 and threads created after it are treated as the same thread.
  const findThread = async () => {
    let query = supabase
      .from("conversations")
      .select("id")
      .eq("record_kind", "thread")
      .eq("candidate_id", params.candidateId)
      .eq("channel_id", channel.id);
    query = params.externalThreadId
      ? query.eq("external_thread_id", params.externalThreadId)
      : query.is("external_thread_id", null);
    return query.limit(1).maybeSingle();
  };

  const existing = await findThread();
  if (existing.error) {
    throw new Error(`Không thể tìm hội thoại: ${existing.error.message}`);
  }
  if (existing.data) return existing.data.id as string;

  const insertThread = async (channelValue: string) => {
    const now = new Date().toISOString();
    return supabase
      .from("conversations")
      .insert({
        candidate_id: params.candidateId,
        channel: channelValue,
        channel_id: channel.id,
        external_thread_id: params.externalThreadId ?? null,
        direction: "system",
        sender_name: params.senderName ?? `${channelCode}_hub`,
        content: "[THREAD_HEADER_V2]",
        record_kind: "thread",
        thread_status: "open",
        primary_language: params.primaryLanguage ?? "vi",
        last_message_at: now,
        metadata: { channel_code: channelCode },
      })
      .select("id")
      .single();
  };

  let { data: created, error: createError } = await insertThread(storedChannel);

  // Databases still enforcing the pre-0012 channel list reject the new codes;
  // transparently fall back to the legacy column value while metadata keeps the
  // exact channel code.
  if (createError?.code === "23514" && legacyFallback !== storedChannel) {
    const fallback = await insertThread(legacyFallback);
    created = fallback.data;
    createError = fallback.error;
  }

  if (createError?.code === "23505") {
    const recovered = await findThread();
    if (recovered.data) return recovered.data.id as string;
  }
  if (createError || !created) {
    throw new Error(`Không thể tạo hội thoại: ${createError?.message ?? "missing thread"}`);
  }

  const { error: participantError } = await supabase
    .from("conversation_participants")
    .insert({
      conversation_id: created.id,
      participant_type: "candidate",
      candidate_id: params.candidateId,
    });

  if (participantError && participantError.code !== "23505") {
    throw new Error(`Không thể lưu người tham gia hội thoại: ${participantError.message}`);
  }

  return created.id as string;
}

export async function appendThreadMessage(
  supabase: SupabaseClient,
  params: {
    conversationId: string;
    candidateId: string;
    direction: "inbound" | "outbound" | "system";
    senderType: "candidate" | "staff" | "ai_draft" | "system";
    senderName: string;
    content: string;
    deliveryStatus?: "received" | "draft" | "pending_approval";
    originalLanguage?: string;
    externalMessageId?: string | null;
    contentType?: "text" | "system";
    metadata?: Record<string, unknown>;
  }
) {
  const { data, error } = await supabase
    .from("messages")
    .insert({
      conversation_id: params.conversationId,
      candidate_id: params.candidateId,
      direction: params.direction,
      sender_type: params.senderType,
      sender_name: params.senderName,
      original_content: params.content,
      original_language: params.originalLanguage ?? "vi",
      content_type: params.contentType ?? "text",
      delivery_status: params.deliveryStatus ?? "received",
      external_message_id: params.externalMessageId ?? null,
      metadata: params.metadata ?? {},
    })
    .select("id, created_at")
    .single();

  if (error || !data) {
    throw new Error(`Không thể lưu tin nhắn: ${error?.message ?? "missing message"}`);
  }

  const { error: updateError } = await supabase
    .from("conversations")
    .update({ last_message_at: data.created_at })
    .eq("id", params.conversationId)
    .eq("record_kind", "thread");

  if (updateError) {
    console.error("Failed to update conversation last_message_at after saving message:", updateError);
  }

  return data as { id: string; created_at: string };
}
