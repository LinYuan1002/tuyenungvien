"use client";

import { useState } from "react";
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
} from "lucide-react";
import { cn } from "@/lib/utils/cn";

export const NAV_ITEMS = [
  { href: "/", label: "Overview", badge: "Tổng quan", icon: LayoutDashboard },
  { href: "/candidates", label: "Candidates", badge: "Ứng viên", icon: Users },
  { href: "/job-orders", label: "Job Orders", badge: "Đơn tuyển", icon: Briefcase },
  { href: "/marketing", label: "Marketing", badge: "Content & MXH", icon: Megaphone },
  { href: "/applications", label: "Applications", badge: "Hồ sơ", icon: FileCheck2 },
  { href: "/inbox", label: "Tư vấn & CSKH", badge: "Messenger AI", icon: MessageSquare },
  { href: "/ai-agents", label: "AI Agents", badge: "Gemini AI", icon: Bot },
  { href: "/approvals", label: "Approval Center", badge: "Phê duyệt", icon: ShieldCheck },
  { href: "/analytics", label: "Analytics", badge: "Phân tích", icon: BarChart3 },
  { href: "/settings", label: "Settings", badge: "Cài đặt", icon: Settings },
] as const;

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
  }

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white">
      {/* Brand */}
      <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5">
        <Link href="/" className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-600 text-sm font-bold text-white shadow-xs">
            RO
          </div>
          <div>
            <p className="text-sm font-semibold tracking-tight text-slate-900">
              Recruitment OS
            </p>
            <p className="text-[11px] font-medium text-teal-700">
              Tokutei AI · v1.0
            </p>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden"
          aria-label="Đóng menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Điều hướng chính">
        <p className="px-3 pb-2 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
          Vận hành tuyển dụng
        </p>
        {NAV_ITEMS.map((item) => {
          const isActive =
            item.href === "/"
              ? pathname === "/"
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
          const Icon = item.icon;

          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={cn(
                "group flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition-all",
                isActive
                  ? "bg-teal-50 text-teal-800 ring-1 ring-teal-200/80"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              )}
            >
              <Icon
                className={cn(
                  "h-4 w-4 shrink-0 transition-colors",
                  isActive
                    ? "text-teal-600"
                    : "text-slate-400 group-hover:text-slate-600"
                )}
              />
              <span className="flex-1 truncate">{item.label}</span>
              <span
                className={cn(
                  "rounded-md px-1.5 py-0.5 text-[10px] font-medium",
                  isActive
                    ? "bg-teal-100 text-teal-800"
                    : "bg-slate-100 text-slate-500"
                )}
              >
                {item.badge}
              </span>
            </Link>
          );
        })}
      </nav>

      {/* Footer status */}
      <div className="border-t border-slate-200 p-4">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-800">
              Cấu hình dịch vụ
            </span>
            <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-700 uppercase">
              {environment}
            </span>
          </div>
          <div className="mt-2.5 flex items-center gap-3 text-[11px] text-slate-600">
            <span
              className="inline-flex items-center gap-1"
              title={integrations.supabase ? "Đã cấu hình" : "Chưa cấu hình"}
            >
              <span
                className={cn(
                  "h-2 w-2 rounded-full",
                  integrations.supabase ? "bg-teal-500" : "bg-amber-400"
                )}
                aria-hidden="true"
              />
              Supabase
              <span className="sr-only">
                {integrations.supabase ? "đã cấu hình" : "chưa cấu hình"}
              </span>
            </span>
            <span
              className="inline-flex items-center gap-1"
              title={integrations.gemini ? "Đã cấu hình" : "Chưa cấu hình"}
            >
              <span
                className={cn(
                  "h-2 w-2 rounded-full",
                  integrations.gemini ? "bg-teal-500" : "bg-amber-400"
                )}
                aria-hidden="true"
              />
              Gemini
              <span className="sr-only">
                {integrations.gemini ? "đã cấu hình" : "chưa cấu hình"}
              </span>
            </span>
            <span
              className="inline-flex items-center gap-1"
              title={integrations.n8n ? "Đã cấu hình" : "Chưa cấu hình"}
            >
              <span
                className={cn(
                  "h-2 w-2 rounded-full",
                  integrations.n8n ? "bg-teal-500" : "bg-slate-300"
                )}
                aria-hidden="true"
              />
              n8n
              <span className="sr-only">
                {integrations.n8n ? "đã cấu hình" : "chưa cấu hình"}
              </span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop fixed sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[272px] border-r border-slate-200 bg-white lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-[272px] max-w-[85vw] border-r border-slate-200 bg-white shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main wrapper offset by fixed sidebar on lg+ */}
      <div className="flex min-h-screen flex-col lg:pl-[272px]">
        {/* Sticky Top Header */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-xs sm:px-6">
          <div className="flex flex-1 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Mở menu điều hướng"
            >
              <Menu className="h-4 w-4" />
            </button>

            <form
              onSubmit={handleSearchSubmit}
              className="relative w-full max-w-md"
            >
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                aria-label="Tìm ứng viên"
                placeholder="Tìm ứng viên theo tên hoặc mã hồ sơ..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm text-slate-800 placeholder:text-slate-400 transition-colors focus:border-teal-500 focus:bg-white focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
              />
            </form>
          </div>

          {/* Right Account & Notifications */}
          <div className="flex items-center gap-3">
            <Link
              href="/approvals"
              className="relative rounded-lg border border-slate-200 bg-white p-2 text-slate-500 transition-colors hover:border-teal-300 hover:text-teal-700"
              title="Approval Center"
            >
              <Bell className="h-4 w-4" />
              <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-teal-500" />
            </Link>

            <div className="h-6 w-px bg-slate-200" />

            <Link
              href="/settings"
              className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-slate-100"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-teal-600 text-xs font-semibold text-white">
                {initials}
              </div>
              <div className="hidden text-left sm:block">
                <p className="text-xs font-semibold text-slate-900">
                  {user.fullName}
                </p>
                <p className="text-[11px] font-medium text-teal-700">
                  {user.role}
                </p>
              </div>
            </Link>

            <button
              type="button"
              onClick={() => void handleLogout()}
              disabled={loggingOut}
              title="Đăng xuất"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-60"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Đăng xuất</span>
            </button>
          </div>
        </header>

        {/* Page Body */}
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}
