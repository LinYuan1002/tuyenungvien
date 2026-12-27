"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Check,
  ChevronDown,
  Globe2,
  LockKeyhole,
  Megaphone,
  MessagesSquare,
  ShieldCheck,
  Sparkles,
  Workflow,
} from "lucide-react";
import { RecruitmentOrbitScene } from "@/components/visuals/recruitment-orbit-scene";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

const NAV_LINKS = [
  { href: "#features", label: "Tính năng" },
  { href: "#philosophy", label: "Triết lý" },
  { href: "#security", label: "Bảo mật" },
];

const HERO_PROOF = [
  "6 vai trò RBAC",
  "Approval-First",
  "Official API Meta · Zalo",
];

const FEATURES = [
  {
    icon: Workflow,
    tag: "Pipeline",
    title: "Phễu Tokutei 8 giai đoạn",
    description:
      "Sourcing, sàng lọc, phỏng vấn, Naitei, COE đến Visa — một workspace hợp nhất cho hồ sơ ứng viên và tiến trình ứng tuyển theo từng đơn, kèm điểm phù hợp AI.",
    accent: "teal",
  },
  {
    icon: Megaphone,
    tag: "Marketing Studio",
    title: "Nội dung, ảnh & video đa ngôn ngữ",
    description:
      "Sinh caption Indonesia / Việt / Nhật, ảnh quảng cáo và video kịch bản theo đúng dữ liệu Job Order — không bịa mức lương hay cam kết visa.",
    accent: "amber",
  },
  {
    icon: MessagesSquare,
    tag: "CSKH đa kênh",
    title: "WhatsApp, Messenger, Instagram, Zalo OA",
    description:
      "Nhận tin qua Official API, tự dịch sang tiếng Việt cho tư vấn viên, AI soạn bản nháp trả lời đúng ngôn ngữ ứng viên và chờ người duyệt.",
    accent: "teal",
  },
  {
    icon: ShieldCheck,
    tag: "Approval-First",
    title: "Người duyệt trước, hệ thống gửi sau",
    description:
      "Mỗi tin nhắn và bài đăng đều khóa bằng SHA-256 sau khi duyệt. Sửa dù chỉ một dấu cách là phê duyệt mất hiệu lực ngay lập tức.",
    accent: "amber",
  },
  {
    icon: Globe2,
    tag: "Knowledge Base",
    title: "Chỉ trả lời từ tri thức đã duyệt",
    description:
      "AI truy vấn Knowledge Base trạng thái Approved, trích dẫn nguồn kiểm chứng được; Risk Guard chặn cam kết visa, lương hoặc phí trái phép.",
    accent: "teal",
  },
  {
    icon: LockKeyhole,
    tag: "Security",
    title: "Mã hóa, phân quyền & nhật ký kiểm toán",
    description:
      "RBAC 6 vai trò thực thi tại PostgreSQL RLS, API key và token kênh mã hóa AES-256-GCM, webhook xác thực HMAC-SHA256, thao tác lưu audit log.",
    accent: "amber",
  },
] as const;

const PHILOSOPHY_PILLARS = [
  {
    label: "Không gửi tự động",
    text: "AI chỉ soạn nháp. Mọi tin nhắn, bài đăng và quyết định tuyển dụng đều dừng lại chờ con người phê duyệt.",
    icon: ShieldCheck,
  },
  {
    label: "Không bịa cam kết",
    text: "Không hứa đậu visa, COE hay mức lương chưa xác minh. Câu trả lời chỉ bám sát Knowledge Base đã duyệt.",
    icon: Sparkles,
  },
  {
    label: "Không rò rỉ dữ liệu",
    text: "Token mã hóa khi lưu, không bao giờ hiển thị lại trên giao diện hay đưa vào URL, mọi kết nối dùng Official API.",
    icon: LockKeyhole,
  },
] as const;

const SECURITY_POINTS = [
  { title: "RBAC 6 vai trò", detail: "SUPER_ADMIN · ADMIN · RECRUITER · CONSULTANT · DOCUMENT_STAFF · VIEWER" },
  { title: "Row Level Security", detail: "Phân quyền thực thi ở tầng PostgreSQL, không tin vào metadata phía client." },
  { title: "Mã hóa AES-256-GCM", detail: "API key AI và access token mạng xã hội được mã hóa trước khi lưu." },
  { title: "Webhook HMAC-SHA256", detail: "Xác thực chữ ký cho Meta, Zalo OA, n8n và Delivery Gate chống gửi chưa duyệt." },
] as const;

export function LandingPageClient() {
  const rootRef = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useIsomorphicLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    let cancelled = false;
    let revertContext: (() => void) | null = null;

    const initAnimations = async () => {
      try {
        // GSAP + ScrollTrigger are loaded on demand (after first paint) so the
        // public landing page ships less critical JavaScript.
        const [gsapModule, scrollTriggerModule] = await Promise.all([
          import("gsap"),
          import("gsap/ScrollTrigger"),
        ]);
        const gsap = gsapModule.default;
        const ScrollTrigger = scrollTriggerModule.ScrollTrigger;
        if (cancelled || !root.isConnected) return;

        gsap.registerPlugin(ScrollTrigger);

        const ctx = gsap.context(() => {
          const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          if (reduceMotion) return;

          // 1. Hero copy is already visible from SSR — only bind pointer parallax
          //    so deferring GSAP never causes a hide-then-fade-in flicker.
          const hero = root.querySelector<HTMLElement>(".hero");
          const onPointerMove = (event: PointerEvent) => {
            if (!hero) return;
            const rect = hero.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return;
            const x = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
            const y = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
            gsap.to(".hero-shapes-back", { x: x * 45, y: y * 22, duration: 0.8, ease: "power2.out", overwrite: "auto" });
            gsap.to(".hero-shapes-mid", { x: x * 22, y: y * 11, duration: 0.8, ease: "power2.out", overwrite: "auto" });
            gsap.to(".hero-copy", { x: x * 8, y: y * 5, duration: 0.8, ease: "power2.out", overwrite: "auto" });
          };
          const onPointerLeave = () => {
            gsap.to([".hero-shapes-back", ".hero-shapes-mid", ".hero-copy"], {
              x: 0,
              y: 0,
              duration: 0.9,
              ease: "power2.out",
              overwrite: "auto",
            });
          };
          if (hero && window.matchMedia("(pointer: fine)").matches) {
            hero.addEventListener("pointermove", onPointerMove, { passive: true });
            hero.addEventListener("pointerleave", onPointerLeave);
          }

          // 2. Scroll-triggered feature cards (below the fold).
          gsap.set(".feature-card", { opacity: 0, y: 55, rotateX: 16, transformPerspective: 1000 });
          ScrollTrigger.batch(".feature-card", {
            start: "top 82%",
            once: true,
            onEnter: (batch) =>
              gsap.to(batch, {
                opacity: 1,
                y: 0,
                rotateX: 0,
                duration: 0.8,
                stagger: 0.1,
                ease: "power2.out",
                overwrite: true,
              }),
          });

          // 3. Generic reveal blocks (headings, pillars, security list, closing CTA).
          gsap.utils.toArray<HTMLElement>("[data-reveal]").forEach((el) => {
            gsap.fromTo(
              el,
              { opacity: 0, y: 42 },
              {
                opacity: 1,
                y: 0,
                duration: 0.85,
                ease: "power3.out",
                scrollTrigger: {
                  trigger: el,
                  start: "top 86%",
                  once: true,
                },
              }
            );
          });

          // Clean up hero pointer listeners when context reverts.
          return () => {
            if (hero) {
              hero.removeEventListener("pointermove", onPointerMove);
              hero.removeEventListener("pointerleave", onPointerLeave);
            }
          };
        }, root);

        revertContext = () => ctx.revert();
      } catch {
        // Animation chunk failed to load — page remains fully readable without motion.
      }
    };

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
      cancelIdleCallback?: (h: number) => void;
    };
    let idleHandle: number | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const start = () => {
      idleHandle = null;
      timer = null;
      void initAnimations();
    };

    if (typeof win.requestIdleCallback === "function") {
      idleHandle = win.requestIdleCallback(start, { timeout: 900 });
      timer = setTimeout(start, 1200);
    } else {
      timer = setTimeout(start, 250);
    }

    return () => {
      cancelled = true;
      if (idleHandle !== null) win.cancelIdleCallback?.(idleHandle);
      if (timer) clearTimeout(timer);
      revertContext?.();
    };
  }, []);

  return (
    <div ref={rootRef} className="landing-root relative min-h-screen bg-[#0b1916] text-[#f6f1e6]">
      {/* Floating navbar */}
      <header
        className={`fixed inset-x-0 top-0 z-50 transition-all duration-300 ${
          scrolled
            ? "border-b border-white/10 bg-[#0b1916]/85 backdrop-blur-xl"
            : "bg-transparent"
        }`}
      >
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between px-5 sm:px-6">
          <Link href="/landing" className="flex items-center gap-3">
            <span className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-[#f4efe3] text-[11px] font-extrabold tracking-tight text-[#12211e] shadow-sm">
              RO
              <span className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-[#e2ac41] ring-2 ring-[#0b1916]" />
            </span>
            <span className="flex flex-col leading-none">
              <span className="font-heading text-sm font-bold tracking-tight text-[#f6f1e6]">
                Recruitment OS
              </span>
              <span className="mt-1 text-[10px] font-semibold tracking-[0.16em] text-[#7fc7b8] uppercase">
                Tokutei AI
              </span>
            </span>
          </Link>

          <nav className="hidden items-center gap-7 text-sm font-medium text-[#cfd8d2] md:flex" aria-label="Landing navigation">
            {NAV_LINKS.map((link) => (
              <a key={link.href} href={link.href} className="transition-colors hover:text-white">
                {link.label}
              </a>
            ))}
          </nav>

          <Link
            href="/login"
            className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-semibold text-[#f6f1e6] backdrop-blur transition hover:border-white/30 hover:bg-white/10"
          >
            Đăng nhập
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </header>

      {/* ============================== HERO ============================== */}
      <section className="hero relative flex min-h-screen flex-col overflow-hidden">
        {/* Base ink gradient + paper grain */}
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(1200px_700px_at_78%_42%,rgba(31,129,114,0.34),transparent_62%),radial-gradient(900px_520px_at_10%_0%,rgba(226,172,65,0.14),transparent_58%),linear-gradient(180deg,#0b1916_0%,#0d201c_58%,#0b1916_100%)]" />
        <div className="noise-grain pointer-events-none absolute inset-0" />

        {/* Depth layer: back — large blurred orbs */}
        <div className="hero-shapes-back pointer-events-none absolute inset-0">
          <div className="absolute -top-24 right-[8%] h-[420px] w-[420px] rounded-full bg-[#1f8172]/20 blur-3xl" />
          <div className="absolute bottom-[-10%] left-[-6%] h-[380px] w-[380px] rounded-full bg-[#e2ac41]/12 blur-3xl" />
        </div>

        {/* Depth layer: mid — thin geometric outlines */}
        <div className="hero-shapes-mid pointer-events-none absolute inset-0">
          <div className="absolute top-[18%] right-[14%] hidden h-72 w-72 rounded-full border border-[#e9dfc7]/15 lg:block animate-float-slow" />
          <div className="absolute bottom-[12%] left-[42%] hidden h-40 w-40 rotate-12 rounded-3xl border border-[#53c7b6]/20 lg:block animate-float-slower" />
        </div>

        {/* Three.js orbit scene */}
        <div className="pointer-events-none absolute inset-y-0 right-0 w-full lg:w-[64%]">
          <RecruitmentOrbitScene variant="dark" />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0b1916] via-[#0b1916]/45 to-transparent lg:via-[#0b1916]/10" />
        </div>

        <div className="relative z-10 mx-auto flex w-full max-w-[1200px] flex-1 flex-col justify-center px-5 pt-28 pb-24 sm:px-6 lg:pt-28 lg:pb-20">
          <div className="grid items-center gap-12 lg:grid-cols-[1.08fr_0.92fr]">
            <div className="hero-copy">
              <div className="hero-eyebrow eyebrow text-[#7fc7b8]">
                <span className="h-px w-7 bg-[#e2ac41]" />
                Nền tảng vận hành tuyển dụng Tokutei Ginou
              </div>

              <h1 className="hero-title font-heading mt-6 text-[clamp(2.85rem,6vw,5.25rem)] leading-[0.98] font-extrabold tracking-[-0.035em] text-[#f8f3e8]">
                Tuyển dụng Tokutei
                <span className="mt-1 block text-[#e2ac41]">
                  không còn thủ công.
                </span>
              </h1>

              <p className="hero-subtitle mt-6 max-w-xl text-[17px] leading-relaxed text-[#cfd8d2] sm:text-[19px]">
                Một hệ điều hành duy nhất cho toàn bộ vòng đời tuyển dụng: hồ sơ ứng viên
                Indonesia, đơn tuyển, Marketing AI, CSKH đa kênh và phê duyệt con người — từ Indonesia đến COE/Visa Nhật Bản.
              </p>

              <div className="hero-actions mt-9 flex flex-wrap items-center gap-3">
                <Link
                  href="/login"
                  className="group inline-flex items-center gap-2.5 rounded-2xl bg-[#1f8172] px-6 py-3.5 text-[15px] font-semibold text-white shadow-[0_18px_40px_-16px_rgba(31,129,114,0.9)] transition-all hover:-translate-y-0.5 hover:bg-[#2a9786]"
                >
                  Vào không gian làm việc
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </Link>
                <a
                  href="#features"
                  className="inline-flex items-center gap-2 rounded-2xl border border-white/15 bg-white/5 px-5 py-3.5 text-[15px] font-semibold text-[#f2ede2] backdrop-blur transition hover:border-white/30 hover:bg-white/10"
                >
                  Khám phá tính năng
                </a>
              </div>

              <div className="hero-proof mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-[#a9cdc4]">
                {HERO_PROOF.map((item) => (
                  <span key={item} className="inline-flex items-center gap-1.5">
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#1f8172]/35 text-[#8fd8c9]">
                      <Check className="h-2.5 w-2.5" />
                    </span>
                    {item}
                  </span>
                ))}
              </div>
            </div>

            {/* Product preview composition — sits over the 3D scene */}
            <div className="relative hidden h-[480px] lg:block" aria-hidden="true">
              <div className="hero-card-one absolute top-2 right-2 w-[330px] rounded-3xl border border-white/12 bg-[#0f231f]/78 p-5 shadow-2xl backdrop-blur-xl">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[#9ec9be]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#53c7b6]" />
                    AI CSKH · WhatsApp
                  </span>
                  <span className="rounded-full border border-[#e2ac41]/35 bg-[#e2ac41]/12 px-2 py-0.5 text-[10px] font-semibold text-[#f0c97a]">
                    Chờ duyệt
                  </span>
                </div>
                <div className="mt-4 rounded-2xl rounded-tl-md border border-white/10 bg-white/[0.045] p-3 text-[12px] text-[#dbe6e1]">
                  <p className="font-medium">&ldquo;Halo Kak, saya mau tanya lowongan Kaigo.&rdquo;</p>
                  <p className="mt-2 border-t border-white/10 pt-2 text-[11px] text-[#93b6ad]">
                    Bản dịch: Xin chào, tôi muốn hỏi đơn Kaigo.
                  </p>
                </div>
                <div className="mt-3 rounded-2xl rounded-tr-md border border-[#53c7b6]/25 bg-[#1f8172]/18 p-3 text-[12px] text-[#dff4ef]">
                  &ldquo;Halo Kak! Lowongan Kaigo di Tokyo đang mở, syarat JLPT N4...&rdquo;
                </div>
                <div className="mt-4 flex items-center justify-between text-[11px] text-[#8fb3aa]">
                  <span>Dịch Indonesia ↔ Việt tự động</span>
                  <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-[10px] text-[#cfe0da]">
                    SHA-256
                  </span>
                </div>
              </div>

              <div className="hero-card-two absolute bottom-3 left-0 w-[285px] rounded-3xl border border-white/12 bg-[#0f231f]/82 p-4 shadow-2xl backdrop-blur-xl">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[#9ec9be]">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="h-3.5 w-3.5 text-[#53c7b6]" />
                    Approval-First Gate
                  </span>
                </div>
                <div className="mt-3 space-y-2.5 text-[12px]">
                  <div className="flex items-center justify-between rounded-xl bg-white/[0.05] px-3 py-2">
                    <span className="text-[#c9d9d3]">Bản nháp AI</span>
                    <span className="rounded-full bg-[#e2ac41]/15 px-2 py-0.5 text-[10px] font-semibold text-[#f0c97a]">
                      Pending
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-[#1f8172]/18 px-3 py-2 ring-1 ring-[#53c7b6]/25">
                    <span className="text-[#e2f4ef]">Nhân sự duyệt</span>
                    <span className="rounded-full bg-[#1f8172]/45 px-2 py-0.5 text-[10px] font-semibold text-[#c8f2e8]">
                      Approved ✓
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-white/[0.05] px-3 py-2">
                    <span className="text-[#c9d9d3]">Delivery Gate gửi đi</span>
                    <span className="font-mono text-[10px] text-[#8fd8c9]">hash khớp · OK</span>
                  </div>
                </div>
              </div>

              <div className="hero-card-three absolute top-[44%] left-[6%] w-[172px] rounded-2xl border border-white/12 bg-[#0f231f]/75 p-3.5 shadow-xl backdrop-blur-xl">
                <div className="flex items-center gap-2 text-[10px] font-semibold tracking-wide text-[#9ec9be] uppercase">
                  <BarChart3 className="h-3.5 w-3.5 text-[#e2ac41]" />
                  Phễu Tokutei
                </div>
                <div className="mt-3 flex items-end gap-1.5">
                  {[42, 68, 54, 88, 72, 96].map((h, idx) => (
                    <span
                      key={idx}
                      className="w-full rounded-t-md bg-gradient-to-t from-[#1f8172]/70 to-[#53c7b6]"
                      style={{ height: `${h * 0.48}px` }}
                    />
                  ))}
                </div>
                <p className="mt-2.5 text-[10px] text-[#93b6ad]">8 giai đoạn · 1 màn hình</p>
              </div>
            </div>
          </div>
        </div>

        <a
          href="#features"
          className="scroll-down relative z-10 mx-auto mb-8 inline-flex flex-col items-center gap-2 text-[11px] font-semibold tracking-[0.18em] text-[#9dc4ba] uppercase transition-colors hover:text-[#f6f1e6]"
        >
          Cuộn xuống
          <span className="scroll-chevron flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/5">
            <ChevronDown className="h-4 w-4" />
          </span>
        </a>
      </section>

      {/* ============================== FEATURES ============================== */}
      <section
        id="features"
        className="features relative bg-[#f5f1e8] text-[#17211e]"
      >
        <div className="mx-auto max-w-[1200px] px-5 py-[110px] sm:px-6 md:py-[120px]">
          <div className="max-w-2xl" data-reveal>
            <div className="eyebrow">
              <span className="h-px w-7 bg-[#c98d1f]" />
              Một hệ điều hành tuyển dụng
            </div>
            <h2 className="font-heading mt-4 text-[clamp(2.1rem,4.2vw,3.5rem)] leading-[1.05] font-extrabold tracking-[-0.03em] text-[#17211e]">
              Từ nguồn ứng viên đến COE/Visa,
              <span className="text-[#0b5048]"> không rời một màn hình.</span>
            </h2>
            <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-[#5f6762]">
              Sáu năng lực vận hành cốt lõi được thiết kế cho doanh nghiệp phái cử và tiếp nhận
              Tokutei Ginou — kết nối trực tiếp dữ liệu thật, không chạy trên dữ liệu mẫu.
            </p>
          </div>

          <div className="mt-14 grid grid-cols-1 gap-5 [perspective:1200px] md:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <article
                  key={feature.title}
                  className="feature-card group relative flex flex-col rounded-3xl border border-[#e3dcd0] bg-white p-7 shadow-xs transition-all duration-300 hover:-translate-y-1.5 hover:border-[#74bdaf] hover:shadow-lg"
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`flex h-11 w-11 items-center justify-center rounded-2xl ${
                        feature.accent === "amber"
                          ? "bg-[#fdf8ec] text-[#a66f12] ring-1 ring-[#f3dca6]"
                          : "bg-[#eaf5f2] text-[#0b5048] ring-1 ring-[#a8d7cd]"
                      }`}
                    >
                      <Icon className="h-5 w-5" strokeWidth={1.75} />
                    </span>
                    <span className="text-[11px] font-bold tracking-[0.14em] text-[#6e7269] uppercase">
                      {feature.tag}
                    </span>
                  </div>
                  <h3 className="font-heading mt-6 text-[22px] leading-snug font-bold tracking-tight text-[#17211e]">
                    {feature.title}
                  </h3>
                  <p className="mt-2.5 text-[15px] leading-relaxed text-[#5f6762]">
                    {feature.description}
                  </p>
                  <div className="mt-6 h-px w-full bg-gradient-to-r from-[#e3dcd0] to-transparent" />
                  <span className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#0b5048] opacity-0 transition-opacity duration-300 group-hover:opacity-100">
                    Sẵn sàng trong hệ thống
                    <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* ============================== PHILOSOPHY ============================== */}
      <section id="philosophy" className="relative overflow-hidden bg-[#ede7da] text-[#17211e]">
        <div className="paper-grid pointer-events-none absolute inset-0 opacity-60" />
        <div className="relative mx-auto max-w-[1200px] px-5 py-[100px] sm:px-6 md:py-[110px]">
          <div className="grid gap-12 lg:grid-cols-[0.95fr_1.05fr] lg:items-start">
            <div data-reveal>
              <div className="eyebrow">
                <span className="h-px w-7 bg-[#c98d1f]" />
                Triết lý vận hành
              </div>
              <h2 className="font-heading mt-4 text-[clamp(2rem,3.8vw,3.2rem)] leading-[1.06] font-extrabold tracking-[-0.03em]">
                AI làm việc nhàm chán.
                <br />
                <span className="text-[#0b5048]">Con người giữ quyền quyết định.</span>
              </h2>
              <p className="mt-5 max-w-lg text-[16px] leading-relaxed text-[#565d57]">
                Recruitment OS không cố thay thế tư vấn viên hay quản lý tuyển dụng.
                Hệ thống tăng tốc khâu sàng lọc, dịch thuật và soạn thảo — còn quyền quyết định
                luôn nằm trong tay con người, được bảo vệ bằng quy trình rõ ràng.
              </p>
            </div>

            <div className="space-y-4">
              {PHILOSOPHY_PILLARS.map((pillar) => {
                const Icon = pillar.icon;
                return (
                  <div
                    key={pillar.label}
                    data-reveal
                    className="flex items-start gap-4 rounded-2xl border border-[#ddd5c6] bg-white/85 p-5 shadow-xs backdrop-blur-sm transition-colors hover:border-[#74bdaf]"
                  >
                    <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#12211e] text-[#e2ac41]">
                      <Icon className="h-4.5 w-4.5" strokeWidth={1.8} />
                    </span>
                    <div>
                      <h3 className="font-heading text-lg font-bold text-[#17211e]">
                        {pillar.label}
                      </h3>
                      <p className="mt-1 text-[14.5px] leading-relaxed text-[#565d57]">
                        {pillar.text}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ============================== SECURITY ============================== */}
      <section id="security" className="relative overflow-hidden bg-[#0d1e1a] text-[#f6f1e6]">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(900px_420px_at_85%_10%,rgba(31,129,114,0.28),transparent_60%)]" />
        <div className="relative mx-auto max-w-[1200px] px-5 py-[100px] sm:px-6 md:py-[110px]">
          <div className="grid gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
            <div data-reveal>
              <div className="eyebrow text-[#7fc7b8]">
                <span className="h-px w-7 bg-[#e2ac41]" />
                Bảo mật từ kiến trúc
              </div>
              <h2 className="font-heading mt-4 text-[clamp(2rem,3.8vw,3.2rem)] leading-[1.06] font-extrabold tracking-[-0.03em] text-[#f8f3e8]">
                Dữ liệu ứng viên
                <span className="block text-[#e2ac41]">không phải để mạo hiểm.</span>
              </h2>
              <p className="mt-5 max-w-md text-[16px] leading-relaxed text-[#b9ccc5]">
                Thông tin hộ chiếu, visa, lương và tài khoản mạng xã hội được xử lý với
                các nguyên tắc tối thiểu quyền truy cập và mã hóa đầu cuối trên server.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {SECURITY_POINTS.map((point) => (
                <div
                  key={point.title}
                  data-reveal
                  className="rounded-2xl border border-white/10 bg-white/[0.045] p-5 backdrop-blur transition-colors hover:border-[#53c7b6]/35 hover:bg-white/[0.07]"
                >
                  <h3 className="font-heading text-base font-bold text-[#f4efe4]">
                    {point.title}
                  </h3>
                  <p className="mt-2 text-[13px] leading-relaxed text-[#a9c2ba]">
                    {point.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ============================== CLOSING CTA ============================== */}
      <section className="closing-cta relative overflow-hidden bg-[#0a1512] px-5 py-[120px] text-center text-[#f6f1e6] sm:px-6">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_55%,rgba(31,129,114,0.28)_0%,transparent_58%)]" />
        <div className="closing-glow pointer-events-none absolute top-1/2 left-1/2 h-[320px] w-[520px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(31,129,114,0.22)_0%,transparent_70%)] blur-2xl" />

        <div className="relative mx-auto max-w-3xl" data-reveal>
          <div className="eyebrow justify-center text-[#7fc7b8]">
            <span className="h-px w-7 bg-[#e2ac41]" />
            Recruitment OS · Tokutei Ginou
            <span className="h-px w-7 bg-[#e2ac41]" />
          </div>
          <h2 className="font-heading mt-5 text-[clamp(2.4rem,5.2vw,4.2rem)] leading-[1.02] font-extrabold tracking-[-0.035em] text-[#f8f3e8]">
            Sẵn sàng đưa tuyển dụng Tokutei
            <span className="block text-[#e2ac41]">lên một chuẩn mực mới?</span>
          </h2>
          <p className="mx-auto mt-5 max-w-xl text-[17px] leading-relaxed text-[#b9ccc5]">
            Đăng nhập bằng tài khoản nhân sự được cấp để bắt đầu quản lý ứng viên,
            phê duyệt nội dung và kết nối kênh chính thức.
          </p>
          <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/login"
              className="group inline-flex items-center gap-2.5 rounded-2xl bg-[#e2ac41] px-7 py-4 text-[16px] font-bold text-[#12211e] shadow-[0_20px_44px_-18px_rgba(226,172,65,0.85)] transition-all hover:-translate-y-0.5 hover:bg-[#ebc672]"
            >
              Đăng nhập hệ thống
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </Link>
            <a
              href="#features"
              className="inline-flex items-center gap-2 rounded-2xl border border-white/15 bg-white/5 px-6 py-4 text-[15px] font-semibold text-[#f2ede2] transition hover:border-white/30 hover:bg-white/10"
            >
              Xem lại tính năng
            </a>
          </div>
          <p className="mt-6 text-xs font-medium text-[#8aa39b]">
            Hệ thống nội bộ · Liên hệ quản trị viên để được cấp tài khoản nhân sự
          </p>
        </div>
      </section>

      <footer className="relative border-t border-white/10 bg-[#0a1512] px-5 py-8 text-xs text-[#8aa39b] sm:px-6">
        <div className="mx-auto flex max-w-[1200px] flex-col items-center justify-between gap-3 sm:flex-row">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#f4efe3] text-[9px] font-extrabold text-[#12211e]">
              RO
            </span>
            <span>Recruitment OS — Tokutei Ginou AI Operating System</span>
          </div>
          <div className="flex items-center gap-5">
            <a href="#features" className="transition-colors hover:text-[#f6f1e6]">
              Tính năng
            </a>
            <Link href="/login" className="transition-colors hover:text-[#f6f1e6]">
              Đăng nhập
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
