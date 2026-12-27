"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Loader2,
  Lock,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Unplug,
} from "lucide-react";

interface WhatsAppWebBridgeStatus {
  configured: boolean;
  available: boolean;
  status: string;
  connected: boolean;
  qrDataUrl: string | null;
  qrUpdatedAt: string | null;
  me: {
    id: string | null;
    name: string | null;
    number: string | null;
  } | null;
  hasAuth: boolean;
  lastError: string | null;
  lastDisconnectReason?: string | null;
  connectedAt?: string | null;
  startedAt?: string | null;
  pendingInbound?: number;
  callbackUrl?: string | null;
  uptimeSec?: number | null;
  bridgeVersion?: string | null;
  error?: string | null;
}

type Notice = { type: "ok" | "err"; text: string } | null;

function formatTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function WhatsAppWebPanel({ appUrl }: { appUrl?: string }) {
  const [status, setStatus] = useState<WhatsAppWebBridgeStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"connect" | "refresh" | "disconnect" | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [forbidden, setForbidden] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const inflightRef = useRef(false);

  const refreshStatus = useCallback(async (silent = false) => {
    if (inflightRef.current) return;
    inflightRef.current = true;
    if (!silent) setLoading(true);
    try {
      const res = await fetch("/api/whatsapp-web/status", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        setForbidden(true);
        return;
      }
      if (res.status === 429) return;
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        data?: WhatsAppWebBridgeStatus;
        error?: { message?: string };
      };
      if (res.ok && json.ok && json.data) {
        setStatus(json.data);
        setForbidden(false);
      } else if (!silent && json.error?.message) {
        setNotice({ type: "err", text: json.error.message });
      }
    } catch {
      // Keep previous snapshot on transient poll failures.
    } finally {
      inflightRef.current = false;
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshStatus(false);
  }, [refreshStatus]);

  const pollIntervalMs = forbidden ? 0 : status?.connected ? 7000 : status?.available ? 2500 : 6000;

  useEffect(() => {
    if (!pollIntervalMs) return;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void refreshStatus(true);
    }, pollIntervalMs);
    return () => clearInterval(timer);
  }, [pollIntervalMs, refreshStatus]);

  async function handleConnect(forceNew = false) {
    setBusy("connect");
    setNotice(null);
    try {
      const res = await fetch("/api/whatsapp-web/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forceNew }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        data?: WhatsAppWebBridgeStatus;
        error?: { message?: string };
      };
      if (json.data) setStatus(json.data);
      if (!res.ok || !json.ok) {
        setNotice({
          type: "err",
          text:
            json.error?.message ||
            "Không thể khởi tạo kết nối WhatsApp Web. Hãy kiểm tra bridge đang chạy.",
        });
      } else {
        setNotice({
          type: "ok",
          text: forceNew
            ? "Đã tạo phiên QR mới. Quét mã QR bằng WhatsApp trên điện thoại của bạn."
            : "Đã kết nối tới bridge. Mã QR (nếu cần) sẽ xuất hiện trong giây lát.",
        });
        await refreshStatus(true);
      }
    } catch {
      setNotice({ type: "err", text: "Lỗi kết nối tới API WhatsApp Web." });
    } finally {
      setBusy(null);
    }
  }

  async function handleDisconnect() {
    const confirmed = window.confirm(
      "Ngắt kết nối WhatsApp Web sẽ đăng xuất thiết bị liên kết và xóa phiên cục bộ trên bridge.\n\nBạn có chắc muốn tiếp tục?"
    );
    if (!confirmed) return;
    setBusy("disconnect");
    setNotice(null);
    try {
      const res = await fetch("/api/whatsapp-web/disconnect", { method: "POST" });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        data?: WhatsAppWebBridgeStatus;
        error?: { message?: string };
      };
      if (json.data) setStatus(json.data);
      if (!res.ok || !json.ok) {
        setNotice({
          type: "err",
          text: json.error?.message || "Không thể ngắt kết nối WhatsApp Web.",
        });
      } else {
        setNotice({
          type: "ok",
          text: "Đã ngắt kết nối và đăng xuất phiên WhatsApp Web trên bridge.",
        });
        await refreshStatus(true);
      }
    } catch {
      setNotice({ type: "err", text: "Lỗi kết nối tới API WhatsApp Web." });
    } finally {
      setBusy(null);
    }
  }

  async function copyText(value: string, key: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setTimeout(() => setCopied(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  if (forbidden) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Lock className="h-4 w-4 text-slate-500" />
          Kết nối WhatsApp Web (Quét mã QR)
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Chỉ <strong>SUPER_ADMIN</strong> / <strong>ADMIN</strong> mới có quyền xem mã QR và quản lý
          kết nối thiết bị WhatsApp Web. Nhân sự tư vấn vẫn đọc &amp; trả lời bình thường trong mục
          Inbox.
        </p>
      </section>
    );
  }

  const isConnected = status?.connected === true;
  const isPairing = status?.status === "pairing" || status?.status === "connecting";
  const isOffline = Boolean(status && !status.available);
  const isNotConfigured = status?.status === "not_configured" || status?.configured === false;

  const badge = isConnected
    ? { cls: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200", text: "Đã kết nối" }
    : isPairing
      ? { cls: "bg-amber-50 text-amber-800 ring-1 ring-amber-200", text: "Đang chờ quét mã QR" }
      : isOffline
        ? { cls: "bg-slate-100 text-slate-600", text: isNotConfigured ? "Chưa cấu hình" : "Bridge chưa chạy" }
        : { cls: "bg-slate-100 text-slate-600", text: "Chưa kết nối" };

  const callbackUrl = status?.callbackUrl || (appUrl ? `${appUrl.replace(/\/+$/, "")}/api/whatsapp-web/inbound` : "http://127.0.0.1:3000/api/whatsapp-web/inbound");

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
            <QrCode className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              WhatsApp Web — Quét mã QR (Thiết bị đã liên kết)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Kết nối số WhatsApp giống WhatsApp Web trên điện thoại. Tin nhắn mới tự vào{" "}
              <code className="rounded bg-slate-100 px-1 py-0.5 text-[10px]">/inbox</code>, tự dịch
              Tiếng Việt bằng AI, soạn nháp trả lời chờ duyệt trước khi gửi.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold ${badge.cls}`}>
            {badge.text}
          </span>
          <button
            type="button"
            onClick={() => void refreshStatus(false)}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            title="Làm mới trạng thái"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Làm mới
          </button>
        </div>
      </div>

      <div className="space-y-4 px-5 py-4">
        <div className="flex gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-[11px] leading-relaxed text-amber-900">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>
            <strong>Lưu ý quan trọng:</strong> Kết nối QR này dùng giao thức &ldquo;thiết bị liên
            kết&rdquo; <strong>không chính thức</strong> của WhatsApp Web (thư viện Baileys) — không
            phải WhatsApp Business Cloud API chính thức của Meta. Có rủi ro bị hạn chế/khóa số nếu
            gửi tin hàng loạt hoặc dùng số cá nhân quan trọng. Bridge phải chạy thường trực trên
            máy/VPS có Internet (<code className="rounded bg-amber-100/70 px-1">npm run wa:bridge</code>),
            không chạy được trên Vercel serverless. Với hotline doanh nghiệp, hãy ưu tiên{" "}
            <strong>WhatsApp Business Cloud API chính thức</strong> ở mục kết nối bên dưới.
          </div>
        </div>

        {notice && (
          <div
            className={`rounded-xl border px-4 py-2.5 text-xs font-medium ${
              notice.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-800"
            }`}
          >
            {notice.text}
          </div>
        )}

        {status?.lastError && !isConnected && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{status.lastError}</span>
          </div>
        )}

        {status?.error && isOffline && !notice && (
          <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
            <span>{status.error}</span>
          </div>
        )}

        <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
          {/* QR / Connection Card */}
          <div className="flex flex-col items-center rounded-2xl border border-slate-200 bg-slate-50/60 p-4 text-center">
            {isConnected ? (
              <>
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                  <CheckCircle2 className="h-8 w-8" />
                </div>
                <p className="mt-3 text-sm font-bold text-slate-900">Đã kết nối WhatsApp Web</p>
                <p className="mt-1 text-xs font-semibold text-emerald-700">
                  {status?.me?.number || status?.me?.name || status?.me?.id || "Thiết bị WhatsApp"}
                </p>
                {status?.me?.name && status?.me?.number && (
                  <p className="mt-0.5 text-[11px] text-slate-500">{status.me.name}</p>
                )}
                <p className="mt-2 text-[11px] text-slate-500">
                  Kể từ {formatTime(status?.connectedAt)} · Tin nhắn đến sẽ tự xuất hiện trong Inbox.
                </p>
                <button
                  type="button"
                  onClick={() => void handleDisconnect()}
                  disabled={busy !== null}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                >
                  {busy === "disconnect" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Unplug className="h-3.5 w-3.5" />
                  )}
                  Ngắt kết nối &amp; đăng xuất
                </button>
              </>
            ) : status?.qrDataUrl ? (
              <>
                <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-2xs">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={status.qrDataUrl}
                    alt="Mã QR liên kết thiết bị WhatsApp Web"
                    width={224}
                    height={224}
                    className="h-56 w-56 rounded-lg object-contain"
                  />
                </div>
                <p className="mt-3 text-xs font-semibold text-slate-800">
                  Quét mã QR bằng WhatsApp trên điện thoại
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Mã tự làm mới sau ~20 giây
                  {status.qrUpdatedAt ? ` · Cập nhật ${formatTime(status.qrUpdatedAt)}` : ""}
                </p>
                <button
                  type="button"
                  onClick={() => void handleConnect(true)}
                  disabled={busy !== null}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {busy === "connect" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  Tạo mã QR mới
                </button>
              </>
            ) : (
              <>
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-white text-slate-500 ring-1 ring-slate-200">
                  {loading ? (
                    <Loader2 className="h-7 w-7 animate-spin" />
                  ) : (
                    <QrCode className="h-7 w-7" />
                  )}
                </div>
                <p className="mt-3 text-xs font-semibold text-slate-800">
                  {isOffline ? "Bridge cục bộ chưa chạy" : "Chưa tạo mã QR"}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  {isOffline
                    ? "Chạy bridge trên máy/VPS rồi bấm Kết nối để nhận mã QR."
                    : "Bấm Kết nối để bridge tạo mã QR liên kết thiết bị."}
                </p>
                <button
                  type="button"
                  onClick={() => void handleConnect(false)}
                  disabled={busy !== null || loading}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-teal-700 disabled:opacity-50"
                >
                  {busy === "connect" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <QrCode className="h-3.5 w-3.5" />
                  )}
                  Kết nối / Tạo mã QR
                </button>
              </>
            )}
          </div>

          {/* Instructions & Details */}
          <div className="space-y-4">
            <div>
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Smartphone className="h-3.5 w-3.5 text-emerald-600" />
                Cách liên kết giống WhatsApp Web
              </h3>
              <ol className="mt-2 space-y-1.5 text-xs text-slate-600">
                <li>
                  <span className="mr-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-100 text-[10px] font-bold text-emerald-700">1</span>
                  Chạy bridge tại máy/VPS: <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-teal-700">npm run wa:bridge</code>
                </li>
                <li>
                  <span className="mr-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-100 text-[10px] font-bold text-emerald-700">2</span>
                  Mở <strong>WhatsApp trên điện thoại</strong> → Cài đặt / menu 3 chấm →{" "}
                  <strong>Thiết bị đã liên kết</strong> → <strong>Liên kết thiết bị</strong>.
                </li>
                <li>
                  <span className="mr-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-100 text-[10px] font-bold text-emerald-700">3</span>
                  Quét mã QR hiển thị ở khung bên trái (hoặc quét mã ASCII trong cửa sổ terminal của bridge).
                </li>
                <li>
                  <span className="mr-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-100 text-[10px] font-bold text-emerald-700">4</span>
                  Tin nhắn ứng viên gửi tới sẽ tự đồng bộ vào <strong>Inbox</strong>, dịch Tiếng Việt
                  bằng AI; câu trả lời vẫn tuân thủ <strong>Duyệt trước khi gửi</strong>.
                </li>
              </ol>
            </div>

            {isOffline && (
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-600">
                <p className="font-semibold text-slate-800">Cấu hình cần thiết (Next.js + Bridge dùng chung)</p>
                <p>
                  1. Thêm vào <code className="rounded bg-white px-1 ring-1 ring-slate-200">.env.local</code> (và Environment Variables nếu deploy):
                </p>
                <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-900 px-3 py-2 font-mono text-[10px] text-slate-100">
                  <span className="truncate">WA_WEB_BRIDGE_SECRET=&lt;chuỗi bí mật ≥ 16 ký tự&gt;</span>
                  <button
                    type="button"
                    onClick={() => void copyText("WA_WEB_BRIDGE_SECRET=", "secret-key")}
                    className="shrink-0 rounded p-1 text-slate-300 hover:bg-slate-700 hover:text-white"
                    title="Sao chép tên biến"
                  >
                    {copied === "secret-key" ? <CheckCircle2 className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-900 px-3 py-2 font-mono text-[10px] text-slate-100">
                  <span className="truncate">WA_BRIDGE_CALLBACK_URL={callbackUrl}</span>
                  <button
                    type="button"
                    onClick={() => void copyText(callbackUrl, "callback-url")}
                    className="shrink-0 rounded p-1 text-slate-300 hover:bg-slate-700 hover:text-white"
                    title="Sao chép callback URL"
                  >
                    {copied === "callback-url" ? <CheckCircle2 className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                  </button>
                </div>
                <p>
                  2. Chạy <code className="rounded bg-white px-1 ring-1 ring-slate-200">npm run wa:bridge</code>{" "}
                  trên máy/VPS (cần cài dependencies bằng <code className="rounded bg-white px-1 ring-1 ring-slate-200">npm install</code>).
                </p>
              </div>
            )}

            {status?.available && (
              <dl className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                  <dt className="text-slate-500">Bridge</dt>
                  <dd className="mt-0.5 font-semibold text-slate-800">
                    {status.available ? "Trực tuyến" : "Ngoại tuyến"}
                    {status.bridgeVersion ? ` · v${status.bridgeVersion}` : ""}
                  </dd>
                </div>
                <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                  <dt className="text-slate-500">Tin chờ chuyển vào Inbox</dt>
                  <dd className="mt-0.5 font-semibold text-slate-800">{status.pendingInbound ?? 0}</dd>
                </div>
                <div className="col-span-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                  <dt className="text-slate-500">Callback nhận tin (HMAC-SHA256)</dt>
                  <dd className="mt-1 flex items-center justify-between gap-2 font-mono text-[10px] break-all text-slate-700">
                    <span>{callbackUrl}</span>
                    <button
                      type="button"
                      onClick={() => void copyText(callbackUrl, "callback-live")}
                      className="shrink-0 rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700"
                      title="Sao chép callback URL"
                    >
                      {copied === "callback-live" ? <CheckCircle2 className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                    </button>
                  </dd>
                </div>
              </dl>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
