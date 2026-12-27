export type OfficialChannelCode =
  | "website_chat"
  | "whatsapp"
  | "messenger"
  | "instagram"
  | "zalo_oa"
  | "telegram"
  | "line";

export interface NormalizedInboundMessage {
  channelCode: OfficialChannelCode;
  externalThreadId: string;
  externalMessageId: string;
  senderName: string;
  content: string;
  detectedLanguageHint?: string | null;
  receivedAt: string;
  rawMetadata?: Record<string, unknown>;
}

export interface VerifiedOutboundPayload {
  conversationId: string;
  candidateId: string;
  messageId: string;
  approvalId: string;
  draftRevisionId: string;
  verifiedContentSha256: string;
  channelCode: OfficialChannelCode;
  externalThreadId?: string | null;
  content: string;
  targetLanguage: string;
  idempotencyKey: string;
  /** Server-resolved DB/env credentials passed by MessageDeliveryService (never client-supplied). */
  resolvedCredentials?: {
    accessToken: string;
    externalAccountId?: string;
    source?: "database" | "env";
  } | null;
}

export interface AdapterDeliveryResult {
  ok: boolean;
  providerMessageId: string | null;
  deliveryStatus: "sent" | "delivered" | "failed";
  providerResponse: Record<string, unknown>;
  errorMessage?: string;
}

/**
 * Official-API-only Omnichannel Provider Adapter contract.
 * Personal/unofficial scraping or browser-automation adapters are strictly prohibited.
 */
export interface ChannelAdapter {
  readonly code: OfficialChannelCode;
  readonly displayName: string;
  readonly officialApiOnly: true;
  readonly isImplemented: boolean;
  readonly requiredEnvRefs: readonly string[];

  /**
   * Verifies webhook signature for external official providers (HMAC/secret).
   */
  verifyWebhookSignature(rawBody: string, signatureHeader: string | null): boolean;

  /**
   * Dispatches an ALREADY-APPROVED, hash-verified outbound message.
   * Must ONLY be called by MessageDeliveryService after DB + App Delivery Gate passes.
   */
  sendApprovedMessage(payload: VerifiedOutboundPayload): Promise<AdapterDeliveryResult>;
}
