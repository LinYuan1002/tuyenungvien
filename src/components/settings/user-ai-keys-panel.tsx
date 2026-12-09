"use client";

import { useCallback, useEffect, useState } from "react";
import {
  KeyRound,
  Plus,
  Trash2,
  CheckCircle2,
  Sparkles,
  Loader2,
  ExternalLink,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  AI_PROVIDERS_LIST,
  AI_PROVIDER_DEFINITIONS,
  type AiProviderCode,
} from "@/modules/ai-providers/registry";

interface UserAiKeyRow {
  id: string;
  provider: AiProviderCode;
  label: string;
  model_name: string;
  masked_key: string;
  is_default: boolean;
  is_active: boolean;
  created_at: string;
}

export function UserAiKeysPanel() {
  const [keys, setKeys] = useState<UserAiKeyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);

  // Add form state
  const [provider, setProvider] = useState<AiProviderCode>("openrouter");
  const [label, setLabel] = useState("");
  const [modelName, setModelName] = useState(
    AI_PROVIDER_DEFINITIONS.openrouter.defaultModel
  );
  const [customModel, setCustomModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [isDefault, setIsDefault] = useState(true);

  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const loadKeys = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/settings/ai-keys", { cache: "no-store" });
      const json = (await res.json()) as {
        ok: boolean;
        data?: { migrationRequired?: boolean; keys?: UserAiKeyRow[] };
      };
      if (res.ok && json.ok && json.data) {
        setMigrationRequired(Boolean(json.data.migrationRequired));
        setKeys(json.data.keys ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  function handleProviderChange(next: AiProviderCode) {
    setProvider(next);
    setModelName(AI_PROVIDER_DEFINITIONS[next].defaultModel);
    setCustomModel("");
  }

  async function handleTestBeforeSave() {
    const resolvedModel = customModel.trim() || modelName;
    if (!apiKey.trim()) {
      setBanner({ type: "err", text: "Vui lòng dán API Key trước khi test." });
      return;
    }
    setTestingId("draft");
    setBanner(null);
    try {
      const res = await fetch("/api/settings/ai-keys/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          apiKey: apiKey.trim(),
          modelName: resolvedModel,
        }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        data?: { latencyMs: number; model: string };
        error?: { message?: string };
      };
      if (!res.ok || !json.ok) {
        setBanner({
          type: "err",
          text: json.error?.message ?? "Test API key thất bại.",
        });
      } else {
        setBanner({
          type: "ok",
          text: `Kết nối thành công tới ${json.data?.model} (${json.data?.latencyMs}ms)! Bạn có thể bấm Lưu ngay.`,
        });
      }
    } catch {
      setBanner({ type: "err", text: "Lỗi mạng khi test API key." });
    } finally {
      setTestingId(null);
    }
  }

  async function handleSaveKey(e: React.FormEvent) {
    e.preventDefault();
    const resolvedModel = customModel.trim() || modelName;
    if (!label.trim() || !apiKey.trim() || !resolvedModel) return;

    setSaving(true);
    setBanner(null);
    try {
      const res = await fetch("/api/settings/ai-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          label: label.trim(),
          modelName: resolvedModel,
          apiKey: apiKey.trim(),
          isDefault,
        }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        data?: UserAiKeyRow;
        error?: { message?: string };
      };
      if (!res.ok || !json.ok) {
        setBanner({
          type: "err",
          text: json.error?.message ?? "Không thể lưu API key.",
        });
        return;
      }

      setLabel("");
      setApiKey("");
      setCustomModel("");
      setShowAddForm(false);
      setBanner({
        type: "ok",
        text: "Đã mã hóa (AES-256-GCM) và lưu API key riêng cho tài khoản của bạn.",
      });
      await loadKeys();
    } catch {
      setBanner({ type: "err", text: "Lỗi kết nối khi lưu API key." });
    } finally {
      setSaving(false);
    }
  }

  async function handleSetDefault(id: string, nextDefault: boolean) {
    setBanner(null);
    const res = await fetch(`/api/settings/ai-keys/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isDefault: nextDefault }),
    });
    if (res.ok) {
      setBanner({
        type: "ok",
        text: nextDefault
          ? "Đã chọn làm nhà cung cấp AI mặc định cho tài khoản của bạn."
          : "Đã chuyển tài khoản về dùng Gemini mặc định của hệ thống.",
      });
      await loadKeys();
    }
  }

  async function handleTestSaved(id: string) {
    setTestingId(id);
    setBanner(null);
    try {
      const res = await fetch("/api/settings/ai-keys/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connectionId: id }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        data?: { latencyMs: number; model: string };
        error?: { message?: string };
      };
      if (!res.ok || !json.ok) {
        setBanner({
          type: "err",
          text: json.error?.message ?? "Test kết nối thất bại.",
        });
      } else {
        setBanner({
          type: "ok",
          text: `API Key hoạt động tốt (${json.data?.model} · ${json.data?.latencyMs}ms).`,
        });
      }
    } finally {
      setTestingId(null);
    }
  }

  async function handleDelete(id: string) {
    setBanner(null);
    const res = await fetch(`/api/settings/ai-keys/${id}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setKeys((prev) => prev.filter((k) => k.id !== id));
      setBanner({ type: "ok", text: "Đã xóa API key khỏi tài khoản của bạn." });
    }
  }

  const activeCustomKey = keys.find((k) => k.is_default && k.is_active);
  const currentDef = AI_PROVIDER_DEFINITIONS[provider];

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-teal-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              API Key AI riêng theo tài khoản (Đa nhà cung cấp — BYOK)
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Mỗi tài khoản có thể tự thêm API Key của{" "}
            <strong>Google Gemini</strong> hoặc{" "}
            <strong>OpenRouter (Claude, DeepSeek, Llama, Qwen...)</strong> và
            chọn làm mặc định. Key được mã hóa AES-256-GCM trên server và cô lập
            riêng theo tài khoản.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAddForm((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-700"
        >
          {showAddForm ? (
            <>
              <X className="h-3.5 w-3.5" />
              Đóng form
            </>
          ) : (
            <>
              <Plus className="h-3.5 w-3.5" />
              Thêm API Key
            </>
          )}
        </button>
      </div>

      {/* Active Provider Summary */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-teal-600" />
          <span className="text-slate-600">AI đang dùng cho tài khoản của bạn:</span>
          {activeCustomKey ? (
            <span className="font-semibold text-teal-800">
              {activeCustomKey.label} ({activeCustomKey.provider.toUpperCase()} ·{" "}
              <code className="text-[11px]">{activeCustomKey.model_name}</code>)
            </span>
          ) : (
            <span className="font-semibold text-slate-800">
              Gemini mặc định của hệ thống
            </span>
          )}
        </div>
        {activeCustomKey && (
          <button
            type="button"
            onClick={() => void handleSetDefault(activeCustomKey.id, false)}
            className="text-[11px] font-medium text-slate-600 underline hover:text-slate-900"
          >
            Quay về dùng Gemini hệ thống
          </button>
        )}
      </div>

      {migrationRequired && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          Bảng <code>public.user_ai_connections</code> chưa được tạo trên
          Supabase. Hãy chạy file migration{" "}
          <code>supabase/migrations/202612090006_user_ai_connections.sql</code>{" "}
          trong Supabase SQL Editor để kích hoạt lưu API key riêng.
        </div>
      )}

      {banner && (
        <div
          className={`mt-3 rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
            banner.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-700"
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Add Key Form */}
      {showAddForm && (
        <form
          onSubmit={handleSaveKey}
          className="mt-4 space-y-3 rounded-xl border border-teal-200 bg-teal-50/40 p-4"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Nhà cung cấp AI
              </label>
              <select
                value={provider}
                onChange={(e) =>
                  handleProviderChange(e.target.value as AiProviderCode)
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                {AI_PROVIDERS_LIST.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name}
                  </option>
                ))}
              </select>
              <a
                href={currentDef.docsUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:underline"
              >
                Lấy API Key tại {currentDef.name}
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Tên gợi nhớ
              </label>
              <input
                type="text"
                required
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={
                  provider === "openrouter"
                    ? "VD: OpenRouter DeepSeek cá nhân"
                    : "VD: Gemini AI Studio cá nhân"
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Chọn Model gợi ý
              </label>
              <select
                value={modelName}
                onChange={(e) => setModelName(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
              >
                {currentDef.presetModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Hoặc nhập mã Model tùy chọn (tùy chọn)
              </label>
              <input
                type="text"
                value={customModel}
                onChange={(e) => setCustomModel(e.target.value)}
                placeholder="VD: anthropic/claude-3.5-sonnet"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">
                API Key ({currentDef.keyPrefixHint})
              </label>
              <input
                type="password"
                required
                autoComplete="off"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={`Dán API Key (${currentDef.keyPrefixHint}) — sẽ được mã hóa AES-256-GCM`}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-600"
              />
              Đặt làm AI mặc định cho tài khoản của tôi
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={testingId === "draft" || !apiKey.trim()}
                onClick={() => void handleTestBeforeSave()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {testingId === "draft" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-teal-600" />
                )}
                Test kết nối
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {saving ? "Đang mã hóa & lưu..." : "Lưu API Key"}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Saved Keys List */}
      <div className="mt-4">
        {loading ? (
          <p className="py-4 text-center text-xs text-slate-400">
            Đang tải danh sách API key...
          </p>
        ) : keys.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 py-5 text-center text-xs text-slate-500">
            Tài khoản của bạn chưa thêm API key riêng nào (đang dùng Gemini mặc
            định của hệ thống).
          </p>
        ) : (
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {keys.map((k) => (
              <div
                key={k.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900">
                      {k.label}
                    </span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 uppercase">
                      {k.provider}
                    </span>
                    {k.is_default && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-700">
                        <CheckCircle2 className="h-3 w-3" />
                        Đang dùng mặc định
                      </span>
                    )}
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-slate-500">
                    Model: {k.model_name} · Key: {k.masked_key}
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={testingId === k.id}
                    onClick={() => void handleTestSaved(k.id)}
                    className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {testingId === k.id ? "Đang test..." : "Test"}
                  </button>
                  {!k.is_default && (
                    <button
                      type="button"
                      onClick={() => void handleSetDefault(k.id, true)}
                      className="rounded-md border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-700 hover:bg-teal-100"
                    >
                      Chọn mặc định
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDelete(k.id)}
                    className="rounded-md border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50"
                    title="Xóa API key"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
