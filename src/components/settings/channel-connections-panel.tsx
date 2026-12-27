"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Unplug,
  X,
} from "lucide-react";

interface ChannelStatusItem {
  code: string;
  displayName: string;
  officialApiOnly: boolean;
  isImplemented: boolean;
  isConfigured: boolean;
  activeDbAccounts?: number;
  isEnabledInDb: boolean;
  requiredEnvRefs: string[];
  configuredEnvRefs: string[];
  webhookPath: string | null;
}

interface ConnectedAccountItem {
  id: string;
  channelCode: string;
  channelDisplayName: string;
  accountName: string;
  externalAccountId: string;
  status: string;
  maskedToken: string;
  hasAppSecret: boolean;
  verifyTokenSet: boolean;
  updatedAt: string;
}

type ConnectableChannelCode = "whatsapp" | "messenger" | "instagram" | "zalo_oa";
type QuickProvider = "meta" | "zalo_oa";

interface DiscoveredCandidateItem {
  channelCode: ConnectableChannelCode;
  accountName: string;
  externalAccountId: string;
  accessToken?: string;
  tokenSource: "input" | "page";
  detail?: string;
}

function candidateKey(candidate: DiscoveredCandidateItem): string {
  return `${candidate.channelCode}:${candidate.externalAccountId}`;
}

const DISCOVERY_CHANNEL_LABEL: Record<ConnectableChannelCode, string> = {
  messenger: "Facebook Page / Messenger",
  instagram: "Instagram Business",
  whatsapp: "WhatsApp Business",
  zalo_oa: "Zalo OA",
};

const CHANNEL_FORM_META: Record<
  ConnectableChannelCode,
  {
    nameLabel: string;
    namePlaceholder: string;
    idLabel: string;
    idPlaceholder: string;
    tokenLabel: string;
    tokenPlaceholder: string;
    docsUrl: string;
    docsLabel: string;
  }
> = {
  messenger: {
    nameLabel: "Tên Fanpage Facebook",
    namePlaceholder: "VD: Tuyển dụng Tokutei Nhật Bản",
    idLabel: "Facebook Page ID",
    idPlaceholder: "VD: 109876543210987",
    tokenLabel: "Page Access Token (Meta Graph API)",
    tokenPlaceholder: "EAA...",
    docsUrl: "https://developers.facebook.com/apps/",
    docsLabel: "Mở Meta for Developers",
  },
  instagram: {
    nameLabel: "Tên tài khoản Instagram Business",
    namePlaceholder: "VD: @tokutei.japan.jobs",
    idLabel: "Instagram Business Account ID",
    idPlaceholder: "VD: 17841400000000000",
    tokenLabel: "Meta Page / IG Access Token",
    tokenPlaceholder: "EAA...",
    docsUrl: "https://developers.facebook.com/apps/",
    docsLabel: "Mở Meta for Developers",
  },
  whatsapp: {
    nameLabel: "Tên tài khoản WhatsApp Business",
    namePlaceholder: "VD: Hotline WhatsApp Indonesia",
    idLabel: "WhatsApp Phone Number ID",
    idPlaceholder: "VD: 123456789012345",
    tokenLabel: "WhatsApp Cloud API Access Token",
    tokenPlaceholder: "EAA...",
    docsUrl: "https://developers.facebook.com/apps/",
    docsLabel: "Mở WhatsApp Cloud API",
  },
  zalo_oa: {
    nameLabel: "Tên Zalo Official Account",
    namePlaceholder: "VD: Tuyển Dụng Nhật Bản OA",
    idLabel: "Zalo OA ID",
    idPlaceholder: "VD: 4123456789012345678",
    tokenLabel: "Zalo OA Access Token",
    tokenPlaceholder: "Dán Access Token từ Zalo Developers...",
    docsUrl: "https://developers.zalo.me/",
    docsLabel: "Mở Zalo Developers",
  },
};

function isConnectable(code: string): code is ConnectableChannelCode {
  return (
    code === "whatsapp" ||
    code === "messenger" ||
    code === "instagram" ||
    code === "zalo_oa"
  );
}

export function ChannelConnectionsPanel({ appUrl }: { appUrl: string }) {
  const [channels, setChannels] = useState<ChannelStatusItem[]>([]);
  const [accounts, setAccounts] = useState<ConnectedAccountItem[]>([]);
  const [role, setRole] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // Inline connect modal/drawer per channel
  const [connectingChannel, setConnectingChannel] =
    useState<ConnectableChannelCode | null>(null);
  const [accountName, setAccountName] = useState("");
  const [externalAccountId, setExternalAccountId] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [verifyToken, setVerifyToken] = useState("");
  const [savingAccount, setSavingAccount] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  // Quick connect: paste ONE access token → auto-detect accounts → save
  const [quickProvider, setQuickProvider] = useState<QuickProvider>("meta");
  const [quickToken, setQuickToken] = useState("");
  const [quickAppSecret, setQuickAppSecret] = useState("");
  const [quickVerifyToken, setQuickVerifyToken] = useState("");
  const [showQuickAdvanced, setShowQuickAdvanced] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [discovered, setDiscovered] = useState<DiscoveredCandidateItem[]>([]);
  const [selectedCandidates, setSelectedCandidates] = useState<
    Record<string, boolean>
  >({});
  const [quickWarnings, setQuickWarnings] = useState<string[]>([]);
  const [savingQuick, setSavingQuick] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [chRes, accRes] = await Promise.all([
        fetch("/api/channels", { cache: "no-store" }),
        fetch("/api/channels/accounts", { cache: "no-store" }).catch(() => null),
      ]);

      const chJson = await chRes.json();
      if (chRes.ok && chJson.ok) {
        setChannels(chJson.data.channels ?? []);
        setRole(chJson.data.role ?? "");
      }

      if (accRes && accRes.ok) {
        const accJson = await accRes.json();
        if (accJson.ok) {
          setAccounts(
            (accJson.data.accounts ?? []).filter(
              (a: ConnectedAccountItem) => a.status === "active"
            )
          );
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  function openConnectForm(code: ConnectableChannelCode) {
    setConnectingChannel(code);
    setAccountName("");
    setExternalAccountId("");
    setAccessToken("");
    setAppSecret("");
    setVerifyToken("");
    setNotice(null);
  }

  function resetQuickDiscovery(keepToken = false) {
    setDiscovered([]);
    setSelectedCandidates({});
    setQuickWarnings([]);
    if (!keepToken) {
      setQuickToken("");
      setQuickAppSecret("");
      setQuickVerifyToken("");
    }
  }

  function generateVerifyToken() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const token = `recos_${Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")}`;
    setQuickVerifyToken(token);
  }

  async function handleQuickDiscover() {
    if (quickToken.trim().length < 10) {
      setNotice({
        type: "err",
        text: "Vui lòng dán Access Token đầy đủ trước khi tự động nhận diện.",
      });
      return;
    }
    setDiscovering(true);
    setNotice(null);
    resetQuickDiscovery(true);
    try {
      const res = await fetch("/api/channels/accounts/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelCode: quickProvider,
          accessToken: quickToken.trim(),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        data?: {
          candidates?: DiscoveredCandidateItem[];
          warnings?: string[];
        };
        error?: { message?: string };
      };
      if (!res.ok || !json.ok) {
        setNotice({
          type: "err",
          text:
            json.error?.message ??
            "Không thể tự động nhận diện tài khoản từ Access Token.",
        });
        return;
      }
      const list = json.data?.candidates ?? [];
      setDiscovered(list);
      setQuickWarnings(json.data?.warnings ?? []);
      const initial: Record<string, boolean> = {};
      for (const candidate of list) {
        initial[candidateKey(candidate)] = true;
      }
      setSelectedCandidates(initial);
      if (list.length > 0) {
        setNotice({
          type: "ok",
          text: `Đã nhận diện ${list.length} tài khoản. Kiểm tra và bấm Lưu để kết nối.`,
        });
      }
    } catch {
      setNotice({
        type: "err",
        text: "Lỗi kết nối khi tự động nhận diện tài khoản.",
      });
    } finally {
      setDiscovering(false);
    }
  }

  async function handleQuickSave() {
    const chosen = discovered.filter(
      (candidate) => selectedCandidates[candidateKey(candidate)]
    );
    if (chosen.length === 0) {
      setNotice({
        type: "err",
        text: "Hãy chọn ít nhất một tài khoản để kết nối.",
      });
      return;
    }
    setSavingQuick(true);
    setNotice(null);
    let okCount = 0;
    const failures: string[] = [];
    try {
      for (const candidate of chosen) {
        try {
          const res = await fetch("/api/channels/accounts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              channelCode: candidate.channelCode,
              accountName: candidate.accountName,
              externalAccountId: candidate.externalAccountId,
              accessToken: candidate.accessToken ?? quickToken.trim(),
              appSecret:
                quickProvider === "meta"
                  ? quickAppSecret.trim() || null
                  : null,
              verifyToken:
                quickProvider === "meta"
                  ? quickVerifyToken.trim() || null
                  : null,
            }),
          });
          const json = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            error?: { message?: string };
          };
          if (res.ok && json.ok) {
            okCount += 1;
          } else {
            failures.push(
              `${candidate.accountName}: ${json.error?.message ?? "Không thể lưu kết nối"}`
            );
          }
        } catch {
          failures.push(`${candidate.accountName}: Lỗi kết nối mạng`);
        }
      }

      if (failures.length === 0) {
        setNotice({
          type: "ok",
          text: `Đã mã hóa (AES-256-GCM), kết nối ${okCount} tài khoản và tự động bật kênh!`,
        });
        resetQuickDiscovery();
      } else {
        setNotice({
          type: okCount > 0 ? "ok" : "err",
          text: `Đã kết nối ${okCount}/${chosen.length} tài khoản. Lỗi: ${failures.join("; ")}`,
        });
      }
      await loadAll();
    } finally {
      setSavingQuick(false);
    }
  }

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
        setNotice({
          type: "err",
          text: json?.error?.message || "Không thể thay đổi trạng thái kênh.",
        });
      } else {
        setNotice({
          type: "ok",
          text: `Đã ${nextEnabled ? "bật" : "tắt"} kênh ${code}.`,
        });
        await loadAll();
      }
    } finally {
      setBusyCode(null);
    }
  }

  async function handleTestBeforeSave() {
    if (!connectingChannel || !externalAccountId.trim() || !accessToken.trim()) {
      setNotice({
        type: "err",
        text: "Vui lòng nhập ID tài khoản và Access Token trước khi test.",
      });
      return;
    }
    setTestingId("draft");
    setNotice(null);
    try {
      const res = await fetch("/api/channels/accounts/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelCode: connectingChannel,
          externalAccountId: externalAccountId.trim(),
          accessToken: accessToken.trim(),
        }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        data?: { message: string; displayInfo?: string };
        error?: { message?: string };
      };
      if (!res.ok || !json.ok) {
        setNotice({
          type: "err",
          text: json.error?.message ?? "Kiểm tra kết nối thất bại.",
        });
      } else {
        if (!accountName.trim() && json.data?.displayInfo) {
          setAccountName(json.data.displayInfo);
        }
        setNotice({
          type: "ok",
          text: json.data?.message ?? "Kết nối hợp lệ!",
        });
      }
    } finally {
      setTestingId(null);
    }
  }

  async function handleSaveAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!connectingChannel) return;
    setSavingAccount(true);
    setNotice(null);
    try {
      const res = await fetch("/api/channels/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelCode: connectingChannel,
          accountName: accountName.trim(),
          externalAccountId: externalAccountId.trim(),
          accessToken: accessToken.trim(),
          appSecret: appSecret.trim() || null,
          verifyToken: verifyToken.trim() || null,
        }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        error?: { message?: string };
      };
      if (!res.ok || !json.ok) {
        setNotice({
          type: "err",
          text: json.error?.message ?? "Không thể lưu kết nối mạng xã hội.",
        });
        return;
      }

      setConnectingChannel(null);
      setNotice({
        type: "ok",
        text: "Đã mã hóa (AES-256-GCM), lưu kết nối và tự động bật kênh thành công!",
      });
      await loadAll();
    } finally {
      setSavingAccount(false);
    }
  }

  async function handleTestSavedAccount(accountId: string) {
    setTestingId(accountId);
    setNotice(null);
    try {
      const res = await fetch("/api/channels/accounts/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        data?: { message: string };
        error?: { message?: string };
      };
      setNotice({
        type: res.ok && json.ok ? "ok" : "err",
        text:
          res.ok && json.ok
            ? (json.data?.message ?? "Kết nối hoạt động tốt!")
            : (json.error?.message ?? "Kiểm tra kết nối thất bại."),
      });
    } finally {
      setTestingId(null);
    }
  }

  async function handleDisconnectAccount(accountId: string) {
    setNotice(null);
    const res = await fetch(
      `/api/channels/accounts?id=${encodeURIComponent(accountId)}`,
      { method: "DELETE" }
    );
    if (res.ok) {
      setNotice({
        type: "ok",
        text: "Đã ngắt kết nối và xóa token mã hóa của tài khoản khỏi hệ thống.",
      });
      await loadAll();
    }
  }

  function copyWebhook(path: string) {
    const full = `${appUrl.replace(/\/$/, "")}${path}`;
    void navigator.clipboard.writeText(full);
    setCopiedPath(path);
    setTimeout(() => setCopiedPath(null), 1800);
  }

  const canManage = role === "SUPER_ADMIN" || role === "ADMIN";
  const formMeta = connectingChannel
    ? CHANNEL_FORM_META[connectingChannel]
    : null;

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Link2 className="h-4 w-4 text-teal-600" />
            Kết nối Mạng xã hội (Official APIs — Tư vấn CSKH &amp; Đăng bài Marketing)
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Kết nối trực tiếp <strong>Facebook Page / Messenger</strong>,{" "}
            <strong>Instagram Business</strong>,{" "}
            <strong>WhatsApp Business</strong> và <strong>Zalo OA</strong> ngay
            tại đây (mã hóa AES-256-GCM trên server) để nhận tin vào{" "}
            <strong>Tư vấn &amp; CSKH</strong> và đăng bài từ{" "}
            <strong>Phòng Marketing</strong>.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Kiểm tra trạng thái
        </button>
      </div>

      {notice && (
        <div
          className={`border-b px-5 py-2.5 text-xs font-medium ${
            notice.type === "ok"
              ? "border-emerald-100 bg-emerald-50 text-emerald-800"
              : "border-rose-100 bg-rose-50 text-rose-700"
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Quick Connect: only paste an Access Token, auto-detect accounts */}
      {canManage && (
        <div className="border-b border-teal-100 bg-teal-50/30 px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-bold text-teal-950">
                <Sparkles className="h-3.5 w-3.5 text-teal-600" />
                Kết nối nhanh 1 bước
              </p>
              <p className="mt-0.5 text-[11px] text-teal-800/80">
                Chỉ cần dán <strong>Access Token</strong> — hệ thống tự nhận diện
                Fanpage / Instagram / WhatsApp / Zalo OA, không phải nhập ID thủ
                công.
              </p>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[190px_1fr_auto]">
            <select
              value={quickProvider}
              onChange={(e) => {
                setQuickProvider(e.target.value as QuickProvider);
                resetQuickDiscovery();
              }}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900"
            >
              <option value="meta">Meta (FB + IG + WhatsApp)</option>
              <option value="zalo_oa">Zalo Official Account</option>
            </select>
            <input
              type="password"
              autoComplete="off"
              value={quickToken}
              onChange={(e) => setQuickToken(e.target.value)}
              placeholder={
                quickProvider === "meta"
                  ? "Dán Page / User / System User Access Token (EAA...)"
                  : "Dán Zalo OA Access Token..."
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900"
            />
            <button
              type="button"
              disabled={discovering || savingQuick}
              onClick={() => void handleQuickDiscover()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-600 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
            >
              {discovering ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {discovering ? "Đang nhận diện..." : "Tự động nhận diện"}
            </button>
          </div>

          {quickProvider === "meta" && (
            <div className="mt-2">
              <button
                type="button"
                onClick={() => setShowQuickAdvanced((v) => !v)}
                className="text-[11px] font-medium text-teal-700 hover:underline"
              >
                {showQuickAdvanced
                  ? "Ẩn tùy chọn xác thực Webhook"
                  : "Tùy chọn: App Secret & Verify Token cho Webhook (không bắt buộc)"}
              </button>
              {showQuickAdvanced && (
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">
                      Meta App Secret
                    </label>
                    <input
                      type="password"
                      autoComplete="off"
                      value={quickAppSecret}
                      onChange={(e) => setQuickAppSecret(e.target.value)}
                      placeholder="Dán App Secret để xác thực chữ ký webhook"
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">
                      Webhook Verify Token
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={quickVerifyToken}
                        onChange={(e) => setQuickVerifyToken(e.target.value)}
                        placeholder="VD: recos_verify_..."
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900"
                      />
                      <button
                        type="button"
                        onClick={generateVerifyToken}
                        className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Tạo mã
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {quickWarnings.length > 0 && (
            <div className="mt-2 space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
              {quickWarnings.map((warning, idx) => (
                <p key={idx}>{warning}</p>
              ))}
            </div>
          )}

          {discovered.length > 0 && (
            <div className="mt-3 space-y-2 rounded-xl border border-teal-200 bg-white p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold text-slate-700">
                  Tài khoản nhận diện được ({discovered.length}) — bỏ chọn tài
                  khoản không muốn kết nối
                </p>
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      const all: Record<string, boolean> = {};
                      for (const c of discovered) all[candidateKey(c)] = true;
                      setSelectedCandidates(all);
                    }}
                    className="text-teal-700 hover:underline"
                  >
                    Chọn tất cả
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedCandidates({})}
                    className="text-slate-500 hover:underline"
                  >
                    Bỏ chọn
                  </button>
                </div>
              </div>
              <div className="divide-y divide-slate-100">
                {discovered.map((candidate) => {
                  const key = candidateKey(candidate);
                  const alreadyConnected = accounts.some(
                    (a) =>
                      a.channelCode === candidate.channelCode &&
                      a.externalAccountId === candidate.externalAccountId
                  );
                  return (
                    <label
                      key={key}
                      className="flex cursor-pointer items-center gap-2.5 py-2 text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(selectedCandidates[key])}
                        onChange={(e) =>
                          setSelectedCandidates((prev) => ({
                            ...prev,
                            [key]: e.target.checked,
                          }))
                        }
                        className="h-3.5 w-3.5 accent-teal-600"
                      />
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                        {DISCOVERY_CHANNEL_LABEL[candidate.channelCode]}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-slate-900">
                          {candidate.accountName}
                        </span>
                        <span className="block truncate font-mono text-[11px] text-slate-500">
                          ID: {candidate.externalAccountId}
                          {candidate.detail ? ` · ${candidate.detail}` : ""}
                        </span>
                      </span>
                      {alreadyConnected && (
                        <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                          Đã kết nối · lưu để cập nhật token
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  disabled={savingQuick || discovering}
                  onClick={() => void handleQuickSave()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                >
                  {savingQuick ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  {savingQuick
                    ? "Đang mã hóa & lưu..."
                    : `Lưu & bật kênh (${discovered.filter((c) => selectedCandidates[candidateKey(c)]).length})`}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Connect New Social Account Form */}
      {connectingChannel && formMeta && (
        <form
          onSubmit={handleSaveAccount}
          className="border-b border-teal-200 bg-teal-50/40 px-5 py-4"
        >
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-teal-950">
                Kết nối thủ công {connectingChannel.toUpperCase()}
              </p>
              <a
                href={formMeta.docsUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:underline"
              >
                {formMeta.docsLabel}
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <button
              type="button"
              onClick={() => setConnectingChannel(null)}
              className="rounded-lg p-1 text-slate-500 hover:bg-white"
              aria-label="Đóng"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {formMeta.nameLabel} <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={accountName}
                onChange={(e) => setAccountName(e.target.value)}
                placeholder={formMeta.namePlaceholder}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {formMeta.idLabel} <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={externalAccountId}
                onChange={(e) => setExternalAccountId(e.target.value)}
                placeholder={formMeta.idPlaceholder}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">
                {formMeta.tokenLabel} <span className="text-rose-500">*</span>
              </label>
              <input
                type="password"
                required
                autoComplete="off"
                value={accessToken}
                onChange={(e) => setAccessToken(e.target.value)}
                placeholder={formMeta.tokenPlaceholder}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                App Secret (tùy chọn — xác thực chữ ký webhook)
              </label>
              <input
                type="password"
                autoComplete="off"
                value={appSecret}
                onChange={(e) => setAppSecret(e.target.value)}
                placeholder="Dán App Secret nếu cần xác thực webhook"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Webhook Verify Token (tùy chọn)
              </label>
              <input
                type="text"
                value={verifyToken}
                onChange={(e) => setVerifyToken(e.target.value)}
                placeholder="VD: recruitment_os_verify_2026"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900"
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={testingId === "draft"}
              onClick={() => void handleTestBeforeSave()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {testingId === "draft" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-teal-600" />
              )}
              Test kết nối trực tiếp
            </button>
            <button
              type="submit"
              disabled={savingAccount}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
            >
              {savingAccount ? "Đang mã hóa & lưu..." : "Lưu kết nối & Bật kênh"}
            </button>
          </div>
        </form>
      )}

      {/* Channels List */}
      <div className="divide-y divide-slate-100">
        {channels.map((ch) => {
          const fullWebhook = ch.webhookPath
            ? `${appUrl.replace(/\/$/, "")}${ch.webhookPath}`
            : null;
          const channelAccounts = accounts.filter(
            (a) => a.channelCode === ch.code
          );

          return (
            <div key={ch.code} className="space-y-3 px-5 py-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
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
                        {channelAccounts.length > 0
                          ? `Đã kết nối (${channelAccounts.length} tài khoản)`
                          : "Đã đủ Token"}
                      </span>
                    ) : ch.isImplemented ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                        <ShieldAlert className="h-3 w-3" />
                        Chưa kết nối tài khoản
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
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canManage && isConnectable(ch.code) && (
                    <button
                      type="button"
                      onClick={() => openConnectForm(ch.code as ConnectableChannelCode)}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Kết nối thủ công
                    </button>
                  )}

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

              {/* Connected Accounts under this channel */}
              {channelAccounts.length > 0 && (
                <div className="ml-5 space-y-2 border-l-2 border-teal-100 pl-3">
                  {channelAccounts.map((acc) => (
                    <div
                      key={acc.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-slate-900">
                          {acc.accountName}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          ID: {acc.externalAccountId} · Token: {acc.maskedToken}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={testingId === acc.id}
                          onClick={() => void handleTestSavedAccount(acc.id)}
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                        >
                          {testingId === acc.id ? "Đang test..." : "Test"}
                        </button>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => void handleDisconnectAccount(acc.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50"
                          >
                            <Unplug className="h-3 w-3" />
                            Ngắt kết nối
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
