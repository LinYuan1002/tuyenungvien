import type {
  AdapterDeliveryResult,
  ChannelAdapter,
  OfficialChannelCode,
} from "../types.ts";

class DisabledOfficialAdapterStub implements ChannelAdapter {
  readonly code: OfficialChannelCode;
  readonly displayName: string;
  readonly officialApiOnly = true as const;
  readonly isImplemented = false;
  readonly requiredEnvRefs: readonly string[];

  constructor(params: {
    code: OfficialChannelCode;
    displayName: string;
    requiredEnvRefs: readonly string[];
  }) {
    this.code = params.code;
    this.displayName = params.displayName;
    this.requiredEnvRefs = params.requiredEnvRefs;
  }

  verifyWebhookSignature(): boolean {
    return false;
  }

  async sendApprovedMessage(): Promise<AdapterDeliveryResult> {
    return {
      ok: false,
      providerMessageId: null,
      deliveryStatus: "failed",
      providerResponse: {
        adapter: this.code,
        status: "not_configured",
        required_env_refs: this.requiredEnvRefs,
      },
      errorMessage: `Kênh ${this.displayName} chưa được kích hoạt/cấu hình Official API credentials (${this.requiredEnvRefs.join(", ")}).`,
    };
  }
}

export const OFFICIAL_CHANNEL_STUBS: readonly ChannelAdapter[] = [
  new DisabledOfficialAdapterStub({
    code: "telegram",
    displayName: "Telegram Bot API",
    requiredEnvRefs: ["TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET_TOKEN"],
  }),
  new DisabledOfficialAdapterStub({
    code: "line",
    displayName: "LINE Official Account Messaging API",
    requiredEnvRefs: ["LINE_CHANNEL_ACCESS_TOKEN", "LINE_CHANNEL_SECRET"],
  }),
];
