"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Loader2,
  QrCode,
  RefreshCw,
  Server,
  ShieldAlert,
  Smartphone,
  Timer,
  Unplug,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { WhatsAppWebBridgeStatus } from "@/modules/whatsapp-web/bridge-client";
import {
  connectBridgeAction,
  disconnectBridgeAction,
  fetchBridgeStatusAction,
} from "@/app/wa-web/actions";

type Notice = { type: "ok" | "err"; text: string } | null;

function formatTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatUptime(sec: number | null | undefined): string {
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec < 0) return "—";
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}g ${m}p`;
  if (m > 0) return `${m}p ${s}s`;
  return `${s}s`;
}

function statusLabel(status: string): string {
  switch (status) {
    case "connected":
      return "Đã kết nối";
    case "pairing":
      return "Đang chờ quét mã QR";
    case "connecting":
      return "Đang khởi tạo phiên";
    case "starting":
      return "Đang khởi động bridge";
    case "disconnected":
      return "Chưa kết nối";
    case "bridge_offline":
      return "Bridge chưa chạy";
    case "not_configured":
      return "Chưa cấu hình";
    default:
      return status || "Không rõ";
  }
}

export function WhatsAppWebConnectClient({
  initialStatus,
  accessToken,
}: {
  initialStatus: WhatsAppWebBridgeStatus;
  accessToken?: string;
}) {
  const [status, setStatus] = useState<WhatsAppWebBridgeStatus>(initialStatus);
  const [busy, setBusy] = useState<"connect" | "disconnect" | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const inflightRef = useRef(false);

  const refreshStatus = useCallback(
    async (silent = false) => {
      if (inflightRef.current) return;
      inflightRef.current = true;
      if (!silent) setRefreshing(true);
      try {
        const res = await fetchBridgeStatusAction(accessToken);
        if (res.ok) {
          setStatus(res.data);
        } else if (!silent) {
          setNotice({ type: "err", text: res.error.message });
        }
      } catch {
        // Keep last snapshot on transient poll failures.
      } finally {
        inflightRef.current = false;
        if (!silent) setRefreshing(false);
      }
    },
    [accessToken]
  );

  const pollMs = !status.configured
    ? 0
    : status.connected
      ? 7000
      : status.available
        ? 2500
        : 5000;

  useEffect(() => {
    if (!pollMs) return;
    const timer = setInterval(() => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        return;
      }
      void refreshStatus(true);
    }, pollMs);
    return () => clearInterval(timer);
  }, [pollMs, refreshStatus]);

  async function handleConnect(forceNew: boolean) {
    setBusy("connect");
    setNotice(null);
    try {
      const res = await connectBridgeAction(forceNew, accessToken);
      if (res.ok) {
        setStatus(res.data);
        setNotice({
          type: "ok",
          text: forceNew
            ? "Đã tạo phiên QR mới. Quét mã QR bằng WhatsApp trên điện thoại của bạn."
            : "Đã kết nối tới bridge. Mã QR (nếu cần) sẽ xuất hiện trong giây lát.",
        });
      } else {
        setNotice({ type: "err", text: res.error.message });
      }
    } catch {
      setNotice({ type: "err", text: "Lỗi kết nối tới server nội bộ." });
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
      const res = await disconnectBridgeAction(accessToken);
      if (res.ok) {
        setStatus(res.data);
        setNotice({
          type: "ok",
          text: "Đã ngắt kết nối và đăng xuất phiên WhatsApp Web trên bridge.",
        });
      } else {
        setNotice({ type: "err", text: res.error.message });
      }
    } catch {
      setNotice({ type: "err", text: "Lỗi kết nối tới server nội bộ." });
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

  const isConnected = status.connected;
  const isPairing = status.status === "pairing" || status.status === "connecting";
  const isOffline = status.configured && !status.available;
  const isNotConfigured = !status.configured || status.status === "not_configured";

  const badge = isConnected
    ? {
        cls: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200",
        dot: "bg-emerald-500",
        text: "Đã kết nối",
      }
    : isPairing
      ? {
          cls: "bg-amber-50 text-amber-800 ring-1 ring-amber-200",
          dot: "animate-pulse bg-amber-500",
          text: "Chờ quét mã QR",
        }
      : isOffline
        ? {
            cls: "bg-slate-100 text-slate-600 ring-1 ring-slate-200",
            dot: "bg-slate-400",
            text: "Bridge chưa chạy",
          }
        : isNotConfigured
          ? {
              cls: "bg-slate-100 text-slate-600 ring-1 ring-slate-200",
              dot: "bg-slate-400",
              text: "Chưa cấu hình",
            }
          : {
              cls: "bg-slate-100 text-slate-600 ring-1 ring-slate-200",
              dot: "bg-slate-400",
              text: "Chưa kết nối",
            };

  const callbackUrl = status.callbackUrl || "—";

  const steps = [
    {
      title: "Bridge chạy nền trên máy này",
      detail: `Chạy npm run wa:bridge (hiện ${
        status.available ? "đang trực tuyến" : "chưa chạy"
      }). Bridge giữ kết nối WebSocket thường trực nên không chạy trên Vercel serverless.`,
    },
    {
      title: "Mở WhatsApp trên điện thoại",
      detail:
        "Vào Cài đặt (hoặc menu 3 chấm) → Thiết bị đã liên kết → Liên kết thiết bị.",
    },
    {
      title: "Quét mã QR ở khung bên trái",
      detail:
        "Mã tự làm mới khoảng 20 giây/lần. Nếu mã hết hạn, bấm Tạo mã QR mới rồi quét lại.",
    },
    {
      title: "Tin nhắn tự về Inbox",
      detail:
        "Tin ứng viên gửi tới được đồng bộ vào Inbox, tự dịch Tiếng Việt bằng AI; câu trả lời vẫn phải được duyệt trước khi gửi.",
    },
  ];

  return (
    <div className="space-y-5">
      {notice && (
        <div
          role="status"
          aria-live="polite"
          className={`rounded-2xl border px-4 py-3 text-xs font-medium ${
            notice.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
        {/* QR / connection card */}
        <section className="surface-card relative overflow-hidden">
          <div
            aria-hidden
            className="absolute inset-x-0 top-0 h-1.5 bg-linear-to-r from-teal-700 via-teal-500 to-amber-400"
          />
          <div className="p-6 pt-7">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold tracking-[0.14em] text-slate-400 uppercase">
                  Thiết bị đã liên kết
                </p>
                <h2 className="font-heading mt-1 text-lg font-bold text-slate-900">
                  Mã QR WhatsApp Web
                </h2>
              </div>
              <span
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${badge.cls}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} />
                {badge.text}
              </span>
            </div>

            <div className="mt-5 flex flex-col items-center rounded-2xl border border-slate-200 bg-slate-50/80 p-5 text-center">
              {isConnected ? (
                <>
                  <div className="flex h-20 w-20 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 ring-8 ring-emerald-50">
                    <CheckCircle2 className="h-9 w-9" />
                  </div>
                  <p className="mt-4 text-base font-bold text-slate-900">
                    Đã kết nối WhatsApp Web
                  </p>
                  <p className="mt-1 text-sm font-semibold text-emerald-700">
                    {status.me?.number ||
                      status.me?.name ||
                      status.me?.id ||
                      "Thiết bị WhatsApp"}
                  </p>
                  {status.me?.name && status.me?.number && (
                    <p className="mt-0.5 text-xs text-slate-500">
                      {status.me.name}
                    </p>
                  )}
                  <p className="mt-3 max-w-xs text-xs leading-relaxed text-slate-500">
                    Kết nối lúc {formatTime(status.connectedAt) || "—"} · Tin
                    nhắn ứng viên gửi tới sẽ tự vào Inbox và dịch Tiếng Việt
                    bằng AI.
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleDisconnect()}
                    disabled={busy !== null}
                    className="mt-5 inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3.5 py-2 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50 disabled:opacity-50"
                  >
                    {busy === "disconnect" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Unplug className="h-3.5 w-3.5" />
                    )}
                    Ngắt kết nối &amp; đăng xuất
                  </button>
                </>
              ) : status.qrDataUrl ? (
                <>
                  <div className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-200">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={status.qrDataUrl}
                      alt="Mã QR liên kết thiết bị WhatsApp Web"
                      width={256}
                      height={256}
                      className="h-60 w-60 rounded-xl object-contain sm:h-64 sm:w-64"
                    />
                  </div>
                  <p className="mt-4 text-sm font-bold text-slate-900">
                    Quét mã QR bằng WhatsApp trên điện thoại
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Mã tự động làm mới sau ~20 giây
                    {status.qrUpdatedAt
                      ? ` · Cập nhật lúc ${formatTime(status.qrUpdatedAt)}`
                      : ""}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleConnect(true)}
                      disabled={busy !== null}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
                    >
                      {busy === "connect" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      Tạo mã QR mới
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex h-20 w-20 items-center justify-center rounded-full bg-white text-slate-500 ring-1 ring-slate-200">
                    {isOffline || isNotConfigured ? (
                      <WifiOff className="h-8 w-8" />
                    ) : (
                      <QrCode className="h-8 w-8" />
                    )}
                  </div>
                  <p className="mt-4 text-sm font-bold text-slate-900">
                    {isNotConfigured
                      ? "Bridge chưa được cấu hình"
                      : isOffline
                        ? "Bridge cục bộ chưa chạy"
                        : "Chưa có mã QR"}
                  </p>
                  <p className="mt-1 max-w-xs text-xs leading-relaxed text-slate-500">
                    {isNotConfigured
                      ? "Thêm WA_WEB_BRIDGE_SECRET (>= 16 ký tự) và WA_WEB_BRIDGE_URL vào .env.local, khởi động lại Next.js rồi tải lại trang."
                      : isOffline
                        ? "Chạy npm run wa:bridge trên máy này để bridge sẵn sàng tạo mã QR."
                        : "Bấm nút bên dưới để yêu cầu bridge tạo mã QR liên kết thiết bị."}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleConnect(false)}
                    disabled={busy !== null || isNotConfigured}
                    className="btn-primary mt-4"
                  >
                    {busy === "connect" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <QrCode className="h-4 w-4" />
                    )}
                    Kết nối / Tạo mã QR
                  </button>
                </>
              )}
            </div>

            <div className="mt-4 flex items-center justify-between gap-3 border-t border-slate-100 pt-4 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                {status.available ? (
                  <>
                    <Wifi className="h-3.5 w-3.5 text-emerald-600" />
                    Bridge trực tuyến
                    {status.bridgeVersion ? ` · v${status.bridgeVersion}` : ""}
                  </>
                ) : (
                  <>
                    <WifiOff className="h-3.5 w-3.5 text-slate-400" />
                    Bridge ngoại tuyến
                  </>
                )}
              </span>
              <button
                type="button"
                onClick={() => void refreshStatus(false)}
                disabled={refreshing}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                />
                Làm mới
              </button>
            </div>
          </div>
        </section>

        {/* Guidance + live details */}
        <div className="space-y-5">
          <div className="flex gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3.5 text-xs leading-relaxed text-amber-900">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <strong className="font-semibold">Lưu ý:</strong> Đây là cầu nối{" "}
              <strong>không chính thức</strong> dùng giao thức &ldquo;thiết bị
              liên kết&rdquo; của WhatsApp Web (thư viện Baileys), không phải
              WhatsApp Business Cloud API của Meta. Bridge phải chạy thường
              trực trên máy/VPS (
              <code className="rounded bg-amber-100/80 px-1 py-0.5">
                npm run wa:bridge
              </code>
              ), không chạy trên Vercel serverless. Không gửi tin hàng loạt và
              không dùng số cá nhân quan trọng để tránh bị hạn chế/khóa số.
            </div>
          </div>

          {status.lastError && !isConnected && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs leading-relaxed text-rose-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{status.lastError}</span>
            </div>
          )}

          {isOffline && status.error && !notice && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs leading-relaxed text-slate-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
              <span>{status.error}</span>
            </div>
          )}

          <section className="surface-card p-6">
            <div className="flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-teal-600" />
              <h3 className="font-heading text-sm font-bold text-slate-900">
                Cách liên kết giống WhatsApp Web
              </h3>
            </div>
            <ol className="mt-4 space-y-4">
              {steps.map((step, index) => (
                <li key={step.title} className="flex gap-3">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-50 text-[11px] font-bold text-teal-700 ring-1 ring-teal-100">
                    {index + 1}
                  </span>
                  <div>
                    <p className="text-xs font-semibold text-slate-800">
                      {step.title}
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
                      {step.detail}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          {isNotConfigured ? (
            <section className="surface-card p-6">
              <h3 className="font-heading text-sm font-bold text-slate-900">
                Cấu hình cần thiết
              </h3>
              <p className="mt-2 text-xs text-slate-500">
                Thêm vào{" "}
                <code className="rounded bg-slate-100 px-1.5 py-0.5">
                  .env.local
                </code>{" "}
                (dùng chung cho Next.js và bridge) rồi khởi động lại Next.js:
              </p>
              <pre className="mt-3 overflow-x-auto rounded-xl bg-slate-900 p-3.5 font-mono text-[11px] leading-relaxed text-slate-100">
                {`WA_WEB_BRIDGE_SECRET=<chuỗi bí mật >= 16 ký tự>
WA_WEB_BRIDGE_URL=http://127.0.0.1:4311
WA_BRIDGE_CALLBACK_URL=http://127.0.0.1:3000/api/whatsapp-web/inbound`}
              </pre>
              <p className="mt-3 text-xs text-slate-500">
                Sau đó chạy{" "}
                <code className="rounded bg-slate-100 px-1.5 py-0.5">
                  npm run wa:bridge
                </code>{" "}
                trên máy này.
              </p>
            </section>
          ) : (
            <section className="surface-card p-6">
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 text-teal-600" />
                <h3 className="font-heading text-sm font-bold text-slate-900">
                  Trạng thái bridge
                </h3>
              </div>
              <dl className="mt-4 grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-3">
                  <dt className="text-[11px] text-slate-500">Kết nối</dt>
                  <dd className="mt-1 text-xs font-semibold text-slate-800">
                    {statusLabel(status.status)}
                  </dd>
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-3">
                  <dt className="text-[11px] text-slate-500">
                    Tin chờ chuyển vào Inbox
                  </dt>
                  <dd className="mt-1 text-xs font-semibold text-slate-800">
                    {status.pendingInbound ?? 0}
                  </dd>
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-3">
                  <dt className="text-[11px] text-slate-500">
                    Bridge chạy liên tục
                  </dt>
                  <dd className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-slate-800">
                    <Timer className="h-3.5 w-3.5 text-slate-400" />
                    {formatUptime(status.uptimeSec)}
                  </dd>
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-3 sm:col-span-3">
                  <dt className="text-[11px] text-slate-500">
                    Callback nhận tin (HMAC-SHA256)
                  </dt>
                  <dd className="mt-1 flex items-center justify-between gap-2 font-mono text-[11px] break-all text-slate-700">
                    <span>{callbackUrl}</span>
                    <button
                      type="button"
                      onClick={() => void copyText(callbackUrl, "callback")}
                      className="shrink-0 rounded-lg p-1 text-slate-400 transition-colors hover:bg-white hover:text-slate-700"
                      title="Sao chép callback URL"
                      aria-label="Sao chép callback URL"
                    >
                      {copied === "callback" ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </dd>
                </div>
              </dl>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
