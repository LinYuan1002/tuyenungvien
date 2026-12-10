import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CreateConversationInput } from "@/modules/candidates/schema";

const CHANNEL_CODES: Record<CreateConversationInput["channel"], string> = {
  internal: "internal",
  zalo: "zalo_oa",
  line: "line",
  facebook: "messenger",
  email: "email",
  phone: "phone",
  ai_copilot: "ai_copilot",
};

const CHANNEL_LABELS: Record<string, string> = {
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
  const legacyChannel = CHANNEL_LABELS[channelCode] ?? "internal";

  const { data: channel, error: channelError } = await supabase
    .from("communication_channels")
    .select("id")
    .eq("code", channelCode)
    .maybeSingle();

  if (channelError || !channel) {
    throw new Error(`Không tìm thấy kênh hội thoại ${channelCode}: ${channelError?.message ?? "missing channel"}`);
  }

  const findThread = async () => {
    let query = supabase
      .from("conversations")
      .select("id")
      .eq("record_kind", "thread")
      .eq("candidate_id", params.candidateId)
      .eq("channel_id", channel.id)
      .eq("channel", legacyChannel);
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

  const now = new Date().toISOString();
  const { data: created, error: createError } = await supabase
    .from("conversations")
    .insert({
      candidate_id: params.candidateId,
      channel: legacyChannel,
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
