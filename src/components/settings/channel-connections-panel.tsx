"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Copy, Globe, Link2, RefreshCw, ShieldAlert } from "lucide-react";

interface ChannelStatusItem {
  code: string;
  displayName: string;
  officialApiOnly: boolean;
  isImplemented: boolean;
  isConfigured: boolean;
  isEnabledInDb: boolean;
  requiredEnvRefs: string[];
  configuredEnvRefs: string[];
  webhookPath: string | null;
}

export function ChannelConnectionsPanel({ appUrl }: { appUrl: string }) {
  const [channels, setChannels] = useState<ChannelStatusItem[]>([]);
  const [role, setRole] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadChannels = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/channels", { cache: "no-store" });
      const json = await res.json();
      if (res.ok && json.ok) {
        setChannels(json.data.channels ?? []);
        setRole(json.data.role ?? "");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadChannels();
  }, [loadChannels]);

  async function toggleChannel(code: string, nextEnabled: boolean) {
    setBusyCode(code);
    setNotice(null);
    try {
      const res = await fetch("/api/channels", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, isEnabled: nextEnabled }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setNotice(json?.error?.message || "Không thể thay đổi trạng thái kênh.");
      } else {
        setNotice(
          `Đã ${nextEnabled ? "bật" : "tắt"} kênh ${code} trong communication_channels.`
        );
        await loadChannels();
      }
    } finally {
      setBusyCode(null);
    }
  }

  function copyWebhook(path: string) {
    const full = `${appUrl.replace(/\/$/, "")}${path}`;
    void navigator.clipboard.writeText(full);
    setCopiedPath(path);
    setTimeout(() => setCopiedPath(null), 1800);
  }

  const canManage = role === "SUPER_ADMIN" || role === "ADMIN";

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Link2 className="h-4 w-4 text-teal-600" />
            Kết nối Mạng xã hội (Official APIs Only — Omnichannel Hub)
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Nhận tin từ WhatsApp Business, Facebook Messenger, Instagram, Zalo OA trực tiếp vào{" "}
            <strong>Consultant Inbox</strong> (tự động dịch 2 chiều & bắt buộc duyệt trước khi gửi).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadChannels()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Kiểm tra trạng thái
        </button>
      </div>

      {notice && (
        <div className="border-b border-teal-100 bg-teal-50/70 px-5 py-2.5 text-xs font-medium text-teal-800">
          {notice}
        </div>
      )}

      <div className="divide-y divide-slate-100">
        {channels.map((ch) => {
          const fullWebhook = ch.webhookPath
            ? `${appUrl.replace(/\/$/, "")}${ch.webhookPath}`
            : null;
          return (
            <div
              key={ch.code}
              className="flex flex-wrap items-start justify-between gap-4 px-5 py-4"
            >
              <div className="min-w-[260px] flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Globe className="h-3.5 w-3.5 text-teal-600" />
                  <span className="text-xs font-semibold text-slate-900">
                    {ch.displayName}
                  </span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                    {ch.code}
                  </span>
                  {ch.isConfigured ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                      <CheckCircle2 className="h-3 w-3" />
                      Đã đủ Env Token
                    </span>
                  ) : ch.isImplemented ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                      <ShieldAlert className="h-3 w-3" />
                      Chờ điền Env Token
                    </span>
                  ) : (
                    <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
                      Sẵn sàng mở rộng (Stub)
                    </span>
                  )}
                </div>

                {fullWebhook && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                    <span className="font-medium">Webhook URL:</span>
                    <code className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-800">
                      {fullWebhook}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyWebhook(ch.webhookPath!)}
                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50"
                    >
                      <Copy className="h-3 w-3" />
                      {copiedPath === ch.webhookPath ? "Đã copy" : "Copy"}
                    </button>
                  </div>
                )}

                {ch.requiredEnvRefs.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="text-[11px] text-slate-500">Biến môi trường server:</span>
                    {ch.requiredEnvRefs.map((ref) => {
                      const has = ch.configuredEnvRefs.includes(ref);
                      return (
                        <code
                          key={ref}
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                            has
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                              : "border-slate-200 bg-slate-50 text-slate-500"
                          }`}
                        >
                          {has ? "✓ " : "○ "}
                          {ref}
                        </code>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                    ch.isEnabledInDb
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-slate-100 text-slate-500"
                  }`}
                >
                  {ch.isEnabledInDb ? "Đang bật" : "Đang tắt"}
                </span>
                {canManage && ch.isImplemented && (
                  <button
                    type="button"
                    disabled={busyCode === ch.code}
                    onClick={() => void toggleChannel(ch.code, !ch.isEnabledInDb)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                      ch.isEnabledInDb
                        ? "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        : "bg-teal-600 text-white hover:bg-teal-700"
                    }`}
                  >
                    {ch.isEnabledInDb ? "Tắt kênh" : "Bật kênh"}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
