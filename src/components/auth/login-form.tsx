"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
} from "lucide-react";
import { sanitizeNextPath } from "@/lib/auth/route-policy";

export function LoginForm({
  nextPath,
  sessionExpired,
}: {
  nextPath?: string;
  sessionExpired?: boolean;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);

    try {
      // Load the Supabase browser SDK on demand so the login page ships much
      // less JavaScript on first paint; the chunk is fetched when the user submits.
      const { createSupabaseBrowserClient } = await import(
        "@/lib/supabase/client"
      );
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        setErrorMsg(
          error.message.toLowerCase().includes("invalid login")
            ? "Email hoặc mật khẩu không chính xác."
            : error.message
        );
        return;
      }

      const target = sanitizeNextPath(nextPath);
      router.replace(target);
      router.refresh();
    } catch {
      setErrorMsg("Không thể kết nối tới Supabase Auth. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="surface-card w-full rounded-[28px] p-7 sm:p-9">
      <div className="flex items-center gap-3.5">
        <div className="relative flex h-11 w-11 items-center justify-center rounded-2xl bg-[#12211e] text-[13px] font-bold tracking-tight text-[#fffdf8] shadow-sm">
          RO
          <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-[#e2ac41] ring-2 ring-white" />
        </div>
        <div>
          <p className="eyebrow text-[10px]">Recruitment OS</p>
          <h1 className="font-heading text-xl font-bold tracking-tight text-slate-900">
            Đăng nhập nhân sự
          </h1>
        </div>
      </div>

      <p className="mt-4 text-sm leading-relaxed text-slate-600">
        Cổng vận hành Tokutei AI Console cho tuyển dụng ứng viên Indonesia — pipeline, Marketing Studio, CSKH đa kênh và hàng đợi phê duyệt trong một nơi.
      </p>

      {sessionExpired && (
        <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 text-xs text-amber-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>
            Phiên đăng nhập của bạn đã hết hạn. Vui lòng đăng nhập lại để tiếp
            tục.
          </span>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="mt-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50/80 p-3.5 text-xs text-rose-900"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-6 space-y-4">
        <div>
          <label
            htmlFor="login-email"
            className="mb-1.5 block text-xs font-semibold text-slate-700"
          >
            Email công việc
          </label>
          <div className="relative">
            <Mail className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="staff@company.com"
              className="input-field py-3 pr-3.5 pl-10 text-sm"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="login-password"
            className="mb-1.5 block text-xs font-semibold text-slate-700"
          >
            Mật khẩu
          </label>
          <div className="relative">
            <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="input-field py-3 pr-3.5 pl-10 text-sm"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={busy}
          className="btn-primary group mt-2 w-full py-3 text-sm"
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <ShieldCheck className="h-4 w-4" />
          )}
          {busy ? "Đang xác thực…" : "Đăng nhập an toàn"}
          {!busy && (
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          )}
        </button>
      </form>

      <p className="mt-6 border-t border-slate-200/70 pt-4 text-center text-[11px] leading-relaxed text-slate-500">
        Hệ thống bảo vệ bởi Supabase Auth &amp; PostgreSQL Row Level Security
        (RBAC). Liên hệ quản trị viên để cấp tài khoản.
      </p>
    </div>
  );
}
