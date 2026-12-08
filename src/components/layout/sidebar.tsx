"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  Building2,
  Briefcase,
  Kanban,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";

const NAV_ITEMS = [
  { href: "/", label: "Tổng quan", sub: "Dashboard", icon: LayoutDashboard },
  { href: "/candidates", label: "Ứng viên", sub: "求職者", icon: Users },
  { href: "/companies", label: "Doanh nghiệp", sub: "受入企業", icon: Building2 },
  { href: "/jobs", label: "Đơn tuyển", sub: "求人票", icon: Briefcase },
  { href: "/pipeline", label: "Pipeline & Visa", sub: "選考・在留", icon: Kanban },
  { href: "/copilot", label: "AI Copilot & n8n", sub: "AI・自動化", icon: Sparkles },
] as const;

export function Sidebar() {
  const pathname = usePathname();

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-slate-200 bg-white">
      <div className="flex h-16 items-center gap-3 border-b border-slate-200 px-5">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-white">
          RO
        </div>
        <div>
          <p className="text-sm font-semibold tracking-tight text-slate-900">
            Recruitment OS
          </p>
          <p className="text-xs text-slate-500">Tokutei Ginou · 特定技能</p>
        </div>
      </div>

      <nav className="flex-1 space-y-1 p-3">
        {NAV_ITEMS.map((item) => {
          const isActive =
            item.href === "/"
              ? pathname === "/"
              : pathname.startsWith(item.href);
          const Icon = item.icon;

          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                isActive
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="flex-1 truncate">{item.label}</span>
              <span
                className={cn(
                  "text-[11px]",
                  isActive ? "text-slate-300" : "text-slate-400"
                )}
              >
                {item.sub}
              </span>
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-slate-200 p-4">
        <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
          <p className="font-medium text-slate-900">Phase 1 — Foundation</p>
          <p className="mt-0.5 text-slate-500">
            Next.js · Supabase · Gemini · n8n
          </p>
        </div>
      </div>
    </aside>
  );
}
