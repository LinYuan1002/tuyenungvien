import {
  InstagramAdapter,
  MessengerAdapter,
  WhatsAppCloudAdapter,
} from "./adapters/meta.ts";
import { OFFICIAL_CHANNEL_STUBS } from "./adapters/official-stubs.ts";
import { WebsiteChatAdapter } from "./adapters/website-chat.ts";
import { ZaloOAAdapter } from "./adapters/zalo-oa.ts";
import type { ChannelAdapter, OfficialChannelCode } from "./types.ts";

const ALL_ADAPTERS: readonly ChannelAdapter[] = [
  new WebsiteChatAdapter(),
  new WhatsAppCloudAdapter(),
  MessengerAdapter,
  InstagramAdapter,
  new ZaloOAAdapter(),
  ...OFFICIAL_CHANNEL_STUBS,
];

const ADAPTER_MAP = new Map<OfficialChannelCode, ChannelAdapter>(
  ALL_ADAPTERS.map((adapter) => [adapter.code, adapter])
);

export function getChannelAdapter(code: string): ChannelAdapter | null {
  return ADAPTER_MAP.get(code as OfficialChannelCode) ?? null;
}

export function isAdapterConfigured(adapter: ChannelAdapter): boolean {
  if (!adapter.isImplemented) return false;
  if (adapter.requiredEnvRefs.length === 0) return true;
  return adapter.requiredEnvRefs.every((ref) => Boolean(process.env[ref]?.trim()));
}

export function listChannelAdapters() {
  return ALL_ADAPTERS.map((adapter) => ({
    code: adapter.code,
    displayName: adapter.displayName,
    officialApiOnly: adapter.officialApiOnly,
    isImplemented: adapter.isImplemented,
    isConfigured: isAdapterConfigured(adapter),
    requiredEnvRefs: adapter.requiredEnvRefs,
    configuredEnvRefs: adapter.requiredEnvRefs.filter((ref) =>
      Boolean(process.env[ref]?.trim())
    ),
  }));
}
