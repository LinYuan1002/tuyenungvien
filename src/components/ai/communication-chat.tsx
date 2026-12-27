"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Loader2,
  Send,
  ThumbsDown,
  ThumbsUp,
  User,
  UserCheck,
  UserCog,
} from "lucide-react";
import type { CommunicationAiResult } from "@/lib/ai/communication-agent";
import type { CandidateRecord } from "@/modules/candidates/schema";

interface ChatMessage {
  id: string;
  role: "candidate" | "ai" | "staff" | "system";
  sender: string;
  content: string;
  timestamp: string;
  conversationId?: string | null;
  aiMeta?: {
    model: string;
    latencyMs: number;
    totalTokens: number | null;
    result: CommunicationAiResult;
    savedToDb: boolean;
  };
  rating?: "helpful" | "needs_improvement";
}

interface ActivityEntry {
  id: string;
  time: string;
  label: string;
  detail?: string;
}

const SAMPLE_PROMPTS = [
  {
    label: "ID · Syarat Tokutei",
    text: "Halo, saya Budi dari Indonesia, lulus N4 dan sertifikat Kaigo. Bagaimana proses rekrutmen Tokutei Ginou?",
  },
  {
    label: "ID · Biaya & Berkas",
    text: "Selamat pagi kak, saya Siti dari Surabaya. Apakah ada biaya pendaftaran Tokutei Ginou? Dokumen apa saja yang perlu disiapkan?",
  },
  {
    label: "JA · 必要書類",
    text: "こんにちは。今日本に留学中でN3を持っています。特定技能の面接から申請まで必要な書類を教えてください。",
  },
  {
    label: "VI · Điều kiện Tokutei",
    text: "Em tên Minh, có N4 rồi. Cho em hỏi điều kiện đi Tokutei ngành Nhà hàng cần gì ạ?",
  },
  {
    label: "Pháp lý · Overstay",
    text: "Trước đây tôi từng ở quá hạn visa 2 tháng ở Nhật và đã về nước, bây giờ có xin lại visa Tokutei được không?",
  },
  {
    label: "Thiếu dữ liệu · Đơn cụ thể",
    text: "Bên công ty hiện có đơn Chế biến thực phẩm nào ở Hokkaido lương trên 24 man/tháng không?",
  },
] as const;

export function CommunicationChat() {
  const [candidates, setCandidates] = useState<CandidateRecord[]>([]);
  const [selectedCandidateId, setSelectedCandidateId] =
    useState<string>("INTERNAL-SANDBOX-001");
  const activeCandidateRef = useRef(selectedCandidateId);
  const [staffName, setStaffName] = useState("Tư vấn viên Tokutei");

  const [humanTakeover, setHumanTakeover] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activities, setActivities] = useState<ActivityEntry[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/candidates?limit=30", { cache: "no-store" })
      .then((r) => r.json())
      .then((json) => {
        if (json?.ok && Array.isArray(json.data) && json.data.length > 0) {
          setCandidates(json.data as CandidateRecord[]);
        }
      })
      .catch(() => {
        // Keep sandbox candidate ID if Supabase schema isn't migrated yet
      });
  }, []);

  function appendActivity(label: string, detail?: string) {
    setActivities((prev) => [
      {
        id: crypto.randomUUID(),
        time: new Date().toLocaleTimeString("vi-VN"),
        label,
        detail,
      },
      ...prev,
    ]);
  }

  /**
   * Switching candidate MUST wipe all per-conversation state so one candidate's
   * PII/messages/takeover mode can never leak into another candidate's AI history.
   */
  function switchCandidate(nextCandidateId: string) {
    if (nextCandidateId === selectedCandidateId) return;
    activeCandidateRef.current = nextCandidateId;
    setSelectedCandidateId(nextCandidateId);
    setMessages([]);
    setActivities([]);
    setHumanTakeover(false);
    setInput("");
    setErrorBanner(null);
  }

  async function sendMessage(textToSend?: string) {
    const text = (textToSend ?? input).trim();
    if (!text || busy) return;
    const requestCandidateId = selectedCandidateId;

    setBusy(true);
    setErrorBanner(null);
    if (!textToSend) setInput("");

    const outgoingMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: humanTakeover ? "staff" : "candidate",
      sender: humanTakeover ? staffName : "Ứng viên",
      content: text,
      timestamp: new Date().toLocaleTimeString("vi-VN"),
    };

    const nextHistory = [...messages, outgoingMsg]
      .filter((m) => m.role !== "system")
      .slice(-8)
      .map((m) => ({
        role: m.role as "candidate" | "ai" | "staff",
        content: m.content,
      }));

    setMessages((prev) => [...prev, outgoingMsg]);

    try {
      const res = await fetch("/api/ai/communication/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidate_id: requestCandidateId,
          message: text,
          history: nextHistory.slice(0, -1),
          human_takeover_active: humanTakeover,
          staff_name: staffName,
        }),
      });
      const json = await res.json();

      // Ignore stale responses after the user switched to another candidate.
      if (activeCandidateRef.current !== requestCandidateId) return;

      if (!res.ok || !json.ok) {
        const errorCode = json?.error?.code ?? "ERROR";
        const errorMessage =
          json?.error?.message ?? "Không thể xử lý tin nhắn.";

        // Server-side takeover is authoritative: sync UI state to human_takeover
        // and do not call AI. The candidate message was logged as suppressed.
        if (
          res.status === 409 &&
          (json?.mode === "human_takeover" ||
            errorCode === "HUMAN_TAKEOVER_ACTIVE")
        ) {
          setHumanTakeover(true);
          setMessages((prev) => [
            ...prev,
            {
              id: crypto.randomUUID(),
              role: "system",
              sender: "Hệ thống",
              content:
                "Hội thoại đang do nhân viên phụ trách. AI tạm dừng trả lời; chuyển sang chế độ nháp nhân viên.",
              timestamp: new Date().toLocaleTimeString("vi-VN"),
            },
          ]);
          setErrorBanner(`${errorCode}: ${errorMessage}`);
          appendActivity("Phát hiện nhân viên đã tiếp quản", errorCode);
          return;
        }

        // Roll back optimistic message and restore input so the user can retry.
        setMessages((prev) => prev.filter((m) => m.id !== outgoingMsg.id));
        if (!textToSend) setInput(text);
        setErrorBanner(`${errorCode}: ${errorMessage}`);
        appendActivity("Lỗi Communication AI", errorCode);
        return;
      }

      if (json.mode === "human_takeover") {
        appendActivity(
          `${staffName} đã tạo nháp phản hồi`,
          json.persistence?.saved
            ? "Đã lưu trong messages với trạng thái nháp; chưa gửi ra kênh"
            : "Phiên thử nghiệm nội bộ"
        );
        return;
      }

      const aiResult = json.data as CommunicationAiResult;
      const aiMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: "ai",
        sender: "Communication AI",
        content: aiResult.reply,
        timestamp: new Date().toLocaleTimeString("vi-VN"),
        conversationId: json.conversationId ?? null,
        aiMeta: {
          model: json.model,
          latencyMs: json.latencyMs,
          totalTokens: json.totalTokens,
          result: aiResult,
          savedToDb: Boolean(json.persistence?.saved),
        },
      };

      setMessages((prev) => [...prev, aiMsg]);
      appendActivity(
        `AI phản hồi [${aiResult.detected_language.toUpperCase()} · ${aiResult.category}]`,
        aiResult.needs_human_handoff
          ? `Đề xuất chuyển nhân viên: ${aiResult.handoff_reason ?? "Cần xác minh"}`
          : `Tokens: ${json.totalTokens ?? "N/A"} · ${json.latencyMs}ms`
      );
    } catch {
      if (activeCandidateRef.current !== requestCandidateId) return;
      setMessages((prev) => prev.filter((m) => m.id !== outgoingMsg.id));
      if (!textToSend) setInput(text);
      setErrorBanner("Lỗi kết nối mạng tới /api/ai/communication/chat.");
    } finally {
      setBusy(false);
    }
  }

  async function handleHandoffAction(
    action: "handoff" | "takeover" | "resume_ai",
    reason?: string
  ) {
    setErrorBanner(null);
    const requestCandidateId = selectedCandidateId;
    try {
      const res = await fetch("/api/ai/communication/handoff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidate_id: requestCandidateId,
          action,
          staff_name: staffName,
          reason,
        }),
      });
      const json = await res.json().catch(() => null);
      if (activeCandidateRef.current !== requestCandidateId) return;
      if (!res.ok || !json?.ok) {
        setErrorBanner(
          `${json?.error?.code ?? "ERROR"}: ${json?.error?.message ?? "Không thể chuyển tiếp hội thoại."}`
        );
        appendActivity("Lỗi chuyển tiếp hội thoại", json?.error?.code);
        return;
      }
      if (action === "takeover") setHumanTakeover(true);
      if (action === "resume_ai") setHumanTakeover(false);
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "system",
          sender: "Hệ thống",
          content: json.systemMessage,
          timestamp: new Date().toLocaleTimeString("vi-VN"),
        },
      ]);
      appendActivity(json.systemMessage);
    } catch {
      if (activeCandidateRef.current !== requestCandidateId) return;
      setErrorBanner("Lỗi kết nối mạng tới /api/ai/communication/handoff.");
    }
  }

  async function handleRate(
    msgId: string,
    conversationId: string | null | undefined,
    rating: "helpful" | "needs_improvement"
  ) {
    const requestCandidateId = selectedCandidateId;
    setMessages((prev) =>
      prev.map((m) => (m.id === msgId ? { ...m, rating } : m))
    );
    try {
      const res = await fetch("/api/ai/communication/rate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidate_id: requestCandidateId,
          conversation_id: conversationId ?? null,
          rating,
        }),
      });
      const json = await res.json().catch(() => null);
      if (activeCandidateRef.current !== requestCandidateId) return;
      appendActivity(
        res.ok && json?.ok
          ? `Đánh giá AI: ${rating === "helpful" ? "Hữu ích (👍)" : "Cần cải thiện (👎)"}`
          : `Không thể lưu đánh giá AI${json?.error?.code ? ` (${json.error.code})` : ""}`
      );
    } catch {
      if (activeCandidateRef.current !== requestCandidateId) return;
      appendActivity("Lỗi kết nối khi lưu đánh giá AI");
    }
  }

  return (
    <section className="grid gap-6 lg:grid-cols-3">
      {/* Main Chat Panel */}
      <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs lg:col-span-2">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="font-medium text-slate-600">Ứng viên:</label>
            {candidates.length > 0 ? (
              <select
                value={selectedCandidateId}
                onChange={(e) => switchCandidate(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
              >
                <option value="INTERNAL-SANDBOX-001">
                  Sandbox nội bộ · không lưu hồ sơ thật
                </option>
                {candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.candidate_code ?? c.id.slice(0, 8)} — {c.full_name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={selectedCandidateId}
                onChange={(e) => switchCandidate(e.target.value)}
                className="w-44 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-700"
                title="Mã ứng viên liên kết hội thoại"
              />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!humanTakeover ? (
              <>
                <button
                  type="button"
                  onClick={() =>
                    void handleHandoffAction(
                      "handoff",
                      "Người dùng bấm nút chuyển cho nhân viên"
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                >
                  <UserCog className="h-3.5 w-3.5" />
                  Chuyển cho người thật
                </button>
                <button
                  type="button"
                  onClick={() => void handleHandoffAction("takeover")}
                  className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  Nhân viên tiếp quản
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => void handleHandoffAction("resume_ai")}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-900"
              >
                <Bot className="h-3.5 w-3.5" />
                Bàn giao lại cho AI
              </button>
            )}
          </div>
        </div>

        {/* Takeover Status Banner */}
        {humanTakeover && (
          <div className="flex items-center justify-between border-b border-teal-200 bg-teal-50 px-4 py-2 text-xs text-teal-900">
            <span className="font-medium">
              Chế độ nhân viên tiếp quản đang bật — nội dung bạn nhập được lưu
              dưới dạng nháp của <strong>{staffName}</strong>, chưa gửi ra kênh (AI tạm dừng).
            </span>
            <input
              type="text"
              value={staffName}
              onChange={(e) => setStaffName(e.target.value)}
              className="w-36 rounded border border-teal-200 bg-white px-2 py-0.5 text-[11px] text-slate-800"
            />
          </div>
        )}

        {/* Quick Sample Scenario Chips */}
        <div className="flex flex-wrap gap-1.5 border-b border-slate-100 px-4 py-2.5">
          {SAMPLE_PROMPTS.map((sample) => (
            <button
              key={sample.label}
              type="button"
              disabled={busy || humanTakeover}
              onClick={() => void sendMessage(sample.text)}
              className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-teal-300 hover:bg-teal-50 hover:text-teal-800 disabled:opacity-50"
            >
              {sample.label}
            </button>
          ))}
        </div>

        {/* Messages Stream */}
        <div className="min-h-[360px] max-h-[480px] flex-1 space-y-4 overflow-y-auto p-4">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center py-12 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-teal-50 text-teal-600">
                <Bot className="h-6 w-6" />
              </div>
              <p className="mt-3 text-sm font-semibold text-slate-900">
                Sandbox Chat Nội Bộ — Communication AI
              </p>
              <p className="mt-1 max-w-md text-xs text-slate-500">
                Thử nghiệm tư vấn Tokutei bằng Tiếng Việt, Tiếng Nhật hoặc Tiếng
                Indonesia. AI chỉ trả lời dựa trên Knowledge Base, không tự bịa
                đơn tuyển và tự động đề xuất chuyển nhân viên khi gặp tình huống
                pháp lý hoặc thiếu dữ liệu.
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              if (msg.role === "system") {
                return (
                  <div key={msg.id} className="text-center">
                    <span className="inline-block rounded-full bg-slate-100 px-3 py-1 text-[11px] font-medium text-slate-600">
                      {msg.content} · {msg.timestamp}
                    </span>
                  </div>
                );
              }

              const isCandidate = msg.role === "candidate";
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    isCandidate ? "items-end" : "items-start"
                  }`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 text-xs leading-relaxed ${
                      isCandidate
                        ? "bg-teal-600 text-white"
                        : msg.role === "staff"
                          ? "border border-teal-200 bg-teal-50 text-slate-900"
                          : "border border-slate-200 bg-slate-50 text-slate-900"
                    }`}
                  >
                    <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold opacity-75">
                      {isCandidate ? (
                        <User className="h-3 w-3" />
                      ) : (
                        <Bot className="h-3 w-3" />
                      )}
                      <span>{msg.sender}</span>
                      <span>· {msg.timestamp}</span>
                    </div>
                    <p className="whitespace-pre-line">{msg.content}</p>

                    {msg.aiMeta && (
                      <div className="mt-3 space-y-2 border-t border-slate-200/80 pt-2.5">
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span className="rounded bg-teal-100 px-1.5 py-0.5 font-semibold text-teal-800 uppercase">
                            {msg.aiMeta.result.detected_language}
                          </span>
                          <span className="rounded bg-slate-200 px-1.5 py-0.5 font-medium text-slate-700">
                            {msg.aiMeta.result.category}
                          </span>
                          {msg.aiMeta.result.kb_sources_used.map((kb) => (
                            <span
                              key={kb}
                              className="rounded bg-white px-1.5 py-0.5 font-mono text-slate-600 ring-1 ring-slate-200"
                            >
                              {kb}
                            </span>
                          ))}
                          <span className="ml-auto text-slate-400">
                            {msg.aiMeta.totalTokens
                              ? `${msg.aiMeta.totalTokens} tokens · `
                              : ""}
                            {msg.aiMeta.latencyMs}ms
                          </span>
                        </div>

                        {msg.aiMeta.result.needs_human_handoff && (
                          <div className="flex items-start justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">
                            <div className="flex items-start gap-1.5">
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                              <div>
                                <p className="font-semibold">
                                  Cần nhân viên xác minh / tiếp quản
                                </p>
                                <p className="text-amber-800">
                                  {msg.aiMeta.result.handoff_reason}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleHandoffAction("takeover")}
                              className="shrink-0 rounded bg-amber-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-amber-700"
                            >
                              Tiếp quản
                            </button>
                          </div>
                        )}

                        {/* Rating */}
                        <div className="flex items-center justify-between pt-1 text-[11px] text-slate-500">
                          <span className="inline-flex items-center gap-1">
                            <CheckCircle2 className="h-3 w-3 text-teal-600" />
                            {msg.aiMeta.savedToDb
                              ? "Đã lưu nháp trong messages · chưa gửi"
                              : "Chế độ sandbox"}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span>Đánh giá AI:</span>
                            <button
                              type="button"
                              onClick={() =>
                                void handleRate(
                                  msg.id,
                                  msg.conversationId,
                                  "helpful"
                                )
                              }
                              className={`rounded p-1 transition-colors ${
                                msg.rating === "helpful"
                                  ? "bg-teal-100 text-teal-700"
                                  : "hover:bg-slate-200"
                              }`}
                              title="Hữu ích"
                            >
                              <ThumbsUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleRate(
                                  msg.id,
                                  msg.conversationId,
                                  "needs_improvement"
                                )
                              }
                              className={`rounded p-1 transition-colors ${
                                msg.rating === "needs_improvement"
                                  ? "bg-rose-100 text-rose-700"
                                  : "hover:bg-slate-200"
                              }`}
                              title="Cần cải thiện"
                            >
                              <ThumbsDown className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {errorBanner && (
          <div className="border-t border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-800">
            {errorBanner}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage();
          }}
          className="flex items-center gap-2 border-t border-slate-200 bg-white p-3"
        >
          <input
            type="text"
            value={input}
            maxLength={2000}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              humanTakeover
                ? `Nhập phản hồi trực tiếp với tư cách ${staffName}...`
                : "Nhập câu hỏi ứng viên Indonesia (Bahasa Indonesia / English / 日本語 / Tiếng Việt)..."
            }
            className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-900 focus:border-teal-500 focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            Gửi
          </button>
        </form>
      </div>

      {/* Right Sidebar: Live Activity Log */}
      <div className="flex flex-col rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
        <h2 className="text-sm font-semibold text-slate-900">
          Nhật ký hoạt động Communication AI
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Ghi nhận nhận diện ngôn ngữ, phân loại, chuyển người thật &amp; đánh giá
          AI.
        </p>

        <div className="mt-4 flex-1 space-y-2.5 overflow-y-auto text-xs">
          {activities.length === 0 ? (
            <p className="py-8 text-center text-slate-400">
              Chưa có sự kiện nào trong phiên này.
            </p>
          ) : (
            activities.map((a) => (
              <div
                key={a.id}
                className="rounded-lg border border-slate-100 bg-slate-50 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">{a.label}</span>
                  <span className="text-[10px] text-slate-400">{a.time}</span>
                </div>
                {a.detail ? (
                  <p className="mt-1 text-[11px] text-slate-600">{a.detail}</p>
                ) : null}
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
