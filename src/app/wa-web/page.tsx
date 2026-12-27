import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { ArrowUpRight } from "lucide-react";
import { WhatsAppWebConnectClient } from "@/components/whatsapp-web/whatsapp-web-connect-client";
import { getWhatsAppWebBridgeStatus } from "@/modules/whatsapp-web/bridge-client";
import { canAccessLocalPairing } from "@/modules/whatsapp-web/local-pairing-access";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Kết nối WhatsApp Web — Recruitment OS",
  description: "Quét mã QR liên kết thiết bị WhatsApp Web ngay trên web (bridge nội bộ).",
  robots: { index: false, follow: false },
};

export default async function WhatsAppWebPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : undefined;
  const requestHeaders = await headers();

  // Fail closed: only loopback (dev / explicit opt-in) or a valid pairing token.
  if (!canAccessLocalPairing(requestHeaders, token)) {
    notFound();
  }

  const initialStatus = await getWhatsAppWebBridgeStatus();

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#f5f1e8]">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_12%_0%,rgba(31,129,114,0.16),transparent_42%),radial-gradient(circle_at_92%_18%,rgba(226,172,65,0.16),transparent_40%),radial-gradient(circle_at_50%_100%,rgba(14,102,91,0.1),transparent_55%)]"
      />
      <div
        aria-hidden
        className="paper-grid pointer-events-none absolute inset-0 opacity-60"
      />

      <div className="relative mx-auto flex min-h-screen w-full max-w-6xl flex-col px-5 py-6 sm:px-8">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/" className="inline-flex items-center gap-3">
            <span className="relative flex h-10 w-10 items-center justify-center rounded-2xl bg-[#12211e] text-[11px] font-bold text-[#fffdf8] shadow-sm">
              RO
              <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-[#e2ac41] ring-2 ring-[#f5f1e8]" />
            </span>
            <span className="leading-tight">
              <span className="font-heading block text-sm font-bold tracking-tight text-slate-900">
                Recruitment OS
              </span>
              <span className="block text-[11px] text-slate-500">
                WhatsApp Web Bridge
              </span>
            </span>
          </Link>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white/80 px-3.5 py-2 text-xs font-semibold text-slate-700 backdrop-blur transition-colors hover:border-teal-300 hover:bg-white hover:text-teal-800"
          >
            Vào bảng điều khiển
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </header>

        <section className="mt-8 mb-7 max-w-2xl">
          <span className="eyebrow">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            WhatsApp Web · Thiết bị liên kết
          </span>
          <h1 className="font-heading mt-3 text-[clamp(1.9rem,1.3rem+2.2vw,2.8rem)] leading-[1.08] font-extrabold tracking-tight text-slate-900">
            Kết nối WhatsApp ngay trên web
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-600">
            Quét mã QR giống WhatsApp Web để nhận tin nhắn ứng viên vào Inbox, tự
            dịch Tiếng Việt bằng AI và duyệt trả lời trước khi gửi. Trang này chỉ
            mở trên máy đang chạy bridge.
          </p>
        </section>

        <div className="flex-1">
          <WhatsAppWebConnectClient
            initialStatus={initialStatus}
            accessToken={token}
          />
        </div>

        <footer className="mt-10 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-5 text-[11px] text-slate-400">
          <span>
            Recruitment OS · WhatsApp Web Bridge v
            {initialStatus.bridgeVersion || "1.0.0"} · Chỉ truy cập nội bộ
            (localhost)
          </span>
          <span>
            Không chính thức · Ưu tiên WhatsApp Business Cloud API cho hotline
            doanh nghiệp
          </span>
        </footer>
      </div>
    </main>
  );
}
