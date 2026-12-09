"use client";

import { useEffect, useState } from "react";
import { UserCog, Save, Loader2, Sparkles } from "lucide-react";

const PERSONA_OPTIONS = [
  {
    value: "friendly",
    label: "Thân thiện & Tin cậy",
    hint: "Gần gũi, tận tâm như anh/chị tư vấn đồng hành",
  },
  {
    value: "professional",
    label: "Chuyên nghiệp (Chuẩn Nhật)",
    hint: "Trang trọng, mạch lạc, chuẩn mực doanh nghiệp",
  },
  {
    value: "energetic",
    label: "Năng động & Thuyết phục",
    hint: "Nhiệt huyết, tạo động lực ứng tuyển nhanh",
  },
  {
    value: "concise",
    label: "Ngắn gọn & Trực diện",
    hint: "Gạch đầu dòng ngắn, dễ đọc trên điện thoại",
  },
] as const;

export function UserAiProfilePanel() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [migrationRequired, setMigrationRequired] = useState(false);

  const [assistantName, setAssistantName] = useState("Trợ lý Recruitment OS");
  const [personaStyle, setPersonaStyle] = useState<
    "friendly" | "professional" | "energetic" | "concise"
  >("friendly");
  const [defaultLanguage, setDefaultLanguage] = useState<
    "id" | "vi" | "ja" | "en"
  >("id");
  const [contactSignature, setContactSignature] = useState("");
  const [customInstructions, setCustomInstructions] = useState("");
  const [isEnabled, setIsEnabled] = useState(true);

  const [banner, setBanner] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  useEffect(() => {
    async function load() {
      setLoading(true);
      try {
        const res = await fetch("/api/settings/ai-profile", {
          cache: "no-store",
        });
        const json = (await res.json()) as {
          ok: boolean;
          data?: {
            migrationRequired?: boolean;
            profile?: {
              assistantName: string;
              personaStyle: "friendly" | "professional" | "energetic" | "concise";
              defaultLanguage: "id" | "vi" | "ja" | "en";
              contactSignature: string;
              customInstructions: string;
              isEnabled: boolean;
            };
          };
        };
        if (res.ok && json.ok && json.data) {
          setMigrationRequired(Boolean(json.data.migrationRequired));
          if (json.data.profile) {
            setAssistantName(json.data.profile.assistantName);
            setPersonaStyle(json.data.profile.personaStyle);
            setDefaultLanguage(json.data.profile.defaultLanguage);
            setContactSignature(json.data.profile.contactSignature ?? "");
            setCustomInstructions(json.data.profile.customInstructions ?? "");
            setIsEnabled(Boolean(json.data.profile.isEnabled));
          }
        }
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setBanner(null);

    try {
      const res = await fetch("/api/settings/ai-profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          assistantName,
          personaStyle,
          defaultLanguage,
          contactSignature,
          customInstructions,
          isEnabled,
        }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        error?: { message?: string };
      };
      if (!res.ok || !json.ok) {
        setBanner({
          type: "err",
          text: json.error?.message ?? "Không thể lưu cá nhân hóa AI.",
        });
      } else {
        setBanner({
          type: "ok",
          text: "Đã lưu cá nhân hóa AI cho tài khoản của bạn! Từ bây giờ Phòng Marketing và Ban CSKH AI sẽ phản hồi theo phong cách & chữ ký riêng của bạn.",
        });
      }
    } catch {
      setBanner({ type: "err", text: "Lỗi kết nối khi lưu cấu hình." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <UserCog className="h-4 w-4 text-teal-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              Cá nhân hóa AI theo tài khoản (Persona &amp; Kịch bản riêng)
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Mỗi tài khoản tự thiết lập tên trợ lý, phong cách xưng hô, chữ ký
            liên hệ (WhatsApp/Zalo) và kịch bản tư vấn riêng cho Phòng Marketing
            và Ban Tư vấn &amp; CSKH.
          </p>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700">
          <input
            type="checkbox"
            checked={isEnabled}
            onChange={(e) => setIsEnabled(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-teal-600"
          />
          Bật cá nhân hóa AI
        </label>
      </div>

      {migrationRequired && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          Bảng <code>public.user_ai_profiles</code> chưa được tạo trên Supabase.
          Hãy chạy file migration{" "}
          <code>supabase/migrations/202612090007_user_ai_profiles.sql</code>{" "}
          trong Supabase SQL Editor.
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

      {loading ? (
        <p className="py-6 text-center text-xs text-slate-400">
          Đang tải hồ sơ cá nhân hóa AI...
        </p>
      ) : (
        <form onSubmit={handleSave} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Tên trợ lý / Chuyên viên AI của bạn
              </label>
              <input
                type="text"
                required
                value={assistantName}
                onChange={(e) => setAssistantName(e.target.value)}
                placeholder="VD: Trợ lý Tuyển dụng Anh Quyết — Team Indo"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Ngôn ngữ ưu tiên mặc định
              </label>
              <select
                value={defaultLanguage}
                onChange={(e) =>
                  setDefaultLanguage(
                    e.target.value as "id" | "vi" | "ja" | "en"
                  )
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
              >
                <option value="id">Bahasa Indonesia (ID)</option>
                <option value="vi">Tiếng Việt (VI)</option>
                <option value="ja">日本語 (JA)</option>
                <option value="en">English (EN)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              Phong cách giao tiếp
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {PERSONA_OPTIONS.map((opt) => {
                const active = personaStyle === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setPersonaStyle(opt.value)}
                    className={`rounded-xl border p-3 text-left transition ${
                      active
                        ? "border-teal-600 bg-teal-50/70 ring-1 ring-teal-200"
                        : "border-slate-200 bg-white hover:bg-slate-50"
                    }`}
                  >
                    <p
                      className={`text-xs font-semibold ${
                        active ? "text-teal-900" : "text-slate-800"
                      }`}
                    >
                      {opt.label}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {opt.hint}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Chữ ký / Thông tin liên hệ riêng (WhatsApp, Zalo, Fanpage...)
            </label>
            <input
              type="text"
              value={contactSignature}
              onChange={(e) => setContactSignature(e.target.value)}
              placeholder="VD: WhatsApp: +81 90-xxxx-xxxx | Zalo: 09xx-xxx-xxx (Hỗ trợ miễn phí 24/7)"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Hướng dẫn &amp; Kịch bản tư vấn riêng của tài khoản này
            </label>
            <textarea
              rows={4}
              value={customInstructions}
              onChange={(e) => setCustomInstructions(e.target.value)}
              placeholder="VD: Luôn hỏi ứng viên đã có chứng chỉ JFT-Basic/N4 và chứng chỉ tay nghề chưa; ưu tiên giới thiệu các đơn hàng khu vực Tokyo, Osaka, Aichi; kết thúc bằng lời mời gửi CV qua WhatsApp..."
              className="w-full rounded-lg border border-slate-200 p-3 text-xs leading-relaxed text-slate-900 focus:border-teal-500 focus:outline-none"
            />
            <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-slate-500">
              <Sparkles className="h-3 w-3 text-teal-600" />
              Lưu ý: Quy tắc an toàn hệ thống (không cam kết đậu visa, không bịa
              mức lương) luôn được ưu tiên cao nhất.
            </p>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white shadow-2xs hover:bg-teal-700 disabled:opacity-50"
            >
              {saving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Đang lưu...
                </>
              ) : (
                <>
                  <Save className="h-3.5 w-3.5" />
                  Lưu cá nhân hóa AI
                </>
              )}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
