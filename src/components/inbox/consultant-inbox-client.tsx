"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Headphones,
  Languages,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Wifi,
} from "lucide-react";
import {
  ThreadExtractPanel,
  downloadCandidatesExcel,
} from "@/components/inbox/thread-extract-panel";

export interface ThreadSummary {
  id: string;
  candidate_id: string | null;
  channel_code: string;
  channel_display_name: string;
  channel?: string;
  thread_status: string;
  primary_language: string;
  last_message_at: string | null;
  is_wa_web?: boolean;
  metadata?: Record<string, unknown> | null;
  external_thread_id?: string | null;
  candidate?: {
    id: string;
    full_name: string;
    candidate_code: string | null;
    nationality: string;
    tokutei_sector: string;
    jlpt_level?: string | null;
  } | null;
}

export interface CandidateOption {
  id: string;
  full_name: string;
  candidate_code: string | null;
  nationality: string;
  tokutei_sector: string;
}

interface MessageTranslationItem {
  target_language: string;
  translated_content: string;
  translator_type?: string;
  created_at?: string | null;
}

interface ThreadMessage {
  id: string;
  direction: "inbound" | "outbound" | "system";
  sender_type: string;
  sender_name: string | null;
  original_content: string;
  original_language: string;
  delivery_status: string;
  approved_revision_id?: string | null;
  created_at: string;
  translation?: MessageTranslationItem | null;
  translations?: Record<string, MessageTranslationItem>;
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

export interface InboxInitialData {
  role?: string;
  threads: ThreadSummary[];
  candidates: CandidateOption[];
}

const TARGET_LANGUAGES = [
  { code: "id", label: "Bahasa Indonesia (ID)" },
  { code: "vi", label: "Tiếng Việt (VI)" },
  { code: "ja", label: "日本語 (JA)" },
  { code: "en", label: "English (EN)" },
];

const CHANNEL_BADGE_MAP: Record<string, string> = {
  website_chat: "Web Chat",
  whatsapp: "WhatsApp",
  messenger: "Messenger",
  instagram: "Instagram",
  zalo_oa: "Zalo OA",
  telegram: "Telegram",
  line: "LINE",
};

function isWaWebThread(t: ThreadSummary | null | undefined): boolean {
  if (!t) return false;
  if (t.is_wa_web === true) return true;
  if (
    t.metadata &&
    typeof t.metadata === "object" &&
    !Array.isArray(t.metadata) &&
    (t.metadata as Record<string, unknown>).transport === "wa_web"
  ) {
    return true;
  }
  return (
    typeof t.external_thread_id === "string" &&
    t.external_thread_id.startsWith("waweb:")
  );
}

function getThreadChannelLabel(t: ThreadSummary | null | undefined): string {
  if (!t) return "";
  if (isWaWebThread(t)) return "WhatsApp Web";
  return CHANNEL_BADGE_MAP[t.channel_code] ?? t.channel_code;
}

function getMessageTranslation(
  m: ThreadMessage,
  targetLanguage: string
): MessageTranslationItem | null {
  const fromMap = m.translations?.[targetLanguage];
  if (fromMap && fromMap.translated_content?.trim()) return fromMap;
  if (
    m.translation &&
    m.translation.target_language === targetLanguage &&
    m.translation.translated_content?.trim()
  ) {
    return m.translation;
  }
  return null;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "UV";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

function formatShortTime(iso: string | null): string {
  if (!iso) return "Mới";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
}

export function ConsultantInboxClient({
  initialData,
}: {
  initialData?: InboxInitialData;
}) {
  const [threads, setThreads] = useState<ThreadSummary[]>(
    initialData?.threads ?? []
  );
  const [candidates, setCandidates] = useState<CandidateOption[]>(
    initialData?.candidates ?? []
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(
    initialData?.threads?.[0]?.id ?? null
  );
  const [activeThread, setActiveThread] = useState<ThreadSummary | null>(null);
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [drafts, setDrafts] = useState<ThreadDraft[]>([]);

  const [loadingThreads, setLoadingThreads] = useState(!initialData);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [aiDrafting, setAiDrafting] = useState(false);
  const [showExtractPanel, setShowExtractPanel] = useState(false);
  const [exportingAllExcel, setExportingAllExcel] = useState(false);
  const [exportingThreadExcel, setExportingThreadExcel] = useState(false);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Ban CSKH AI Standby Mode (when owner is busy)
  const [aiStandbyMode, setAiStandbyMode] = useState(true);

  // Live AI translation (dịch trực tiếp tin nhắn trong hội thoại)
  const [autoTranslateVi, setAutoTranslateVi] = useState(true);
  const [translatingIds, setTranslatingIds] = useState<Record<string, boolean>>({});
  const [translationErrors, setTranslationErrors] = useState<Record<string, string>>({});
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);

  // Staff 2-way composer state (Vietnamese -> Candidate Language)
  const [staffReplyVi, setStaffReplyVi] = useState("");
  const [targetLang, setTargetLang] = useState("id");

  // Website Chat inbound simulator
  const [showSimulator, setShowSimulator] = useState(false);
  const [simCandidateId, setSimCandidateId] = useState(
    initialData?.candidates?.[0]?.id ?? ""
  );
  const [simMessage, setSimMessage] = useState(
    "Halo Kak, saya dari Indonesia, sudah lulus JLPT N4 dan ingin daftar Tokutei Ginou bidang Kaigo. Apa saja syarat dan langkah selanjutnya?"
  );

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const selectedThreadIdRef = useRef<string | null>(null);
  const busyRef = useRef(false);
  const detailInFlightRef = useRef(false);
  const lastThreadsSnapshotRef = useRef<string | null>(null);
  const lastDetailSnapshotRef = useRef<{ threadId: string; json: string } | null>(null);
  const translateInFlightRef = useRef<Set<string>>(new Set());
  const autoAttemptedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    selectedThreadIdRef.current = selectedThreadId;
  }, [selectedThreadId]);

  useEffect(() => {
    busyRef.current =
      busyAction || aiDrafting || exportingAllExcel || exportingThreadExcel;
  }, [busyAction, aiDrafting, exportingAllExcel, exportingThreadExcel]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("ro_cskh_ai_standby");
      if (saved === "false") setAiStandbyMode(false);
      const savedAuto = window.localStorage.getItem("ro_inbox_auto_translate_vi");
      if (savedAuto === "false") setAutoTranslateVi(false);
    } catch {
      // ignore storage errors
    }
  }, []);

  function toggleAutoTranslateVi() {
    setAutoTranslateVi((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("ro_inbox_auto_translate_vi", String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  function toggleAiStandby() {
    setAiStandbyMode((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("ro_cskh_ai_standby", String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  const loadThreads = useCallback(
    async (selectId?: string, opts?: { silent?: boolean }) => {
      if (!opts?.silent) setLoadingThreads(true);
      try {
        const res = await fetch("/api/inbox/threads", { cache: "no-store" });
        const json = await res.json();
        if (res.ok && json.ok) {
          const list: ThreadSummary[] = json.data.threads ?? [];
          const cands: CandidateOption[] = json.data.candidates ?? [];
          const snapshot = JSON.stringify({ list, cands });
          // Silent polls: skip re-render when nothing changed.
          if (opts?.silent && lastThreadsSnapshotRef.current === snapshot) {
            return;
          }
          lastThreadsSnapshotRef.current = snapshot;
          setThreads(list);
          setCandidates(cands);
          setSimCandidateId((prev) => prev || cands[0]?.id || "");
          if (selectId) {
            setSelectedThreadId(selectId);
          } else if (!selectedThreadIdRef.current && list[0]) {
            setSelectedThreadId(list[0].id);
          }
          setLastSyncAt(new Date().toISOString());
        }
      } catch {
        // silent polling failures are ignored
      } finally {
        if (!opts?.silent) setLoadingThreads(false);
      }
    },
    []
  );

  const loadThreadDetail = useCallback(
    async (threadId: string, opts?: { silent?: boolean }) => {
      const silent = opts?.silent === true;
      if (silent && detailInFlightRef.current) return;
      detailInFlightRef.current = true;
      if (!silent) setLoadingDetail(true);
      try {
        const res = await fetch(`/api/inbox/threads/${threadId}`, { cache: "no-store" });
        const json = await res.json();
        if (res.ok && json.ok) {
          if (silent && selectedThreadIdRef.current !== threadId) return;
          // Silent polls: skip state updates / re-render when payload is identical.
          const snapshot = JSON.stringify(json.data);
          if (
            silent &&
            lastDetailSnapshotRef.current?.threadId === threadId &&
            lastDetailSnapshotRef.current.json === snapshot
          ) {
            return;
          }
          lastDetailSnapshotRef.current = { threadId, json: snapshot };
          // API returns `candidate` as a sibling of `thread`; keep candidate
          // context attached so name/sector/Tokutei-aware AI never loses it.
          setActiveThread({
            ...(json.data.thread as ThreadSummary),
            candidate:
              (json.data.candidate as ThreadSummary["candidate"] | null) ?? null,
          });
          setMessages(json.data.messages ?? []);
          setDrafts(json.data.drafts ?? []);
          if (!silent && json.data.thread?.primary_language) {
            setTargetLang(json.data.thread.primary_language);
          }
          setLastSyncAt(new Date().toISOString());
        }
      } catch {
        // silent polling failures are ignored
      } finally {
        detailInFlightRef.current = false;
        if (!silent) setLoadingDetail(false);
      }
    },
    []
  );

  const applyMessageTranslation = useCallback(
    (messageId: string, targetLanguage: string, item: MessageTranslationItem) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId) return m;
        const translations = { ...(m.translations ?? {}), [targetLanguage]: item };
        const translation =
          targetLanguage === "vi" || !m.translation ? item : m.translation;
        return { ...m, translations, translation };
      })
    );
  },
  []
  );

  const requestMessageTranslation = useCallback(
    async (messageId: string, opts?: { silent?: boolean; force?: boolean }) => {
    if (translateInFlightRef.current.has(messageId)) return;
    translateInFlightRef.current.add(messageId);
    setTranslatingIds((prev) => ({ ...prev, [messageId]: true }));
    setTranslationErrors((prev) => {
      if (!(messageId in prev)) return prev;
      const next = { ...prev };
      delete next[messageId];
      return next;
    });
    try {
      const res = await fetch(`/api/inbox/messages/${messageId}/translate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetLanguage: "vi", force: Boolean(opts?.force) }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        data?: {
          targetLanguage?: string;
          translatedContent?: string;
          translatorType?: string;
          createdAt?: string | null;
        };
        error?: { message?: string };
      };
      if (!res.ok || !json.ok || !json.data) {
        const msg = json.error?.message || "Không thể dịch tin nhắn bằng AI lúc này.";
        setTranslationErrors((prev) => ({ ...prev, [messageId]: msg }));
        if (!opts?.silent) setBanner({ type: "err", text: msg });
        return;
      }
      const lang = json.data.targetLanguage || "vi";
      applyMessageTranslation(messageId, lang, {
        target_language: lang,
        translated_content: json.data.translatedContent || "",
        translator_type: json.data.translatorType || "ai",
        created_at: json.data.createdAt ?? new Date().toISOString(),
      });
      if (!opts?.silent) {
        setBanner({ type: "ok", text: "AI đã dịch tin nhắn sang Tiếng Việt." });
      }
    } catch {
      setTranslationErrors((prev) => ({
        ...prev,
        [messageId]: "Lỗi kết nối khi dịch tin nhắn bằng AI.",
      }));
      if (!opts?.silent) {
        setBanner({ type: "err", text: "Lỗi kết nối khi dịch tin nhắn bằng AI." });
      }
    } finally {
      translateInFlightRef.current.delete(messageId);
      setTranslatingIds((prev) => {
        if (!(messageId in prev)) return prev;
        const next = { ...prev };
        delete next[messageId];
        return next;
      });
    }
  },
  [applyMessageTranslation]
  );

  useEffect(() => {
    if (initialData) return; // thread list was already server-rendered
    void loadThreads();
  }, [loadThreads, initialData]);

  useEffect(() => {
    if (selectedThreadId) {
      void loadThreadDetail(selectedThreadId);
    }
  }, [selectedThreadId, loadThreadDetail]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, selectedThreadId]);

  // Live sync: poll active thread (~5s) & thread list (~12s) while visible.
  useEffect(() => {
    if (!selectedThreadId) return;
    const timerDetail = setInterval(() => {
      if (document.visibilityState === "hidden" || busyRef.current) return;
      void loadThreadDetail(selectedThreadId, { silent: true });
    }, 5000);
    const timerList = setInterval(() => {
      if (document.visibilityState === "hidden" || busyRef.current) return;
      void loadThreads(undefined, { silent: true });
    }, 12000);
    return () => {
      clearInterval(timerDetail);
      clearInterval(timerList);
    };
  }, [selectedThreadId, loadThreadDetail, loadThreads]);

  // Auto AI translation: translate any non-Vietnamese message lacking a `vi` translation.
  useEffect(() => {
    if (!autoTranslateVi || !selectedThreadId) return;
    for (const m of messages) {
      if (m.direction === "system") continue;
      if ((m.original_language || "").toLowerCase() === "vi") continue;
      if (getMessageTranslation(m, "vi")) continue;
      if (autoAttemptedRef.current.has(m.id)) continue;
      if (translateInFlightRef.current.has(m.id)) continue;
      autoAttemptedRef.current.add(m.id);
      void requestMessageTranslation(m.id, { silent: true });
    }
  }, [messages, autoTranslateVi, selectedThreadId, requestMessageTranslation]);

  const filteredThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter((t) => {
      const name = (t.candidate?.full_name ?? "Ứng viên").toLowerCase();
      const code = (t.candidate?.candidate_code ?? "").toLowerCase();
      const channel = (t.channel_code ?? "").toLowerCase();
      const lang = (t.primary_language ?? "").toLowerCase();
      return (
        name.includes(q) ||
        code.includes(q) ||
        channel.includes(q) ||
        lang.includes(q)
      );
    });
  }, [threads, searchQuery]);

  const activePendingDrafts = useMemo(
    () =>
      drafts.filter(
        (d) =>
          d.approval &&
          (d.approval.status === "pending" || d.approval.status === "approved")
      ),
    [drafts]
  );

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
          generateAiDraft: aiStandbyMode,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({
          type: "err",
          text: json?.error?.message || "Không thể nhận tin nhắn Website Chat.",
        });
      } else {
        setShowSimulator(false);
        setBanner({
          type: "ok",
          text: aiStandbyMode
            ? `Đã nhận tin (${String(json.data.detectedLanguage).toUpperCase()}), tự động dịch Tiếng Việt và Ban CSKH AI đã soạn sẵn câu trả lời chờ bạn duyệt!`
            : `Đã nhận tin (${String(json.data.detectedLanguage).toUpperCase()}) và dịch sang Tiếng Việt.`,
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

  async function handleAiSuggestReply() {
    if (!activeThread || !selectedThreadId) return;
    const lastInbound = [...messages]
      .reverse()
      .find((m) => m.direction === "inbound");

    if (!lastInbound) {
      setBanner({
        type: "err",
        text: "Hội thoại chưa có tin nhắn đến nào từ ứng viên để AI gợi ý trả lời.",
      });
      return;
    }

    setAiDrafting(true);
    setBanner(null);
    try {
      const res = await fetch("/api/ai/consultant/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidateMessage: lastInbound.original_content,
          candidateLanguageHint: activeThread.primary_language,
          preferredReplyLanguage: targetLang,
          tokuteiSector: activeThread.candidate?.tokutei_sector ?? null,
          candidateContext: activeThread.candidate
            ? {
                fullName: activeThread.candidate.full_name,
                nationality: activeThread.candidate.nationality,
              }
            : undefined,
          recentHistory: messages.slice(-6).map((m) => ({
            role: m.direction === "inbound" ? "candidate" : "staff",
            content: m.original_content,
          })),
          persistDraft: Boolean(activeThread.candidate_id),
          conversationId: selectedThreadId,
          candidateId: activeThread.candidate_id ?? undefined,
          triggerMessageId: lastInbound.id,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.ok) {
        setBanner({
          type: "err",
          text:
            json?.error?.message ||
            "Ban CSKH AI chưa thể soạn câu trả lời gợi ý lúc này.",
        });
      } else {
        setBanner({
          type: "ok",
          text: `Ban Chuyên Viên AI đã soạn sẵn câu trả lời (${targetLang.toUpperCase()}) kèm bản dịch Tiếng Việt. Bấm "Duyệt & Gửi ngay" bên dưới để gửi cho ứng viên.`,
        });
        await loadThreadDetail(selectedThreadId);
      }
    } catch {
      setBanner({
        type: "err",
        text: "Lỗi kết nối tới Ban Chuyên Viên AI.",
      });
    } finally {
      setAiDrafting(false);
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
        setBanner({
          type: "err",
          text: json?.error?.message || "Không thể dịch và tạo bản nháp.",
        });
      } else {
        setStaffReplyVi("");
        setBanner({
          type: "ok",
          text: `Đã dịch Tiếng Việt → ${targetLang.toUpperCase()} (v${json.data.versionNumber}). Kiểm tra nhanh rồi bấm "Duyệt & Gửi ngay".`,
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
          setBanner({
            type: "err",
            text: decJson?.error?.message || "Phê duyệt thất bại.",
          });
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
          setBanner({
            type: "err",
            text: delJson?.error?.message || "Đã duyệt nhưng gửi tin thất bại.",
          });
        } else {
          setBanner({
            type: "ok",
            text: `Đã gửi tin nhắn thành công qua kênh ${delJson.data.channelCode}!`,
          });
        }
      } else {
        setBanner({
          type: "ok",
          text: "Đã phê duyệt phiên bản nháp (SHA-256 khớp).",
        });
      }

      if (selectedThreadId) {
        await loadThreadDetail(selectedThreadId);
      }
    } catch {
      setBanner({
        type: "err",
        text: "Lỗi kết nối trong quá trình duyệt/gửi tin.",
      });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleExportAllExcel() {
    setExportingAllExcel(true);
    setBanner(null);
    try {
      const result = await downloadCandidatesExcel({ includeMessages: true });
      if (!result.ok) {
        setBanner({ type: "err", text: result.message });
      } else {
        setBanner({
          type: "ok",
          text: `Đã xuất file Excel (${result.filename}) gồm danh sách ứng viên và lịch sử tin nhắn.`,
        });
      }
    } finally {
      setExportingAllExcel(false);
    }
  }

  async function handleExportSelectedThreadExcel() {
    if (!selectedThreadId) return;
    setExportingThreadExcel(true);
    setBanner(null);
    try {
      const result = await downloadCandidatesExcel({
        threadId: selectedThreadId,
        includeMessages: true,
      });
      if (!result.ok) {
        setBanner({ type: "err", text: result.message });
      } else {
        setBanner({
          type: "ok",
          text: `Đã xuất Excel đoạn chat hiện tại (${result.filename}).`,
        });
      }
    } finally {
      setExportingThreadExcel(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Ban CSKH AI Standby Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
        <div className="flex items-center gap-3">
          <div
            className={`flex h-9 w-9 items-center justify-center rounded-xl ${
              aiStandbyMode
                ? "bg-teal-600 text-white"
                : "bg-slate-100 text-slate-500"
            }`}
          >
            <Headphones className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <p className="text-xs font-semibold text-slate-900">
                Ban Chuyên Viên AI Tư Vấn &amp; CSKH trực thay khi bạn bận
              </p>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  aiStandbyMode
                    ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    aiStandbyMode ? "bg-emerald-500" : "bg-slate-400"
                  }`}
                />
                {aiStandbyMode ? "Đang trực (Soạn sẵn chờ duyệt)" : "Tạm tắt"}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Khi ứng viên nhắn tin: tự dịch sang Tiếng Việt + soạn sẵn câu trả
              lời theo Knowledge Base &amp; Đơn hàng (Approval-First: không tự
              gửi khi chưa duyệt).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-semibold text-emerald-700">
            <Wifi className="h-3 w-3" />
            Trực tiếp{lastSyncAt ? ` · ${formatShortTime(lastSyncAt)}` : ""}
          </span>
          <button
            type="button"
            onClick={toggleAutoTranslateVi}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              autoTranslateVi
                ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
            title="Tự động dịch mọi tin nhắn chưa có bản dịch sang Tiếng Việt bằng AI"
          >
            <Languages className="h-3.5 w-3.5" />
            {autoTranslateVi ? "Tự động dịch AI: Bật" : "Tự động dịch AI: Tắt"}
          </button>
          <button
            type="button"
            onClick={toggleAiStandby}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              aiStandbyMode
                ? "border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            <Bot className="h-3.5 w-3.5" />
            {aiStandbyMode ? "Tắt chế độ AI trực thay" : "Bật AI trực thay"}
          </button>
          <button
            type="button"
            disabled={exportingAllExcel}
            onClick={() => void handleExportAllExcel()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-teal-300 hover:bg-teal-50 hover:text-teal-800 disabled:opacity-50"
            title="Tải file Excel (.xlsx) toàn bộ ứng viên và lịch sử tin nhắn"
          >
            {exportingAllExcel ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileSpreadsheet className="h-3.5 w-3.5 text-teal-700" />
            )}
            Xuất Excel (.xlsx)
          </button>
          <button
            type="button"
            onClick={() => setShowSimulator((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            Test tin nhắn đến
          </button>
          <button
            type="button"
            onClick={() => void loadThreads()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            title="Tải lại danh sách hội thoại"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loadingThreads ? "animate-spin" : ""}`}
            />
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
          className="rounded-2xl border border-teal-200 bg-teal-50/40 p-4 shadow-2xs"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-teal-900">
            <Sparkles className="h-4 w-4 text-teal-600" />
            Mô phỏng ứng viên nhắn tin (tự động nhận diện ngôn ngữ + dịch Tiếng
            Việt + Ban CSKH AI soạn nháp)
          </div>
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600">
                Chọn ứng viên
              </label>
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
                Tin nhắn ứng viên Indonesia (Bahasa Indonesia / English / 日本語)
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
                  {busyAction ? "Đang xử lý…" : "Gửi vào hộp thư"}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* Messenger-Style Unified Container */}
      <div className="grid overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs lg:grid-cols-12">
        {/* Left Sidebar: Messenger Conversation List */}
        <aside className="flex flex-col border-b border-slate-200 lg:col-span-4 lg:border-r lg:border-b-0">
          <div className="border-b border-slate-100 p-3.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                Đoạn chat ({filteredThreads.length})
              </h2>
              <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-700">
                Dịch 2 chiều
              </span>
            </div>
            <div className="relative mt-2.5">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên người gửi, kênh, ngôn ngữ..."
                className="w-full rounded-full border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-8 text-xs text-slate-800 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div className="max-h-[640px] flex-1 divide-y divide-slate-100 overflow-y-auto">
            {filteredThreads.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Chưa có cuộc trò chuyện nào. Bấm{" "}
                <strong>Test tin nhắn đến</strong> ở trên hoặc kết nối
                WhatsApp Cloud API / WhatsApp Web (QR) / Messenger / Instagram /
                Zalo OA trong mục Settings để nhận tin từ ứng viên Indonesia.
              </div>
            ) : (
              filteredThreads.map((t) => {
                const active = t.id === selectedThreadId;
                const displayName = t.candidate?.full_name ?? "Ứng viên mới";
                const channelLabel = getThreadChannelLabel(t);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedThreadId(t.id)}
                    className={`flex w-full items-center gap-3 px-3.5 py-3 text-left transition ${
                      active ? "bg-teal-50/80" : "hover:bg-slate-50"
                    }`}
                  >
                    <div className="relative shrink-0">
                      <div
                        className={`flex h-10 w-10 items-center justify-center rounded-full text-xs font-bold ${
                          active
                            ? "bg-teal-600 text-white"
                            : "bg-slate-200 text-slate-700"
                        }`}
                      >
                        {getInitials(displayName)}
                      </div>
                      <span className="absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-500" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-xs font-semibold text-slate-900">
                          {displayName}
                        </p>
                        <span className="shrink-0 text-[10px] text-slate-400">
                          {formatShortTime(t.last_message_at)}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          isWaWebThread(t)
                            ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                            : "bg-slate-100 text-slate-600"
                        }`}>
                          {channelLabel}
                        </span>
                        <span className="rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-bold text-teal-700 uppercase">
                          {t.primary_language}
                        </span>
                        {t.candidate?.nationality && (
                          <span className="truncate text-[10px] text-slate-400">
                            · {t.candidate.nationality}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Main Pane: Messenger Chat Window */}
        <div className="flex min-h-[620px] flex-col lg:col-span-8">
          {!selectedThreadId ? (
            <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-teal-600">
                <Languages className="h-6 w-6" />
              </div>
              <p className="mt-3 text-sm font-semibold text-slate-800">
                Chọn một người gửi bên trái để bắt đầu trò chuyện
              </p>
              <p className="mt-1 max-w-md text-xs text-slate-500">
                Tin nhắn tiếng Indonesia (Bahasa Indonesia / English / Nhật) từ
                ứng viên sẽ tự động dịch sang Tiếng Việt. Khi bạn gõ Tiếng Việt,
                AI sẽ tự động chuyển sang ngôn ngữ ứng viên hiểu được.
              </p>
            </div>
          ) : (
            <>
              {/* Messenger Chat Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-teal-600 text-xs font-bold text-white">
                    {getInitials(
                      activeThread?.candidate?.full_name ?? "Ứng viên"
                    )}
                  </div>
                  <div>
                    <p className="text-sm font-bold text-slate-900">
                      {activeThread?.candidate?.full_name ?? "Ứng viên"}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {isWaWebThread(activeThread)
                        ? "WhatsApp Web (QR)"
                        : activeThread?.channel_display_name ??
                          activeThread?.channel_code}{" "}
                      · Ngôn ngữ ứng viên:{" "}
                      <strong className="uppercase text-teal-700">
                        {activeThread?.primary_language}
                      </strong>
                      {activeThread?.candidate?.tokutei_sector
                        ? ` · ${activeThread.candidate.tokutei_sector}`
                        : ""}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowExtractPanel((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold ring-1 transition ${
                      showExtractPanel
                        ? "bg-teal-600 text-white ring-teal-600 hover:bg-teal-700"
                        : "bg-white text-slate-700 ring-slate-200 hover:bg-teal-50 hover:text-teal-800 hover:ring-teal-200"
                    }`}
                  >
                    <UserCheck className="h-3.5 w-3.5" />
                    Trích xuất &amp; Lưu hồ sơ
                  </button>
                  <button
                    type="button"
                    disabled={exportingThreadExcel}
                    onClick={() => void handleExportSelectedThreadExcel()}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 transition hover:bg-teal-50 hover:text-teal-800 hover:ring-teal-200 disabled:opacity-50"
                    title="Xuất file Excel ứng viên và lịch sử chat của hội thoại này"
                  >
                    {exportingThreadExcel ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    Excel chat này
                  </button>
                  <button
                    type="button"
                    disabled={aiDrafting || busyAction}
                    onClick={() => void handleAiSuggestReply()}
                    className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 ring-1 ring-teal-200 transition hover:bg-teal-100 disabled:opacity-50"
                  >
                    {aiDrafting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        AI đang soạn...
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5" />
                        AI CSKH gợi ý trả lời
                      </>
                    )}
                  </button>
                  <span className="hidden items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-semibold text-emerald-700 sm:inline-flex">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Duyệt trước khi gửi
                  </span>
                </div>
              </div>

              {showExtractPanel && (
                <ThreadExtractPanel
                  threadId={selectedThreadId}
                  candidatePreview={activeThread?.candidate ?? null}
                  onClose={() => setShowExtractPanel(false)}
                  onApplied={async ({ message }) => {
                    setBanner({ type: "ok", text: message });
                    await Promise.all([
                      loadThreadDetail(selectedThreadId),
                      loadThreads(undefined, { silent: true }),
                    ]);
                  }}
                  onErrorBanner={(msg) => setBanner({ type: "err", text: msg })}
                />
              )}

              {/* Chat Bubbles Stream */}
              <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/50 p-4">
                {loadingDetail ? (
                  <p className="py-10 text-center text-xs text-slate-400">
                    Đang tải đoạn chat…
                  </p>
                ) : messages.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-400">
                    Chưa có tin nhắn nào trong đoạn chat này.
                  </p>
                ) : (
                  messages.map((m) => {
                    const isInbound = m.direction === "inbound";
                    const senderLabel =
                      m.sender_name ?? (isInbound ? "Ứng viên" : "Bạn (CSKH)");
                    const viTranslation = getMessageTranslation(m, "vi");
                    const originalLang = (m.original_language || "vi").toLowerCase();
                    const isAlreadyVietnamese = originalLang === "vi";
                    const hasUsableVi = Boolean(
                      viTranslation && viTranslation.translated_content.trim()
                    );
                    const isTranslating = Boolean(translatingIds[m.id]);
                    const translationError = translationErrors[m.id];
                    const canTranslate =
                      !isAlreadyVietnamese && m.direction !== "system" && !hasUsableVi;
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${
                          isInbound ? "items-start" : "items-end"
                        }`}
                      >
                        <span className="mb-1 px-1 text-[10px] font-medium text-slate-400">
                          {senderLabel} · {formatShortTime(m.created_at)}
                        </span>
                        <div
                          className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-xs shadow-2xs ${
                            isInbound
                              ? "rounded-tl-sm border border-slate-200 bg-white text-slate-800"
                              : "rounded-tr-sm bg-teal-600 text-white"
                          }`}
                        >
                          {!isInbound && hasUsableVi && !isAlreadyVietnamese ? (
                            <div className="mt-2 rounded-xl bg-white/95 px-3 py-2 text-left text-[11px] text-slate-700">
                              <div className="mb-1 inline-flex items-center gap-1 rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-700">
                                <Languages className="h-3 w-3" />
                                AI dịch Tiếng Việt
                                {viTranslation?.translator_type === "ai_draft_vi"
                                  ? " (từ bản nháp)"
                                  : ""}
                              </div>
                              <p className="whitespace-pre-wrap font-medium text-slate-800">
                                {viTranslation?.translated_content}
                              </p>
                            </div>
                          ) : null}
                          {isInbound && hasUsableVi ? (
                            <>
                              <div className="mb-1 inline-flex items-center gap-1 rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-700">
                                <Languages className="h-3 w-3" />
                                AI dịch Tiếng Việt
                              </div>
                              <p className="whitespace-pre-wrap text-[13px] leading-relaxed font-medium text-slate-900">
                                {viTranslation?.translated_content}
                              </p>
                              <div className="mt-2 border-t border-slate-100 pt-1.5 text-[11px] text-slate-500">
                                <span className="font-semibold uppercase">
                                  Gốc [{m.original_language.toUpperCase()}]:
                                </span>{" "}
                                {m.original_content}
                              </div>
                            </>
                          ) : (
                            <>
                              <p className="whitespace-pre-wrap text-[13px] leading-relaxed">
                                {m.original_content}
                              </p>
                              <div
                                className={`mt-1 flex items-center justify-end gap-2 text-right text-[10px] ${
                                  isInbound ? "text-slate-400" : "text-teal-100"
                                }`}
                              >
                                <span>
                                  [{m.original_language.toUpperCase()}] ·{" "}
                                  {m.delivery_status}
                                </span>
                                {canTranslate && (
                                  <button
                                    type="button"
                                    disabled={isTranslating}
                                    onClick={() =>
                                      void requestMessageTranslation(m.id)
                                    }
                                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold transition disabled:opacity-60 ${
                                      isInbound
                                        ? "bg-teal-50 text-teal-700 ring-1 ring-teal-200 hover:bg-teal-100"
                                        : "bg-white/15 text-white hover:bg-white/25"
                                    }`}
                                    title="Dịch tin nhắn này sang Tiếng Việt bằng AI"
                                  >
                                    {isTranslating ? (
                                      <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                    ) : (
                                      <Languages className="h-2.5 w-2.5" />
                                    )}
                                    {isTranslating ? "Đang dịch..." : "Dịch AI"}
                                  </button>
                                )}
                              </div>
                              {translationError && (
                                <div
                                  className={`mt-1.5 flex items-start gap-1 text-[10px] ${
                                    isInbound ? "text-rose-600" : "text-rose-100"
                                  }`}
                                >
                                  <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                                  <span>{translationError}</span>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Pending AI / Translated Drafts ready for 1-click Approve & Send */}
              {activePendingDrafts.length > 0 && (
                <div className="border-t border-amber-200 bg-amber-50/60 px-4 py-3">
                  <div className="mb-2 flex items-center justify-between text-[11px] font-semibold text-amber-900">
                    <span className="inline-flex items-center gap-1.5">
                      <Bot className="h-3.5 w-3.5 text-amber-700" />
                      Bản dịch / Gợi ý CSKH chờ bạn duyệt gửi (
                      {activePendingDrafts.length})
                    </span>
                  </div>
                  <div className="space-y-2">
                    {activePendingDrafts.slice(0, 2).map((d) => (
                      <div
                        key={d.id}
                        className="rounded-xl border border-amber-200 bg-white p-3 text-xs shadow-2xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-800">
                            Gửi bằng{" "}
                            <span className="uppercase text-teal-700">
                              {d.target_language}
                            </span>{" "}
                            (v{d.version_number})
                          </span>
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() =>
                              void handleApproveAndOptionallyDeliver(d, true)
                            }
                            className="inline-flex items-center gap-1.5 rounded-full bg-teal-600 px-3 py-1 text-[11px] font-semibold text-white transition hover:bg-teal-700 disabled:opacity-50"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Duyệt &amp; Gửi ngay
                          </button>
                        </div>
                        <p className="mt-1.5 whitespace-pre-wrap rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-900">
                          {d.draft_content}
                        </p>
                        {d.staff_translation_vi && (
                          <p className="mt-1.5 text-[11px] text-slate-500">
                            <strong className="text-slate-700">
                              Nghĩa Tiếng Việt:
                            </strong>{" "}
                            {d.staff_translation_vi}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Messenger-Style Bottom Composer: Type Vietnamese -> Auto Translate to Candidate Language */}
              <form
                onSubmit={handleComposeDraft}
                className="border-t border-slate-200 bg-white p-3.5"
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                    <Languages className="h-3.5 w-3.5 text-teal-600" />
                    Gõ Tiếng Việt → tự chuyển sang ngôn ngữ ứng viên
                  </span>
                  <select
                    value={targetLang}
                    onChange={(e) => setTargetLang(e.target.value)}
                    aria-label="Chọn ngôn ngữ ứng viên"
                    className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-semibold text-slate-700 focus:border-teal-500 focus:outline-none"
                  >
                    {TARGET_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        Dịch sang: {l.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-end gap-2">
                  <textarea
                    rows={2}
                    value={staffReplyVi}
                    onChange={(e) => setStaffReplyVi(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        if (staffReplyVi.trim() && !busyAction) {
                          void handleComposeDraft(e);
                        }
                      }
                    }}
                    placeholder="Nhập tin nhắn bằng Tiếng Việt... (Nhấn Enter để AI dịch sang ngôn ngữ ứng viên)"
                    className="flex-1 resize-none rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={busyAction || !staffReplyVi.trim()}
                    className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full bg-teal-600 px-4 text-xs font-semibold text-white shadow-xs transition hover:bg-teal-700 disabled:opacity-40"
                  >
                    {busyAction ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <>
                        <Send className="h-3.5 w-3.5" />
                        Dịch &amp; Soạn
                      </>
                    )}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
