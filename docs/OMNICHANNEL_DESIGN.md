# Omnichannel Architecture — Official-API Provider Hub

> **Version:** 2.0.0  
> **Policy:** Official vendor APIs ONLY. Personal/unofficial social accounts are strictly prohibited.  
> **Rollout:** Implement **Website Chat** first; WhatsApp, Messenger, Instagram, Zalo OA, and Telegram plug into the same `ChannelAdapter` contract when official business accounts are approved.

---

## 1. Omnichannel Hub Topology

```mermaid
flowchart LR
    subgraph OfficialChannels["Official Channel Providers"]
        WEB["Website Chat\n(Phase 1 — Active First)"]
        WA["WhatsApp Business\nCloud API"]
        FB["Meta Messenger\nGraph API"]
        IG["Instagram Messaging\nAPI"]
        ZALO["Zalo Official Account\nOpen API"]
        TG["Telegram Bot API"]
    end

    subgraph Adapters["ChannelAdapter Layer (src/modules/omnichannel/adapters/)"]
        A_WEB["WebsiteChatAdapter"]
        A_WA["WhatsAppCloudAdapter\n(Contract / Stub)"]
        A_META["MetaMessagingAdapter\n(Contract / Stub)"]
        A_ZALO["ZaloOAAdapter\n(Contract / Stub)"]
        A_TG["TelegramBotAdapter\n(Contract / Stub)"]
    end

    subgraph Hub["Omnichannel Hub & Delivery Gate"]
        INGEST["Inbound Normalizer\n+ channel_webhook_events\n(Idempotent)"]
        DELIV["Message Delivery Service\n(Requires Valid Approval Hash)"]
    end

    WEB <--> A_WEB
    WA <--> A_WA
    FB & IG <--> A_META
    ZALO <--> A_ZALO
    TG <--> A_TG

    A_WEB & A_WA & A_META & A_ZALO & A_TG --> INGEST
    DELIV --> A_WEB & A_WA & A_META & A_ZALO & A_TG
```

---

## 2. Unified `ChannelAdapter` Interface Contract

Every channel implements the exact same TypeScript contract (`src/modules/omnichannel/types.ts`):

```typescript
export type ChannelCode =
  | "website_chat"
  | "whatsapp"
  | "messenger"
  | "instagram"
  | "zalo_oa"
  | "telegram";

export interface NormalizedInboundMessage {
  channelCode: ChannelCode;
  externalAccountId: string;
  externalEventId: string;
  externalThreadId: string;
  externalUserId: string;
  externalMessageId: string;
  senderDisplayName?: string;
  text: string;
  attachments?: Array<{ type: string; url?: string; mimeType?: string }>;
  receivedAt: string;
  rawPayload: Record<string, unknown>;
}

export interface OutboundDeliveryRequest {
  channelAccountId: string;
  externalThreadId: string;
  externalUserId: string;
  text: string;
  idempotencyKey: string;
  approvalId: string;
  verifiedContentSha256: string;
}

export interface OutboundDeliveryResponse {
  ok: boolean;
  providerMessageId?: string;
  retryable: boolean;
  rawResponse?: Record<string, unknown>;
  errorMessage?: string;
}

export interface ChannelAdapter {
  readonly channelCode: ChannelCode;
  readonly isOfficialApiOnly: true;
  verifyWebhookSignature(rawBody: string, headers: Headers): Promise<boolean>;
  parseInboundWebhook(rawBody: string, headers: Headers): Promise<NormalizedInboundMessage[]>;
  sendApprovedMessage(request: OutboundDeliveryRequest): Promise<OutboundDeliveryResponse>;
}
```

---

## 3. Official Provider Matrix (Compliance & Constraints)

| Channel | Official API | Webhook Auth | Outbound Window / Policy Constraints | Rollout Phase |
| :--- | :--- | :--- | :--- | :---: |
| **Website Chat** | First-party Recruitment OS API | Signed session token / HMAC | No 24h window restriction; full realtime/polling control | **Phase 4 (First)** |
| **WhatsApp** | WhatsApp Business Cloud API (Meta) | `X-Hub-Signature-256` (App Secret) | 24-hour customer service window; approved templates required outside window | Adapter Contract |
| **Meta Messenger** | Meta Graph Messenger Platform API | `X-Hub-Signature-256` (App Secret) | 24-hour standard messaging window; official Facebook Page required | Adapter Contract |
| **Instagram** | Instagram Messaging API (Meta) | `X-Hub-Signature-256` (App Secret) | Official Instagram Professional account linked to Meta App; 24h window | Adapter Contract |
| **Zalo OA** | Zalo Official Account Open API v3 | Zalo OA MAC / App Secret | Official verified OA + OAuth refresh token; quota/follower rules apply | Adapter Contract |
| **Telegram** | Telegram Bot API | `X-Telegram-Bot-Api-Secret-Token` | Official Bot token from `@BotFather`; user must initiate `/start` first | Adapter Contract |

> **Strict Prohibition:** Personal WhatsApp Web scraping, personal Facebook/Zalo automation, or unofficial browser-session relays are forbidden due to account bans, data-leak risk, and Tokutei compliance violations.
>
> **Opt-in Unofficial Companion Bridge (disabled by default, explicit risk acceptance):** The self-hosted WhatsApp Web QR linked-device bridge (`scripts/wa-web-bridge.mjs`) is documented separately in [`WHATSAPP_WEB_QR_BRIDGE.md`](./WHATSAPP_WEB_QR_BRIDGE.md). It is **not** the official Cloud API rollout, is isolated via `metadata.transport = "wa_web"` + `waweb:` thread prefix, and remains Approval-First. It is only suitable for small-volume trials on a secondary number; the official WhatsApp Business Cloud API remains required for production business hotlines.

---

## 4. Phase 4 Website Chat Implementation Design

Website Chat is the first end-to-end production channel because it requires zero third-party app review while exercising the entire v2.0 architecture:
1. **Candidate Session Endpoint:** `POST /api/channels/website/session` creates or resumes a signed anonymous/candidate chat token linked to a `conversations` thread (`channel_code = 'website_chat'`).
2. **Inbound Endpoint:** `POST /api/channels/website/messages` validates session token + idempotency key → persists to `channel_webhook_events` & `messages` → triggers `AI Orchestrator` (detect language → translate to `vi` → draft reply → Risk Guard → pending approval).
3. **Candidate Status UX:** While waiting for human approval, the Website Chat widget displays a localized status indicator (e.g., *"Tư vấn viên đang kiểm tra thông tin cho bạn..."* / *"Konsultan kami sedang memverifikasi informasi untuk Anda..."*) — **never** exposing unapproved AI drafts to the candidate.
4. **Approved Delivery:** Once staff approves the exact revision in **Consultant Inbox / Approval Center**, `MessageDeliveryService` writes the approved outbound `messages` row + `message_delivery_logs` entry, and the Website Chat widget renders the approved message on its next poll/subscription tick.

---

## 5. Webhook Idempotency & Retry Safety

1. Every inbound webhook is inserted into `channel_webhook_events` with `UNIQUE (channel_code, external_event_id)`.
2. Duplicate deliveries from Meta/Zalo/Telegram return `200 OK` immediately without creating duplicate `messages` or `ai_tasks`.
3. Every outbound send uses a deterministic `idempotency_key` (`delivery:<approval_id>:<draft_revision_id>`) stored in `message_delivery_logs` so retrying a network timeout never double-sends to a candidate.
