import Link from "next/link";
import { ArrowLeft, CheckCircle2, QrCode } from "lucide-react";
import { LoginForm } from "@/components/auth/login-form";
import { RecruitmentOrbitScene } from "@/components/visuals/recruitment-orbit-scene";

export const dynamic = "force-dynamic";

const HIGHLIGHTS = [
  "Phễu Tokutei 8 giai đoạn cho ứng viên Indonesia → COE/Visa Nhật Bản",
  "AI dịch Indonesia ↔ Việt & soạn nội dung đa kênh — con người phê duyệt trước khi gửi",
  "Phân quyền RBAC & Row Level Security cho từng vai trò",
];

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; reason?: string }>;
}) {
  const { next, reason } = await searchParams;

  // Built-in local WhatsApp Web pairing page is available in dev/local setups
  // (or when an explicit pairing token / loopback opt-in is configured).
  const showWaPairingLink =
    process.env.NODE_ENV !== "production" ||
    process.env.WA_WEB_PAIRING_ALLOW_LOOPBACK?.trim() === "1" ||
    Boolean(process.env.WA_WEB_PAIRING_TOKEN?.trim());

  return (
    <main className="grid min-h-screen bg-[#f5f1e8] lg:grid-cols-[1.05fr_0.95fr]">
      {/* Left editorial panel */}
      <aside className="noise-grain relative hidden overflow-hidden bg-[#0b1916] lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_25%_20%,rgba(31,129,114,0.42),transparent_55%),radial-gradient(circle_at_80%_85%,rgba(226,172,65,0.22),transparent_50%)]"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-70"
        >
          <RecruitmentOrbitScene
            variant="dark"
            className="h-full w-full"
            interactive={false}
          />
        </div>

        <div className="relative z-10">
          <Link
            href="/landing"
            className="inline-flex items-center gap-3 text-white transition-opacity hover:opacity-85"
          >
            <span className="relative flex h-10 w-10 items-center justify-center rounded-2xl border border-white/15 bg-white/10 text-xs font-bold backdrop-blur-md">
              RO
              <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-[#e2ac41]" />
            </span>
            <span className="font-heading text-base font-bold tracking-tight">
              Recruitment OS
            </span>
          </Link>
        </div>

        <div className="relative z-10 max-w-lg">
          <span className="eyebrow text-[#e2ac41]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#e2ac41]" />
            Tokutei AI Console
          </span>
          <h2 className="font-heading mt-5 text-[clamp(2rem,3.2vw,3rem)] leading-[1.06] font-extrabold tracking-tight text-[#f7f3ea]">
            Tuyển dụng Tokutei,
            <br />
            <span className="text-[#8fd1c0]">không còn thủ công.</span>
          </h2>
          <p className="mt-5 max-w-md text-sm leading-relaxed text-white/65">
            Một hệ điều hành tuyển dụng duy nhất cho đội ngũ vận hành — từ
            nguồn ứng viên Indonesia, hồ sơ, phỏng vấn đến CSKH đa kênh có
            kiểm soát.
          </p>

          <ul className="mt-8 space-y-3">
            {HIGHLIGHTS.map((item) => (
              <li
                key={item}
                className="flex items-start gap-2.5 text-[13px] leading-relaxed text-white/80"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#e2ac41]" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative z-10 text-[11px] text-white/45">
          © {new Date().getFullYear()} Recruitment OS · Approval-First AI
        </p>
      </aside>

      {/* Right form panel */}
      <section className="paper-grid relative flex items-center justify-center px-5 py-12 sm:px-10">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_85%_10%,rgba(226,172,65,0.14),transparent_45%),radial-gradient(circle_at_15%_90%,rgba(14,102,91,0.10),transparent_50%)]"
        />
        <div className="relative z-10 w-full max-w-md">
          <div className="mb-6 flex items-center justify-between gap-3 lg:hidden">
            <Link
              href="/landing"
              className="inline-flex items-center gap-2 text-sm font-semibold text-slate-800"
            >
              <span className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-[#12211e] text-[11px] font-bold text-[#fffdf8]">
                RO
                <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-[#e2ac41] ring-2 ring-[#f5f1e8]" />
              </span>
              Recruitment OS
            </Link>
          </div>

          <LoginForm
            nextPath={next}
            sessionExpired={reason === "session_expired"}
          />

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 px-1 text-xs text-slate-500">
            <div className="flex flex-wrap items-center gap-4">
              <Link
                href="/landing"
                className="inline-flex items-center gap-1.5 font-medium text-teal-700 transition-colors hover:text-teal-800"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Về trang giới thiệu
              </Link>
              {showWaPairingLink ? (
                <Link
                  href="/wa-web"
                  className="inline-flex items-center gap-1.5 font-medium text-teal-700 transition-colors hover:text-teal-800"
                >
                  <QrCode className="h-3.5 w-3.5" />
                  Kết nối WhatsApp Web
                </Link>
              ) : null}
            </div>
            <span className="text-[11px] text-slate-400">
              Cần tài khoản? Liên hệ quản trị viên.
            </span>
          </div>
        </div>
      </section>
    </main>
  );
}
