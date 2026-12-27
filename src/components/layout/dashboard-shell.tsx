"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  Briefcase,
  FileCheck2,
  MessageSquare,
  Bot,
  Megaphone,
  ShieldCheck,
  BarChart3,
  Settings,
  Search,
  Menu,
  X,
  Bell,
  LogOut,
  ArrowUpRight,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";

export const NAV_ITEMS = [
  { href: "/", label: "Overview", badge: "Tổng quan", icon: LayoutDashboard, section: "Vận hành" },
  { href: "/candidates", label: "Candidates", badge: "Ứng viên", icon: Users, section: "Vận hành" },
  { href: "/job-orders", label: "Job Orders", badge: "Đơn tuyển", icon: Briefcase, section: "Vận hành" },
  { href: "/marketing", label: "Marketing", badge: "Content & MXH", icon: Megaphone, section: "Tăng trưởng" },
  { href: "/applications", label: "Applications", badge: "Hồ sơ", icon: FileCheck2, section: "Vận hành" },
  { href: "/inbox", label: "Tư vấn & CSKH", badge: "Messenger AI", icon: MessageSquare, section: "Tăng trưởng" },
  { href: "/ai-agents", label: "AI Agents", badge: "Gemini AI", icon: Bot, section: "Tăng trưởng" },
  { href: "/approvals", label: "Approval Center", badge: "Phê duyệt", icon: ShieldCheck, section: "Kiểm soát" },
  { href: "/analytics", label: "Analytics", badge: "Phân tích", icon: BarChart3, section: "Kiểm soát" },
  { href: "/settings", label: "Settings", badge: "Cài đặt", icon: Settings, section: "Kiểm soát" },
] as const;

const NAV_SECTIONS = ["Vận hành", "Tăng trưởng", "Kiểm soát"] as const;

const PAGE_META: Record<string, { title: string; eyebrow: string }> = {
  "/": { title: "Tổng quan vận hành", eyebrow: "Overview" },
  "/candidates": { title: "Danh sách ứng viên", eyebrow: "Candidates" },
  "/job-orders": { title: "Đơn tuyển dụng", eyebrow: "Job Orders" },
  "/marketing": { title: "Phòng Marketing AI", eyebrow: "Marketing Studio" },
  "/applications": { title: "Hồ sơ ứng tuyển", eyebrow: "Applications" },
  "/inbox": { title: "Tư vấn & CSKH", eyebrow: "Omnichannel Inbox" },
  "/ai-agents": { title: "AI Agents", eyebrow: "Gemini AI" },
  "/approvals": { title: "Approval Center", eyebrow: "Human-in-the-Loop" },
  "/analytics": { title: "Analytics", eyebrow: "Phân tích" },
  "/settings": { title: "Cài đặt hệ thống", eyebrow: "Settings" },
};

function resolvePageMeta(pathname: string) {
  if (PAGE_META[pathname]) return PAGE_META[pathname];
  if (pathname.startsWith("/candidates/")) {
    return { title: "Hồ sơ ứng viên", eyebrow: "Candidates" };
  }
  const match = Object.entries(PAGE_META).find(
    ([key]) => key !== "/" && pathname.startsWith(`${key}/`)
  );
  return (
    match?.[1] ?? PAGE_META["/"] ?? { title: "Tổng quan vận hành", eyebrow: "Overview" }
  );
}

interface DashboardShellProps {
  children: React.ReactNode;
  integrations: {
    supabase: boolean;
    gemini: boolean;
    n8n: boolean;
  };
  environment: string;
  user: {
    fullName: string;
    email: string;
    role: string;
  };
}

export function DashboardShell({
  children,
  integrations,
  environment,
  user,
}: DashboardShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const pageMeta = resolvePageMeta(pathname);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        target?.isContentEditable
      ) {
        return;
      }
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const initials = user.fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("") || "RO";

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = searchTerm.trim();
    if (q) {
      router.push(`/candidates?q=${encodeURIComponent(q)}`);
    } else {
      router.push("/candidates");
    }
    setMobileOpen(false);
    searchInputRef.current?.blur();
  }

  const sidebarContent = (
    <div className="noise-grain relative flex h-full flex-col overflow-hidden bg-[#12211e] text-[#f4efe4]">
      {/* Brand */}
      <div className="relative z-10 flex h-[72px] items-center justify-between border-b border-white/8 px-5">
        <Link href="/" className="group flex items-center gap-3">
          <span className="relative flex h-10 w-10 items-center justify-center rounded-2xl border border-white/15 bg-[#f4efe3] text-[13px] font-extrabold tracking-tight text-[#12211e] shadow-sm transition-transform group-hover:-rotate-3">
            RO
            <span className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-[#e2ac41] ring-2 ring-[#12211e]" />
          </span>
          <span className="flex flex-col leading-none">
            <span className="font-heading text-[15px] font-bold tracking-tight text-[#f8f3e8]">
              Recruitment OS
            </span>
            <span className="mt-1.5 text-[10px] font-semibold tracking-[0.16em] text-[#74bdaf] uppercase">
              Tokutei AI Console
            </span>
          </span>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-lg p-1.5 text-[#a9c0b9] transition-colors hover:bg-white/10 hover:text-white lg:hidden"
          aria-label="Đóng menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Navigation */}
      <nav
        className="relative z-10 flex-1 space-y-1 overflow-y-auto px-3 py-4"
        aria-label="Điều hướng chính"
      >
        {NAV_SECTIONS.map((section, sectionIndex) => {
          const items = NAV_ITEMS.filter((item) => item.section === section);
          return (
            <div key={section} className={sectionIndex > 0 ? "pt-4" : ""}>
              <p className="px-3 pb-2 text-[10px] font-bold tracking-[0.18em] text-[#77948c] uppercase">
                {section}
              </p>
              <div className="space-y-1">
                {items.map((item) => {
                  const isActive =
                    item.href === "/"
                      ? pathname === "/"
                      : pathname === item.href ||
                        pathname.startsWith(`${item.href}/`);
                  const Icon = item.icon;

                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      className={cn(
                        "group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] font-medium transition-all duration-200",
                        isActive
                          ? "bg-[#1b3933] text-[#f8f3e8] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] ring-1 ring-[#53c7b6]/20"
                          : "text-[#a9c0b9] hover:bg-white/[0.055] hover:text-[#f4efe4]"
                      )}
                    >
                      {isActive && (
                        <span className="absolute top-1/2 left-0 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-[#e2ac41]" />
                      )}
                      <Icon
                        className={cn(
                          "h-4 w-4 shrink-0 transition-colors",
                          isActive
                            ? "text-[#8fd8c9]"
                            : "text-[#6f8f87] group-hover:text-[#a9c0b9]"
                        )}
                      />
                      <span className="flex-1 truncate">{item.label}</span>
                      <span
                        className={cn(
                          "rounded-md px-1.5 py-0.5 text-[10px] font-semibold transition-colors",
                          isActive
                            ? "bg-[#e2ac41]/14 text-[#f0c97a] ring-1 ring-[#e2ac41]/25"
                            : "bg-white/[0.05] text-[#8ea9a1]"
                        )}
                      >
                        {item.badge}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      {/* Footer status */}
      <div className="relative z-10 border-t border-white/8 p-4">
        <div className="rounded-2xl border border-white/10 bg-white/[0.045] p-3.5 backdrop-blur">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#e9e2d4]">
              Hệ thống kết nối
            </span>
            <span className="rounded-full border border-[#53c7b6]/25 bg-[#1f8172]/22 px-2 py-0.5 text-[9px] font-bold tracking-wider text-[#9edbd0] uppercase">
              {environment}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-1.5 text-[10px] font-medium text-[#a9c0b9]">
            {(
              [
                ["Supabase", integrations.supabase],
                ["Gemini", integrations.gemini],
                ["n8n", integrations.n8n],
              ] as const
            ).map(([label, ok]) => (
              <span
                key={label}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.04] px-2 py-1.5"
              >
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    ok
                      ? "bg-[#43a77d] shadow-[0_0_0_2px_rgba(67,167,125,0.22)]"
                      : "bg-[#e2ac41]"
                  )}
                />
                {label}
              </span>
            ))}
          </div>
        </div>
        <Link
          href="/landing"
          className="mt-3 flex items-center justify-between rounded-xl px-2.5 py-2 text-[11px] font-medium text-[#8ea9a1] transition-colors hover:bg-white/[0.05] hover:text-[#f4efe4]"
        >
          <span className="inline-flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 text-[#e2ac41]" />
            Trang giới thiệu sản phẩm
          </span>
          <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f5f1e8] text-slate-900">
      {/* Desktop fixed sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[280px] border-r border-[#e3dcd0] bg-[#12211e] lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <button
            type="button"
            aria-label="Đóng menu điều hướng"
            className="fixed inset-0 bg-[#0b1916]/60 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-[288px] max-w-[86vw] border-r border-white/10 shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main wrapper offset by fixed sidebar on lg+ */}
      <div className="flex min-h-screen flex-col lg:pl-[280px]">
        {/* Sticky Top Header */}
        <header className="sticky top-0 z-20 flex h-[72px] items-center justify-between gap-3 border-b border-[#e3dcd0]/80 bg-[#f7f3ea]/85 px-4 backdrop-blur-xl sm:px-6 lg:px-8">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-xl border border-[#ddd5c6] bg-white p-2 text-[#3d4641] transition-colors hover:bg-[#f0ece3] lg:hidden"
              aria-label="Mở menu điều hướng"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="hidden min-w-0 flex-col leading-none xl:flex">
              <span className="text-[10px] font-bold tracking-[0.18em] text-[#0b5048] uppercase">
                {pageMeta.eyebrow}
              </span>
              <span className="font-heading mt-1 truncate text-[15px] font-bold text-[#17211e]">
                {pageMeta.title}
              </span>
            </div>

            <span className="hidden h-7 w-px bg-[#ddd5c6] xl:block" />

            <form
              onSubmit={handleSearchSubmit}
              className="relative w-full max-w-md"
              role="search"
            >
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#8b9086]" />
              <input
                ref={searchInputRef}
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Tìm ứng viên, mã hồ sơ, đơn tuyển..."
                className="w-full rounded-xl border border-[#ddd5c6] bg-white/80 py-2.5 pr-10 pl-9 text-sm text-[#17211e] placeholder:text-[#989b90] transition-all focus:border-[#1f8172] focus:bg-white focus:ring-4 focus:ring-[#1f8172]/12 focus:outline-none"
              />
              <kbd className="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 rounded-md border border-[#ddd5c6] bg-[#f5f1e8] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#6e7269] sm:block">
                /
              </kbd>
            </form>
          </div>

          {/* Right Account & Notifications */}
          <div className="flex items-center gap-2 sm:gap-2.5">
            <Link
              href="/approvals"
              className="relative rounded-xl border border-[#ddd5c6] bg-white p-2 text-[#565d57] transition-colors hover:border-[#74bdaf] hover:text-[#0b5048]"
              title="Approval Center"
              aria-label="Approval Center"
            >
              <Bell className="h-4 w-4" />
              <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[#e2ac41] ring-2 ring-white" />
            </Link>

            <div className="hidden h-7 w-px bg-[#ddd5c6] sm:block" />

            <Link
              href="/settings"
              className="flex items-center gap-2.5 rounded-xl px-1.5 py-1.5 transition-colors hover:bg-white/70 sm:px-2"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#12211e] text-[11px] font-bold text-[#f4efe4] ring-2 ring-[#e2ac41]/70 ring-offset-2 ring-offset-[#f7f3ea]">
                {initials}
              </div>
              <div className="hidden text-left sm:block">
                <p className="text-xs font-semibold text-[#17211e]">
                  {user.fullName}
                </p>
                <p className="mt-0.5 text-[10px] font-bold tracking-wider text-[#0b5048] uppercase">
                  {user.role}
                </p>
              </div>
            </Link>

            <button
              type="button"
              onClick={() => void handleLogout()}
              disabled={loggingOut}
              title="Đăng xuất"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#ddd5c6] bg-white px-2.5 py-2 text-xs font-medium text-[#565d57] transition-colors hover:border-[#f4c8c0] hover:bg-[#fdf3f1] hover:text-[#842d22] disabled:opacity-60"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Đăng xuất</span>
            </button>
          </div>
        </header>

        {/* Page Body */}
        <main className="relative mx-auto w-full max-w-[1480px] flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
