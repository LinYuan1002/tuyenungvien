"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Globe,
  Languages,
  MessageSquarePlus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

interface ThreadSummary {
  id: string;
  candidate_id: string | null;
  channel_code: string;
  channel_display_name: string;
  thread_status: string;
  primary_language: string;
  last_message_at: string | null;
  candidate?: {
    id: string;
    full_name: string;
    candidate_code: string | null;
    nationality: string;
    tokutei_sector: string;
  } | null;
}

interface CandidateOption {
  id: string;
  full_name: string;
  candidate_code: string | null;
  nationality: string;
  tokutei_sector: string;
}

interface ThreadMessage {
  id: string;
  direction: "inbound" | "outbound" | "system";
  sender_type: string;
  sender_name: string | null;
  original_content: string;
  original_language: string;
  delivery_status: string;
  created_at: string;
  translation?: {
    target_language: string;
    translated_content: string;
  } | null;
}

interface ThreadDraft {
  id: string;
  draft_kind: string;
  version_number: number;
  target_language: string;
  draft_content: string;
  staff_translation_vi: string;
  content_sha256: string;
  risk_level: string;
  created_by_type: string;
  created_at: string;
  approval?: {
    id: string;
    status: string;
    content_sha256: string | null;
    invalidation_reason: string | null;
  } | null;
}

const TARGET_LANGUAGES = [
  { code: "id", label: "Bahasa Indonesia (ID)" },
  { code: "vi", label: "Tiếng Việt (VI)" },
  { code: "ja", label: "日本語 (JA)" },
  { code: "en", label: "English (EN)" },
];

export function ConsultantInboxClient() {
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [candidates, setCandidates] = useState<CandidateOption[]>([]);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [activeThread, setActiveThread] = useState<ThreadSummary | null>(null);
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [drafts, setDrafts] = useState<ThreadDraft[]>([]);

  const [loadingThreads, setLoadingThreads] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Staff 2-way composer state (Vietnamese -> Candidate Language)
  const [staffReplyVi, setStaffReplyVi] = useState("");
  const [targetLang, setTargetLang] = useState("id");

  // Website Chat inbound simulator (for testing Indonesian/Japanese candidate intake)
  const [showSimulator, setShowSimulator] = useState(false);
  const [simCandidateId, setSimCandidateId] = useState("");
  const [simMessage, setSimMessage] = useState(
    "Halo Kak, saya dari Indonesia, sudah lulus JLPT N4 dan ingin daftar Tokutei Ginou bidang Kaigo. Apa saja syarat dan langkah selanjutnya?"
  );

  const loadThreads = useCallback(async (selectId?: string) => {
    setLoadingThreads(true);
    try {
      const res = await fetch("/api/inbox/threads", { cache: "no-store" });
      const json = await res.json();
      if (res.ok && json.ok) {
        const list: ThreadSummary[] = json.data.threads ?? [];
        const cands: CandidateOption[] = json.data.candidates ?? [];
        setThreads(list);
        setCandidates(cands);
        if (!simCandidateId && cands[0]) {
          setSimCandidateId(cands[0].id);
        }
        if (selectId) {
          setSelectedThreadId(selectId);
        } else if (!selectedThreadId && list[0]) {
          setSelectedThreadId(list[0].id);
        }
      }
    } finally {
      setLoadingThreads(false);
    }
  }, [selectedThreadId, simCandidateId]);

  const loadThreadDetail = useCallback(async (threadId: string) => {
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/inbox/threads/${threadId}`, { cache: "no-store" });
      const json = await res.json();
      if (res.ok && json.ok) {
        setActiveThread(json.data.thread);
        setMessages(json.data.messages ?? []);
        setDrafts(json.data.drafts ?? []);
        if (json.data.thread?.primary_language) {
          setTargetLang(json.data.thread.primary_language);
        }
      }
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);

  useEffect(() => {
    if (selectedThreadId) {
      void loadThreadDetail(selectedThreadId);
    }
  }, [selectedThreadId, loadThreadDetail]);

  async function handleSimulateInbound(e: React.FormEvent) {
    e.preventDefault();
    if (!simCandidateId || !simMessage.trim()) return;
    setBusyAction(true);
    setBanner(null);
    try {
      const res = await fetch("/api/channels/website-chat/inbound", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidateId: simCandidateId,
          messageContent: simMessage,
          generateAiDraft: true,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ type: "err", text: json?.error?.message || "Không thể nhận tin nhắn Website Chat." });
      } else {
        setShowSimulator(false);
        setBanner({
          type: "ok",
          text: `Đã nhận tin (${String(json.data.detectedLanguage).toUpperCase()}), tự động dịch sang Tiếng Việt và tạo bản nháp AI chờ duyệt!`,
        });
        await loadThreads(json.data.conversationId);
        await loadThreadDetail(json.data.conversationId);
      }
    } catch {
      setBanner({ type: "err", text: "Lỗi kết nối tới API Website Chat." });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleComposeDraft(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedThreadId || !staffReplyVi.trim()) return;
    setBusyAction(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/inbox/threads/${selectedThreadId}/compose`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffReplyVi,
          targetLanguage: targetLang,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({ type: "err", text: json?.error?.message || "Không thể dịch và tạo bản nháp." });
      } else {
        setStaffReplyVi("");
        setBanner({
          type: "ok",
          text: `Đã dịch tiếng Việt → ${targetLang.toUpperCase()} (v${json.data.versionNumber} · SHA-256: ${String(json.data.contentSha256).slice(0, 12)}…). Hãy kiểm tra rồi bấm Duyệt & Gửi.`,
        });
        await loadThreadDetail(selectedThreadId);
      }
    } catch {
      setBanner({ type: "err", text: "Lỗi kết nối khi gọi API dịch 2 chiều." });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleApproveAndOptionallyDeliver(
    draft: ThreadDraft,
    deliverImmediately: boolean
  ) {
    if (!draft.approval) return;
    setBusyAction(true);
    setBanner(null);
    try {
      let approvalStatus = draft.approval.status;
      if (approvalStatus === "pending") {
        const decRes = await fetch(`/api/approvals/${draft.approval.id}/decide`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            decision: "approved",
            expectedContentSha256: draft.content_sha256,
          }),
        });
        const decJson = await decRes.json();
        if (!decRes.ok || !decJson.ok) {
          setBanner({ type: "err", text: decJson?.error?.message || "Phê duyệt thất bại." });
          return;
        }
        approvalStatus = "approved";
      }

      if (deliverImmediately && approvalStatus === "approved") {
        const delRes = await fetch("/api/messages/deliver", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ approvalId: draft.approval.id }),
        });
        const delJson = await delRes.json();
        if (!delRes.ok || !delJson.ok) {
          setBanner({ type: "err", text: delJson?.error?.message || "Đã duyệt nhưng gửi tin thất bại." });
        } else {
          setBanner({
            type: "ok",
            text: `Đã duyệt & gửi thành công qua kênh ${delJson.data.channelCode} (${delJson.data.deliveryStatus})!`,
          });
        }
      } else {
        setBanner({ type: "ok", text: "Đã phê duyệt phiên bản nháp (SHA-256 khớp)." });
      }

      if (selectedThreadId) {
        await loadThreadDetail(selectedThreadId);
      }
    } catch {
      setBanner({ type: "err", text: "Lỗi kết nối trong quá trình duyệt/gửi tin." });
    } finally {
      setBusyAction(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <Globe className="h-4 w-4 text-teal-600" />
          <span>
            Hộp thư tập trung 2 chiều: <strong>Ứng viên (ID / JA / EN)</strong> ⇄{" "}
            <strong>Nhân sự (Tiếng Việt)</strong> · Bắt buộc duyệt trước khi gửi
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSimulator((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            Nhận tin Website Chat (Test 2 chiều)
          </button>
          <button
            type="button"
            onClick={() => void loadThreads()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingThreads ? "animate-spin" : ""}`} />
            Tải lại
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium ${
            banner.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Website Chat Inbound Test Drawer */}
      {showSimulator && (
        <form
          onSubmit={handleSimulateInbound}
          className="rounded-xl border border-teal-200 bg-teal-50/40 p-4 shadow-2xs"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-teal-900">
            <Sparkles className="h-4 w-4 text-teal-600" />
            Mô phỏng ứng viên nhắn từ Website Chat (tự động nhận diện ngôn ngữ + dịch Tiếng Việt + tạo bản nháp AI)
          </div>
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600">Chọn ứng viên</label>
              <select
                value={simCandidateId}
                onChange={(e) => setSimCandidateId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800"
              >
                {candidates.length === 0 ? (
                  <option value="">Chưa có ứng viên nào trong DB</option>
                ) : (
                  candidates.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.full_name} ({c.nationality} · {c.tokutei_sector})
                    </option>
                  ))
                )}
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-600">
                Tin nhắn ứng viên (tiếng Indonesia / Nhật / Anh / Việt)
              </label>
              <div className="mt-1 flex gap-2">
                <input
                  type="text"
                  value={simMessage}
                  onChange={(e) => setSimMessage(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800"
                />
                <button
                  type="submit"
                  disabled={busyAction || !simCandidateId}
                  className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                >
                  {busyAction ? "Đang xử lý…" : "Gửi vào Inbox"}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* Main Split Inbox */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Left: Threads List */}
        <div className="rounded-xl border border-slate-200 bg-white lg:col-span-4">
          <div className="border-b border-slate-100 px-4 py-3 text-xs font-semibold text-slate-700">
            Hội thoại đang mở ({threads.length})
          </div>
          <div className="max-h-[600px] divide-y divide-slate-100 overflow-y-auto">
            {threads.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Chưa có hội thoại đa kênh nào. Bấm <strong>Nhận tin Website Chat</strong> ở trên để thử luồng dịch 2 chiều Indonesia ⇄ Việt!
              </div>
            ) : (
              threads.map((t) => {
                const active = t.id === selectedThreadId;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedThreadId(t.id)}
                    className={`w-full px-4 py-3 text-left transition ${
                      active ? "bg-teal-50/70" : "hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-slate-900">
                        {t.candidate?.full_name ?? "Ứng viên"}
                      </span>
                      <span className="rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[10px] font-bold text-teal-700 uppercase">
                        {t.primary_language}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                      <span>{t.channel_code}</span>
                      <span>
                        {t.last_message_at
                          ? new Date(t.last_message_at).toLocaleString("vi-VN")
                          : "Mới tạo"}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Active Conversation + 2-Way Composer + Inline Approval */}
        <div className="space-y-4 lg:col-span-8">
          {!selectedThreadId ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-xs text-slate-500">
              Chọn một hội thoại bên trái để xem tin nhắn song ngữ và soạn phản hồi.
            </div>
          ) : (
            <>
              {/* Messages Stream */}
              <div className="rounded-xl border border-slate-200 bg-white">
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {activeThread?.candidate?.full_name ?? "Hội thoại ứng viên"}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Kênh: {activeThread?.channel_display_name} · Ngôn ngữ ứng viên:{" "}
                      <strong className="uppercase">{activeThread?.primary_language}</strong>
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Approval-First ON
                  </span>
                </div>

                <div className="max-h-[340px] space-y-3 overflow-y-auto p-4">
                  {loadingDetail ? (
                    <p className="text-center text-xs text-slate-400">Đang tải tin nhắn…</p>
                  ) : messages.length === 0 ? (
                    <p className="text-center text-xs text-slate-400">Chưa có tin nhắn nào.</p>
                  ) : (
                    messages.map((m) => {
                      const isInbound = m.direction === "inbound";
                      return (
                        <div
                          key={m.id}
                          className={`flex flex-col ${isInbound ? "items-start" : "items-end"}`}
                        >
                          <div
                            className={`max-w-[85%] rounded-xl border px-3.5 py-2.5 text-xs ${
                              isInbound
                                ? "border-slate-200 bg-slate-50 text-slate-800"
                                : "border-teal-200 bg-teal-600 text-white"
                            }`}
                          >
                            <div className="mb-1 flex items-center gap-2 text-[10px] opacity-75">
                              <span className="font-semibold">
                                {m.sender_name ?? (isInbound ? "Ứng viên" : "Nhân sự")}
                              </span>
                              <span className="uppercase">[{m.original_language}]</span>
                              <span>· {m.delivery_status}</span>
                            </div>
                            <p className="whitespace-pre-wrap leading-relaxed">{m.original_content}</p>

                            {isInbound && m.translation && (
                              <div className="mt-2 rounded-lg border border-teal-200/80 bg-white px-2.5 py-1.5 text-[11px] text-teal-900">
                                <span className="font-semibold text-teal-700">
                                  Dịch Tiếng Việt:
                                </span>{" "}
                                {m.translation.translated_content}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Staff 2-Way Composer: Type Vietnamese -> Translate to Candidate Language */}
                <form
                  onSubmit={handleComposeDraft}
                  className="border-t border-slate-100 bg-slate-50/70 p-4"
                >
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                      <Languages className="h-3.5 w-3.5 text-teal-600" />
                      Soạn bằng Tiếng Việt (AI tự dịch sang ngôn ngữ ứng viên)
                    </label>
                    <select
                      value={targetLang}
                      onChange={(e) => setTargetLang(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700"
                    >
                      {TARGET_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          Dịch sang: {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex gap-2">
                    <textarea
                      rows={2}
                      value={staffReplyVi}
                      onChange={(e) => setStaffReplyVi(e.target.value)}
                      placeholder="Nhập câu trả lời bằng Tiếng Việt (ví dụ: Chào bạn, bạn đã có chứng chỉ kỹ năng Kaigo chưa? Mình sẽ hướng dẫn bạn chuẩn bị hồ sơ)…"
                      className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 focus:border-teal-500 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={busyAction || !staffReplyVi.trim()}
                      className="self-end rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                    >
                      {busyAction ? "Đang dịch…" : "Dịch & Tạo nháp"}
                    </button>
                  </div>
                </form>
              </div>

              {/* Active Drafts & Inline Approve/Deliver Panel */}
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <h3 className="text-xs font-semibold text-slate-800 uppercase">
                  Bản nháp chờ duyệt & gửi ({drafts.length})
                </h3>
                {drafts.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500">
                    Chưa có bản nháp nào cho hội thoại này.
                  </p>
                ) : (
                  <div className="mt-3 space-y-3">
                    {drafts.slice(0, 3).map((d) => (
                      <div
                        key={d.id}
                        className="rounded-lg border border-slate-200 bg-slate-50/60 p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="rounded-full bg-teal-50 px-2 py-0.5 font-semibold text-teal-700">
                              v{d.version_number} · {d.target_language.toUpperCase()}
                            </span>
                            <span className="rounded-full bg-slate-200 px-2 py-0.5 font-semibold text-slate-700">
                              Risk: {d.risk_level}
                            </span>
                            {d.approval && (
                              <span className="rounded-full bg-amber-50 px-2 py-0.5 font-semibold text-amber-700">
                                Approval: {d.approval.status}
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-[10px] text-slate-500">
                            SHA-256: {d.content_sha256.slice(0, 14)}…
                          </span>
                        </div>

                        <div className="mt-2.5 grid gap-3 md:grid-cols-2">
                          <div className="rounded-md border border-slate-200 bg-white p-2.5 text-xs text-slate-800">
                            <p className="mb-1 text-[10px] font-semibold text-slate-500 uppercase">
                              Bản gửi ứng viên ({d.target_language.toUpperCase()})
                            </p>
                            <p className="whitespace-pre-wrap">{d.draft_content}</p>
                          </div>
                          <div className="rounded-md border border-teal-100 bg-teal-50/40 p-2.5 text-xs text-slate-800">
                            <p className="mb-1 text-[10px] font-semibold text-teal-700 uppercase">
                              Bản đối chiếu Tiếng Việt
                            </p>
                            <p className="whitespace-pre-wrap">{d.staff_translation_vi}</p>
                          </div>
                        </div>

                        {d.approval &&
                          (d.approval.status === "pending" || d.approval.status === "approved") &&
                          d.risk_level !== "blocked" && (
                            <div className="mt-3 flex flex-wrap justify-end gap-2">
                              {d.approval.status === "pending" && (
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => void handleApproveAndOptionallyDeliver(d, false)}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-700 hover:bg-teal-100 disabled:opacity-50"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  Chỉ duyệt
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={busyAction}
                                onClick={() => void handleApproveAndOptionallyDeliver(d, true)}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                              >
                                <Send className="h-3.5 w-3.5" />
                                {d.approval.status === "pending"
                                  ? "Duyệt & Gửi ngay"
                                  : "Gửi tin đã duyệt"}
                              </button>
                            </div>
                          )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
