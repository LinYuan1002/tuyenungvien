"use client";

import { useState } from "react";
import { CheckCircle2, Loader2, Play, XCircle } from "lucide-react";

type TestState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "success"; detail: string; latencyMs?: number }
  | { status: "error"; code: string; message: string; hint?: string };

export function ConnectionTester({
  endpoint,
  label,
}: {
  endpoint: "/api/ai/test" | "/api/supabase/test";
  label: string;
}) {
  const [state, setState] = useState<TestState>({ status: "idle" });

  async function runTest() {
    setState({ status: "loading" });
    try {
      const res = await fetch(endpoint, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setState({
          status: "error",
          code: json?.error?.code ?? `HTTP_${res.status}`,
          message: json?.error?.message ?? "Kiểm tra kết nối thất bại.",
          hint: json?.error?.hint,
        });
      } else {
        const detail =
          endpoint === "/api/ai/test"
            ? `Model ${json.model} phản hồi "${json.reply}"`
            : `Schema sẵn sàng · ${json.candidatesCount ?? 0} bản ghi candidates`;
        setState({
          status: "success",
          detail,
          latencyMs: json.latencyMs,
        });
      }
    } catch {
      setState({
        status: "error",
        code: "NETWORK_ERROR",
        message: `Không thể gọi endpoint ${endpoint}.`,
      });
    }
  }

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={() => void runTest()}
        disabled={state.status === "loading"}
        className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-teal-700 disabled:opacity-60"
      >
        {state.status === "loading" ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Play className="h-3.5 w-3.5" />
        )}
        {label}
      </button>

      {state.status === "success" && (
        <div className="flex items-start gap-2 rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs text-teal-900">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" />
          <div>
            <p className="font-semibold">Kết nối thành công</p>
            <p className="mt-0.5 text-teal-800">
              {state.detail}
              {typeof state.latencyMs === "number"
                ? ` (${state.latencyMs} ms)`
                : ""}
            </p>
          </div>
        </div>
      )}

      {state.status === "error" && (
        <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <div>
            <p className="font-semibold">
              Lỗi kết nối ({state.code})
            </p>
            <p className="mt-0.5 text-rose-800">{state.message}</p>
            {state.hint ? (
              <p className="mt-1 text-rose-700">Gợi ý: {state.hint}</p>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
