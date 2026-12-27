"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Sparkles,
  Image as ImageIcon,
  Video,
  Send,
  Copy,
  Check,
  Download,
  Upload,
  ExternalLink,
  Loader2,
  ShieldCheck,
  FileText,
  Globe,
  Search,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Zap,
  RefreshCw,
  Settings,
} from "lucide-react";
import type { JobOrderRow } from "@/lib/dashboard/queries";
import { TOKUTEI_SECTORS } from "@/lib/utils/tokutei";
import {
  buildLocalMarketingContent,
  LOCAL_FALLBACK_MODEL,
  LOCAL_QUICK_MODEL,
} from "@/modules/marketing/fallback";
import type {
  GeneratedMarketingContent,
  MarketingContentRequest,
  MarketingJobContext,
} from "@/modules/marketing/prompts";

export interface MarketingLogItem {
  id: string;
  title: string;
  description: string | null;
  language: string;
  channels: string[];
  anySucceeded: boolean;
  approvedBy: string;
  createdAt: string;
}

interface MarketingStudioClientProps {
  jobOrders: JobOrderRow[];
  integrations: {
    gemini: boolean;
    geminiUserKeyCount?: number;
    geminiHasSystemKey?: boolean;
    n8n: boolean;
    facebook: boolean;
    instagram: boolean;
  };
  canGenerate: boolean;
  canPublish: boolean;
  initialLogs: MarketingLogItem[];
}

interface ContentMeta {
  model: string;
  isFallback: boolean;
  fallbackReason: string | null;
}

interface StoryboardScene {
  second: string;
  visual: string;
  voiceover: string;
}

interface ChannelPublishResult {
  channel: "n8n" | "facebook" | "instagram";
  ok: boolean;
  status: string;
  externalId?: string;
  message: string;
}

const SECTOR_MAP = new Map(TOKUTEI_SECTORS.map((s) => [s.code, s.nameVi]));

function getJobLabel(job: JobOrderRow): string {
  const sub =
    typeof job.requirements_json?.sub_sector === "string"
      ? job.requirements_json.sub_sector
      : null;
  return sub || SECTOR_MAP.get(job.tokutei_sector) || job.title;
}

function toMarketingJobContext(job: JobOrderRow | null): MarketingJobContext | null {
  if (!job) return null;
  const req =
    job.requirements_json && typeof job.requirements_json === "object"
      ? job.requirements_json
      : {};
  const rawGender = req.preferred_gender;
  const preferred_gender: "any" | "male" | "female" =
    rawGender === "male" || rawGender === "female" || rawGender === "any"
      ? rawGender
      : "any";

  return {
    order_code: job.order_code,
    title: job.title,
    tokutei_sector: job.tokutei_sector,
    sub_sector: typeof req.sub_sector === "string" ? req.sub_sector : null,
    prefecture: job.prefecture,
    city: job.city,
    required_jlpt: job.required_jlpt,
    accept_jft_basic: Boolean(req.accept_jft_basic),
    preferred_gender,
    headcount: Number(job.headcount),
    base_salary_jpy:
      typeof job.base_salary_jpy === "number" ? job.base_salary_jpy : null,
    housing_support: Boolean(job.housing_support),
    order_type: typeof req.order_type === "string" ? req.order_type : null,
    target_nationality:
      typeof req.target_nationality === "string"
        ? req.target_nationality
        : null,
    deadline_at: job.deadline_at,
  };
}

function formatSalaryHint(jpy: number | null): string {
  return typeof jpy === "number" && Number.isFinite(jpy) && jpy > 0
    ? `¥${Math.round(jpy).toLocaleString("en-US")}/tháng`
    : "Tư vấn theo thông báo doanh nghiệp";
}

export function MarketingStudioClient({
  jobOrders,
  integrations,
  canGenerate,
  canPublish,
  initialLogs,
}: MarketingStudioClientProps) {
  // Source config
  const [sourceMode, setSourceMode] = useState<"job" | "custom">("job");
  const [jobSearch, setJobSearch] = useState("");
  const [selectedJobId, setSelectedJobId] = useState<string>(
    jobOrders[0]?.id ?? ""
  );
  const [customTopic, setCustomTopic] = useState("");
  const [language, setLanguage] = useState<"id" | "vi" | "ja">("id");
  const [platform, setPlatform] = useState<"facebook" | "instagram" | "tiktok">(
    "facebook"
  );
  const [tone, setTone] = useState<"friendly" | "urgent" | "professional">(
    "friendly"
  );
  const [extraNotes, setExtraNotes] = useState("");

  // Active studio tab
  const [activeTab, setActiveTab] = useState<"content" | "image" | "video">(
    "content"
  );

  // Content state
  const [generatingContent, setGeneratingContent] = useState(false);
  const [generatingQuick, setGeneratingQuick] = useState(false);
  const [contentError, setContentError] = useState<string | null>(null);
  const [contentMeta, setContentMeta] = useState<ContentMeta | null>(null);
  const [headline, setHeadline] = useState("");
  const [caption, setCaption] = useState("");
  const [hashtagsText, setHashtagsText] = useState("");
  const [vietnameseSummary, setVietnameseSummary] = useState("");
  const [storyboard, setStoryboard] = useState<StoryboardScene[]>([]);
  const [copied, setCopied] = useState(false);

  // Image state
  const [imagePrompt, setImagePrompt] = useState("");
  const [imageAspectRatio, setImageAspectRatio] = useState<
    "1:1" | "4:5" | "9:16" | "16:9"
  >("1:1");
  const [generatingImage, setGeneratingImage] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [imageModelUsed, setImageModelUsed] = useState<string | null>(null);
  const [copiedPromptType, setCopiedPromptType] = useState<"image" | "video" | null>(null);

  // Video state
  const [videoPrompt, setVideoPrompt] = useState("");
  const [videoAspectRatio, setVideoAspectRatio] = useState<"9:16" | "16:9">(
    "9:16"
  );
  const [videoDuration, setVideoDuration] = useState<number>(8);
  const [videoInteractionId, setVideoInteractionId] = useState<string | null>(
    null
  );
  const [videoStatus, setVideoStatus] = useState<string | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [videoDataUrl, setVideoDataUrl] = useState<string | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Publish state (Approval-First)
  const [selectedChannels, setSelectedChannels] = useState<
    Array<"n8n" | "facebook" | "instagram">
  >(integrations.n8n ? ["n8n"] : ["facebook"]);
  const [imagePublicUrl, setImagePublicUrl] = useState("");
  const [approvedChecked, setApprovedChecked] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishResults, setPublishResults] = useState<
    ChannelPublishResult[] | null
  >(null);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [logs, setLogs] = useState<MarketingLogItem[]>(initialLogs);

  const filteredJobs = useMemo(() => {
    const q = jobSearch.trim().toLowerCase();
    if (!q) return jobOrders;
    return jobOrders.filter(
      (j) =>
        j.order_code.toLowerCase().includes(q) ||
        getJobLabel(j).toLowerCase().includes(q) ||
        j.prefecture.toLowerCase().includes(q)
    );
  }, [jobOrders, jobSearch]);

  const selectedJob = useMemo(
    () => jobOrders.find((j) => j.id === selectedJobId) ?? null,
    [jobOrders, selectedJobId]
  );

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, []);

  function toggleChannel(ch: "n8n" | "facebook" | "instagram") {
    setSelectedChannels((prev) =>
      prev.includes(ch) ? prev.filter((item) => item !== ch) : [...prev, ch]
    );
  }

  function buildLocalRequest(): MarketingContentRequest {
    return {
      jobOrder: sourceMode === "job" ? toMarketingJobContext(selectedJob) : null,
      customTopic: sourceMode === "custom" ? customTopic.trim() || null : null,
      language,
      platform,
      tone,
      extraNotes: extraNotes.trim() || null,
    };
  }

  function applyGeneratedContent(data: GeneratedMarketingContent) {
    setHeadline(data.headline);
    setCaption(
      data.callToAction && !data.caption.includes(data.callToAction)
        ? `${data.caption}\n\n${data.callToAction}`
        : data.caption
    );
    setHashtagsText(data.hashtags.join(" "));
    setVietnameseSummary(data.vietnameseSummary);
    setImagePrompt(data.imagePrompt);
    setVideoPrompt(data.videoPrompt);
    setStoryboard(Array.isArray(data.storyboard) ? data.storyboard : []);
    setContentMeta({
      model: data.model,
      isFallback:
        Boolean(data.isFallback) || data.model === LOCAL_FALLBACK_MODEL,
      fallbackReason: data.fallbackReason ?? null,
    });
    setActiveTab("content");
  }

  function applyLocalFallback(reason: string | null, quick: boolean) {
    const local = buildLocalMarketingContent(buildLocalRequest(), {
      model: quick ? LOCAL_QUICK_MODEL : LOCAL_FALLBACK_MODEL,
      isFallback: !quick,
      reason: quick ? null : reason,
    });
    applyGeneratedContent(local);
  }

  async function requestContent(quick: boolean) {
    if (sourceMode === "job" && !selectedJob) {
      setContentError("Vui lòng chọn một đơn hàng tuyển dụng ở cột trái.");
      return;
    }
    if (sourceMode === "custom" && !customTopic.trim()) {
      setContentError("Vui lòng nhập chủ đề bài đăng ở cột trái.");
      return;
    }

    if (quick) setGeneratingQuick(true);
    else setGeneratingContent(true);
    setContentError(null);
    setPublishResults(null);
    setApprovedChecked(false);

    try {
      const res = await fetch("/api/marketing/content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobOrderId: sourceMode === "job" ? selectedJobId || null : null,
          customTopic: sourceMode === "custom" ? customTopic.trim() : null,
          language,
          platform,
          tone,
          extraNotes: extraNotes.trim() || null,
          quick,
        }),
      });

      const rawText = await res.text();
      let json: {
        ok?: boolean;
        data?: GeneratedMarketingContent;
        error?: { message?: string; hint?: string };
      } | null = null;
      try {
        json = JSON.parse(rawText);
      } catch {
        json = null;
      }

      if (res.ok && json?.ok && json.data) {
        applyGeneratedContent(json.data);
        return;
      }

      const apiDetail = json?.error
        ? [json.error.message, json.error.hint].filter(Boolean).join(" — ")
        : res.status === 504
          ? "Máy chủ tạo nội dung quá thời gian (HTTP 504 Timeout)."
          : `Máy chủ trả về lỗi HTTP ${res.status}.`;

      // Never block prompt creation: build a complete local draft with job details immediately.
      applyLocalFallback(apiDetail, quick);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Lỗi kết nối máy chủ.";
      applyLocalFallback(`Lỗi kết nối API: ${msg}`, quick);
    } finally {
      setGeneratingContent(false);
      setGeneratingQuick(false);
    }
  }

  async function handleGenerateImage() {
    let promptToUse = imagePrompt.trim();
    if (!promptToUse) {
      if (sourceMode === "job" && !selectedJob) {
        setImageError("Vui lòng chọn đơn hàng hoặc nhập mô tả ảnh trước khi tạo.");
        return;
      }
      if (sourceMode === "custom" && !customTopic.trim()) {
        setImageError("Vui lòng nhập mô tả ảnh hoặc chủ đề bài đăng trước khi tạo.");
        return;
      }
      promptToUse = buildLocalMarketingContent(buildLocalRequest()).imagePrompt;
      setImagePrompt(promptToUse);
    }
    setGeneratingImage(true);
    setImageError(null);

    try {
      const res = await fetch("/api/marketing/image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: promptToUse,
          aspectRatio: imageAspectRatio,
        }),
      });

      const rawText = await res.text();
      let json: {
        ok?: boolean;
        data?: { dataUrl: string; model: string };
        error?: { message?: string; hint?: string };
      } | null = null;
      try {
        json = JSON.parse(rawText);
      } catch {
        json = null;
      }

      if (!res.ok || !json?.ok || !json?.data) {
        if (!json) {
          setImageError(
            res.status === 504
              ? "Máy chủ xử lý quá thời gian (HTTP 504 Timeout). Vui lòng thử lại hoặc dùng nút Copy Prompt → Mở Gemini Web."
              : `Máy chủ trả về lỗi HTTP ${res.status}.`
          );
          return;
        }
        const detail = [json.error?.message, json.error?.hint]
          .filter(Boolean)
          .join(" — ");
        setImageError(detail || `Không thể tạo ảnh bằng Gemini API (HTTP ${res.status}).`);
        return;
      }

      setImageDataUrl(json.data.dataUrl);
      setImageModelUsed(json.data.model);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      setImageError(
        msg
          ? `Lỗi kết nối khi gọi Gemini Image API: ${msg}`
          : "Lỗi kết nối khi gọi Gemini Image API."
      );
    } finally {
      setGeneratingImage(false);
    }
  }

  async function handleStartVideo() {
    let promptToUse = videoPrompt.trim();
    if (!promptToUse) {
      if (sourceMode === "job" && !selectedJob) {
        setVideoError("Vui lòng chọn đơn hàng hoặc nhập mô tả video trước khi tạo.");
        return;
      }
      if (sourceMode === "custom" && !customTopic.trim()) {
        setVideoError("Vui lòng nhập mô tả video hoặc chủ đề bài đăng trước khi tạo.");
        return;
      }
      promptToUse = buildLocalMarketingContent(buildLocalRequest()).videoPrompt;
      setVideoPrompt(promptToUse);
    }

    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }

    setVideoError(null);
    setVideoDataUrl(null);
    setVideoStatus("starting");

    try {
      const res = await fetch("/api/marketing/video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: promptToUse,
          aspectRatio: videoAspectRatio,
          durationSeconds: videoDuration,
        }),
      });

      const rawVideoText = await res.text();
      let json: {
        ok?: boolean;
        data?: { interactionId: string; status: string };
        error?: { message?: string; hint?: string };
      } | null = null;
      try {
        json = JSON.parse(rawVideoText);
      } catch {
        json = null;
      }

      if (!res.ok || !json?.ok || !json.data?.interactionId) {
        setVideoStatus(null);
        const detail = json?.error
          ? [json.error.message, json.error.hint].filter(Boolean).join(" — ")
          : res.status === 504
            ? "Máy chủ render video quá thời gian (HTTP 504). Hãy dùng Copy Prompt → Mở Google Flow."
            : `Máy chủ trả về lỗi HTTP ${res.status}.`;
        setVideoError(detail || "Không thể khởi chạy tạo video AI.");
        return;
      }

      const id = json.data.interactionId;
      setVideoInteractionId(id);
      setVideoStatus("in_progress");

      // Poll every 5 seconds until completed or failed
      pollTimerRef.current = setInterval(async () => {
        try {
          const pollRes = await fetch(
            `/api/marketing/video/status?interactionId=${encodeURIComponent(id)}`
          );
          const pollJson = (await pollRes.json()) as {
            ok: boolean;
            data?: {
              status: string;
              videoDataUrl?: string;
              error?: string;
            };
            error?: { message?: string };
          };

          if (!pollRes.ok || !pollJson.ok || !pollJson.data) {
            if (pollTimerRef.current) clearInterval(pollTimerRef.current);
            setVideoStatus("failed");
            setVideoError(
              pollJson.error?.message ?? "Lỗi kiểm tra tiến trình tạo video."
            );
            return;
          }

          if (pollJson.data.status === "completed") {
            if (pollTimerRef.current) clearInterval(pollTimerRef.current);
            setVideoStatus("completed");
            if (pollJson.data.videoDataUrl) {
              setVideoDataUrl(pollJson.data.videoDataUrl);
            } else {
              setVideoError(
                "Video đã tạo xong nhưng không tải được luồng phát trực tiếp."
              );
            }
          } else if (
            pollJson.data.status === "failed" ||
            pollJson.data.status === "cancelled"
          ) {
            if (pollTimerRef.current) clearInterval(pollTimerRef.current);
            setVideoStatus("failed");
            setVideoError(
              pollJson.data.error ?? "Quá trình tạo video thất bại."
            );
          }
        } catch {
          // Keep polling on transient network blip
        }
      }, 5000);
    } catch {
      setVideoStatus(null);
      setVideoError("Lỗi kết nối khi gọi Gemini Omni Video API.");
    }
  }

  async function handleCopyPost() {
    const full = [headline.trim(), "", caption.trim(), "", hashtagsText.trim()]
      .filter(Boolean)
      .join("\n");
    if (!full) return;
    await navigator.clipboard.writeText(full);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleCopyPrompt(type: "image" | "video") {
    const text = type === "image" ? imagePrompt.trim() : videoPrompt.trim();
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopiedPromptType(type);
    setTimeout(() => setCopiedPromptType(null), 2000);
  }

  function handleRefillLocalPrompts() {
    if (sourceMode === "job" && !selectedJob) {
      setContentError("Vui lòng chọn một đơn hàng tuyển dụng ở cột trái.");
      return;
    }
    if (sourceMode === "custom" && !customTopic.trim()) {
      setContentError("Vui lòng nhập chủ đề bài đăng ở cột trái.");
      return;
    }
    const local = buildLocalMarketingContent(buildLocalRequest());
    setImagePrompt(local.imagePrompt);
    setVideoPrompt(local.videoPrompt);
    setStoryboard(local.storyboard);
    setImageError(null);
    setVideoError(null);
  }

  function handleLocalImageUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      setImageError("File ảnh quá lớn (tối đa 6MB).");
      return;
    }
    setImageError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setImageDataUrl(reader.result);
        setImageModelUsed(`Tải lên từ máy (${file.name})`);
      }
    };
    reader.readAsDataURL(file);
  }

  function handleLocalVideoUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) {
      setVideoError("File video quá lớn để xem trước (tối đa 50MB).");
      return;
    }
    setVideoError(null);
    const url = URL.createObjectURL(file);
    setVideoDataUrl(url);
    setVideoStatus("completed");
  }

  async function handlePublish() {
    setPublishing(true);
    setPublishError(null);
    setPublishResults(null);

    const hashtags = hashtagsText
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      const res = await fetch("/api/marketing/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          approved: approvedChecked,
          channels: selectedChannels,
          headline: headline.trim(),
          caption: caption.trim(),
          hashtags,
          language,
          jobOrderId: sourceMode === "job" ? selectedJob?.id ?? null : null,
          jobOrderCode:
            sourceMode === "job" ? selectedJob?.order_code ?? null : null,
          imageDataUrl: imageDataUrl ?? null,
          imagePublicUrl: imagePublicUrl.trim() || null,
          videoInteractionId: videoInteractionId ?? null,
        }),
      });

      const json = (await res.json()) as {
        ok: boolean;
        data?: { anySucceeded: boolean; results: ChannelPublishResult[] };
        error?: { message?: string };
      };

      if (json.data?.results) {
        setPublishResults(json.data.results);
      }

      if (!res.ok || !json.ok) {
        setPublishError(
          json.error?.message ?? "Đăng bài chưa thành công trên các kênh đã chọn."
        );
      } else {
        setLogs((prev) => [
          {
            id: `local-${Date.now()}`,
            title: `[Marketing] ${selectedJob ? `${selectedJob.order_code} · ` : ""}${headline.slice(0, 70)}`,
            description: caption.slice(0, 180),
            language,
            channels: selectedChannels,
            anySucceeded: true,
            approvedBy: "Bạn",
            createdAt: new Date().toISOString(),
          },
          ...prev,
        ]);
      }
    } catch {
      setPublishError("Lỗi kết nối khi gửi yêu cầu đăng bài.");
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Integration Status Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          {
            name: "Gemini AI (Content/Ảnh/Video)",
            ok: integrations.gemini,
            hint: integrations.gemini
              ? integrations.geminiUserKeyCount && integrations.geminiUserKeyCount > 0
                ? `Sẵn sàng · ${integrations.geminiUserKeyCount} key cá nhân`
                : "Sẵn sàng · key hệ thống"
              : "Chưa có key hợp lệ — vẫn tạo prompt Offline được",
          },
          {
            name: "n8n Social Webhook",
            ok: integrations.n8n,
            hint: integrations.n8n
              ? "Đã kết nối (/marketing-publish)"
              : "Chưa cấu hình n8n",
          },
          {
            name: "Facebook Page API",
            ok: integrations.facebook,
            hint: integrations.facebook
              ? "Đã kết nối trực tiếp"
              : "Dùng qua n8n hoặc thêm META_PAGE_ID",
          },
          {
            name: "Instagram Business API",
            ok: integrations.instagram,
            hint: integrations.instagram
              ? "Đã kết nối trực tiếp"
              : "Dùng qua n8n hoặc thêm META_IG_ID",
          },
        ].map((item) => (
          <div
            key={item.name}
            className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                {item.name}
              </span>
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                  item.ok ? "bg-teal-500" : "bg-amber-400"
                }`}
              />
            </div>
            <p className="mt-1 text-[11px] text-slate-500">{item.hint}</p>
          </div>
        ))}
      </div>

      {/* Main 2-column Studio */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Campaign Brief / Job Order Selector */}
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              1. Chọn nguồn nội dung
            </h2>
            <div className="inline-flex rounded-lg border border-slate-200 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setSourceMode("job")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  sourceMode === "job"
                    ? "bg-teal-600 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Job Orders
              </button>
              <button
                type="button"
                onClick={() => setSourceMode("custom")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  sourceMode === "custom"
                    ? "bg-teal-600 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Tự do
              </button>
            </div>
          </div>

          {sourceMode === "job" ? (
            <div className="space-y-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={jobSearch}
                  onChange={(e) => setJobSearch(e.target.value)}
                  placeholder="Tìm mã đơn (TBINDOG...), ngành, tỉnh..."
                  className="w-full rounded-lg border border-slate-200 py-2 pr-3 pl-8 text-xs text-slate-900 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                />
              </div>

              <div
                role="listbox"
                aria-label="Chọn đơn hàng tuyển dụng"
                className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/50 p-1.5"
              >
                {filteredJobs.length === 0 ? (
                  <p className="px-2 py-5 text-center text-[11px] text-slate-400">
                    Không tìm thấy đơn hàng phù hợp.
                  </p>
                ) : (
                  filteredJobs.map((job) => {
                    const active = job.id === selectedJobId;
                    return (
                      <button
                        key={job.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => setSelectedJobId(job.id)}
                        className={`block w-full rounded-md px-2.5 py-2 text-left text-[11px] transition ${
                          active
                            ? "bg-teal-600 text-white shadow-xs"
                            : "text-slate-700 hover:bg-white hover:shadow-2xs"
                        }`}
                      >
                        <span className="block font-mono text-[10px] font-semibold opacity-90">
                          {job.order_code}
                        </span>
                        <span className="mt-0.5 block truncate font-semibold">
                          {getJobLabel(job)}
                        </span>
                        <span
                          className={`mt-0.5 block text-[10px] ${
                            active ? "text-teal-50" : "text-slate-500"
                          }`}
                        >
                          {job.prefecture} · {job.headcount} người ·{" "}
                          {job.required_jlpt}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              {selectedJob && (
                <div className="rounded-lg border border-teal-100 bg-teal-50/60 p-3 text-[11px] text-slate-700">
                  <p className="font-semibold text-teal-900">
                    {selectedJob.order_code} — {getJobLabel(selectedJob)}
                  </p>
                  <p className="mt-1">
                    Tỉnh: <strong>{selectedJob.prefecture}</strong> · SL:{" "}
                    <strong>{selectedJob.headcount} người</strong> · Tiếng Nhật:{" "}
                    <strong>{selectedJob.required_jlpt}</strong>
                  </p>
                  <p className="mt-0.5 text-slate-600">
                    Lương: <strong>{formatSalaryHint(selectedJob.base_salary_jpy)}</strong>{" "}
                    · Nhà ở:{" "}
                    <strong>
                      {selectedJob.housing_support ? "Có hỗ trợ" : "Theo thỏa thuận"}
                    </strong>
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Chủ đề bài đăng Marketing
              </label>
              <textarea
                rows={4}
                value={customTopic}
                onChange={(e) => setCustomTopic(e.target.value)}
                placeholder="VD: Thông báo mở lớp luyện thi JFT-Basic miễn phí cho ứng viên Indonesia chuẩn bị phỏng vấn tháng 12..."
                className="w-full rounded-lg border border-slate-200 p-2.5 text-xs text-slate-900 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
              />
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Ngôn ngữ bài viết
              </label>
              <select
                value={language}
                onChange={(e) =>
                  setLanguage(e.target.value as "id" | "vi" | "ja")
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
              >
                <option value="id">Bahasa Indonesia (ID)</option>
                <option value="vi">Tiếng Việt (VI)</option>
                <option value="ja">日本語 (JA)</option>
              </select>
              <p className="mt-1 text-[11px] text-slate-500">
                Hiện chỉ tuyển ứng viên Indonesia — mặc định dùng Bahasa Indonesia (ID).
              </p>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Nền tảng
              </label>
              <select
                value={platform}
                onChange={(e) =>
                  setPlatform(
                    e.target.value as "facebook" | "instagram" | "tiktok"
                  )
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
              >
                <option value="facebook">Facebook Page</option>
                <option value="instagram">Instagram</option>
                <option value="tiktok">TikTok / Reels</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Giọng điệu truyền thông
            </label>
            <select
              value={tone}
              onChange={(e) =>
                setTone(
                  e.target.value as "friendly" | "urgent" | "professional"
                )
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
            >
              <option value="friendly">Thân thiện &amp; Tin cậy</option>
              <option value="urgent">Tuyển gấp / Nổi bật cơ hội</option>
              <option value="professional">Chuyên nghiệp / Trang trọng</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Ghi chú thêm (Hotline, WhatsApp, lịch phỏng vấn...)
            </label>
            <input
              type="text"
              value={extraNotes}
              maxLength={1500}
              onChange={(e) => setExtraNotes(e.target.value)}
              placeholder="VD: Hotline/Zalo 090..., phỏng vấn online tuần tới, inbox WhatsApp..."
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
            />
            <p className="mt-1 flex items-center justify-between gap-2 text-[10px] text-slate-500">
              <span>Số điện thoại / hotline / WhatsApp / Zalo được giữ nguyên trong bài viết và prompt ảnh.</span>
              <span className="shrink-0 font-mono">{extraNotes.length}/1500</span>
            </p>
          </div>

          {contentError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {contentError}
            </div>
          )}

          <div className="space-y-2">
            <button
              type="button"
              disabled={!canGenerate || generatingContent || generatingQuick}
              onClick={() => void requestContent(false)}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-teal-700 disabled:opacity-50"
            >
              {generatingContent ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Gemini đang viết bài &amp; kịch bản...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  Tạo Content + Prompt bằng Gemini AI
                </>
              )}
            </button>

            <button
              type="button"
              disabled={!canGenerate || generatingContent || generatingQuick}
              onClick={() => void requestContent(true)}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50/60 px-4 py-2.5 text-xs font-semibold text-teal-800 transition hover:bg-teal-100 disabled:opacity-50"
            >
              {generatingQuick ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Đang tạo nhanh Offline...
                </>
              ) : (
                <>
                  <Zap className="h-3.5 w-3.5" />
                  Tạo nhanh Offline (không cần AI)
                </>
              )}
            </button>
          </div>

          <p className="text-[11px] leading-relaxed text-slate-500">
            <strong className="text-slate-700">Tạo nhanh Offline</strong> luôn trả về đủ bài viết + prompt ảnh + prompt video + storyboard từ dữ liệu đơn hàng, kể cả khi Gemini hết quota hoặc lỗi key.
          </p>

          {contentMeta?.isFallback && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
              <p className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                Đã tạo bằng mẫu dự phòng Offline
              </p>
              <p className="mt-1 leading-relaxed">
                Gemini chưa phản hồi được
                {contentMeta.fallbackReason ? `: ${contentMeta.fallbackReason}` : "."}{" "}
                Nội dung và prompt bên phải vẫn dùng được ngay.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={generatingContent || generatingQuick}
                  onClick={() => void requestContent(false)}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-1 font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                >
                  <RefreshCw className="h-3 w-3" />
                  Thử lại Gemini
                </button>
                <a
                  href="/settings"
                  className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-1 font-medium text-amber-900 hover:bg-amber-100"
                >
                  <Settings className="h-3 w-3" />
                  Cài key AI
                </a>
              </div>
            </div>
          )}
        </section>

        {/* Right: 3-Tab Creative Studio + Approval Publish Bar */}
        <section className="space-y-4 lg:col-span-8">
          <div className="rounded-2xl border border-slate-200 bg-white shadow-2xs">
            {/* Tabs */}
            <div className="flex border-b border-slate-200 px-4 pt-3">
              {[
                { key: "content", label: "Nội dung (Content)", icon: FileText },
                { key: "image", label: "Tạo Ảnh AI", icon: ImageIcon },
                { key: "video", label: "Tạo Video AI", icon: Video },
              ].map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.key;
                const ready =
                  tab.key === "image"
                    ? Boolean(imagePrompt.trim())
                    : tab.key === "video"
                      ? Boolean(videoPrompt.trim())
                      : Boolean(caption.trim());
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() =>
                      setActiveTab(tab.key as "content" | "image" | "video")
                    }
                    className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
                      active
                        ? "border-teal-600 text-teal-700"
                        : "border-transparent text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {tab.label}
                    {ready && (
                      <span
                        aria-label="Đã có nội dung"
                        title="Đã có nội dung"
                        className={`ml-0.5 h-1.5 w-1.5 rounded-full ${
                          active ? "bg-teal-600" : "bg-teal-400"
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Tab Body */}
            <div className="p-5">
              {activeTab === "content" && (
                <div className="space-y-4">
                  {contentMeta && (
                    <div
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11px] ${
                        contentMeta.isFallback
                          ? "border-amber-200 bg-amber-50 text-amber-900"
                          : "border-teal-100 bg-teal-50/60 text-teal-800"
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        {contentMeta.isFallback ? (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        )}
                        {contentMeta.isFallback
                          ? "Đã tạo bằng mẫu dự phòng Offline (Gemini chưa phản hồi) — vẫn đủ prompt ảnh/video, hãy kiểm duyệt trước khi đăng."
                          : contentMeta.model === LOCAL_QUICK_MODEL
                            ? "Đã tạo nhanh Offline từ dữ liệu đơn hàng (không gọi AI)."
                            : `Đã tạo bằng AI (${contentMeta.model}).`}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setActiveTab("image")}
                          className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          {imagePrompt.trim() ? "Prompt ảnh ✓" : "Prompt ảnh"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveTab("video")}
                          className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          {videoPrompt.trim() ? "Prompt video ✓" : "Prompt video"}
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                      <Globe className="h-3.5 w-3.5 text-teal-600" />
                      Biên tập nội dung bài đăng trước khi duyệt
                    </span>
                    <button
                      type="button"
                      disabled={!caption.trim()}
                      onClick={handleCopyPost}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      {copied ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-teal-600" />
                          Đã copy
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copy bài viết
                        </>
                      )}
                    </button>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Tiêu đề (Headline)
                    </label>
                    <input
                      type="text"
                      value={headline}
                      onChange={(e) => {
                        setHeadline(e.target.value);
                        setApprovedChecked(false);
                      }}
                      placeholder="Bấm 'Tạo Content' hoặc 'Tạo nhanh Offline' ở cột trái, hoặc tự nhập tiêu đề..."
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-900 focus:border-teal-500 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Nội dung bài đăng (Caption)
                    </label>
                    <textarea
                      rows={8}
                      value={caption}
                      onChange={(e) => {
                        setCaption(e.target.value);
                        setApprovedChecked(false);
                      }}
                      placeholder="Nội dung bài đăng bằng Bahasa Indonesia / Tiếng Việt / Tiếng Nhật sẽ hiện tại đây..."
                      className="w-full rounded-lg border border-slate-200 p-3 text-xs leading-relaxed text-slate-900 focus:border-teal-500 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Hashtags
                    </label>
                    <input
                      type="text"
                      value={hashtagsText}
                      onChange={(e) => setHashtagsText(e.target.value)}
                      placeholder="#TokuteiGinou #KerjaDiJepang #LowonganJepang"
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-teal-700 focus:border-teal-500 focus:outline-none"
                    />
                  </div>

                  {vietnameseSummary && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
                      <p className="text-[11px] font-semibold text-amber-900">
                        Bản tóm tắt Tiếng Việt cho nhân sự kiểm duyệt:
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-amber-950/90">
                        {vietnameseSummary}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {activeTab === "image" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <label className="block text-xs font-medium text-slate-700">
                          Prompt tạo ảnh (Gemini Nano Banana 2.1){" "}
                          <span className="font-mono text-[10px] font-normal text-slate-400">
                            {imagePrompt.length}/1500
                          </span>
                        </label>
                        <button
                          type="button"
                          onClick={handleRefillLocalPrompts}
                          className="text-[10px] font-semibold text-teal-700 hover:underline"
                        >
                          Tạo lại prompt Offline từ đơn hàng
                        </button>
                      </div>
                      <textarea
                        rows={3}
                        maxLength={1500}
                        value={imagePrompt}
                        onChange={(e) => setImagePrompt(e.target.value)}
                        placeholder="Mô tả ảnh tuyển dụng (tự điền khi bấm Tạo Content hoặc Tạo nhanh Offline ở cột trái)..."
                        className="w-full rounded-lg border border-slate-200 p-2.5 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
                      />
                    </div>
                    <div className="space-y-2.5">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">
                          Tỉ lệ khung hình
                        </label>
                        <select
                          value={imageAspectRatio}
                          onChange={(e) =>
                            setImageAspectRatio(
                              e.target.value as "1:1" | "4:5" | "9:16" | "16:9"
                            )
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900"
                        >
                          <option value="1:1">1:1 (Vuông FB / IG)</option>
                          <option value="4:5">4:5 (Dọc Feed FB / IG)</option>
                          <option value="9:16">9:16 (Reels / TikTok)</option>
                          <option value="16:9">16:9 (Ngang Banner)</option>
                        </select>
                      </div>
                      <button
                        type="button"
                        disabled={!canGenerate || generatingImage}
                        onClick={handleGenerateImage}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-teal-600 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                      >
                        {generatingImage ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Đang vẽ ảnh...
                          </>
                        ) : (
                          <>
                            <ImageIcon className="h-3.5 w-3.5" />
                            Tạo Ảnh AI
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Quick Google AI Subscription Helper Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-600">
                    <span>
                      Dùng gói <strong>Google AI cá nhân</strong> (không tốn phí API):
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!imagePrompt.trim()}
                        onClick={() => void handleCopyPrompt("image")}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                      >
                        {copiedPromptType === "image" ? (
                          <>
                            <Check className="h-3 w-3 text-teal-600" />
                            Đã copy Prompt
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            Copy Prompt
                          </>
                        )}
                      </button>
                      <a
                        href="https://gemini.google.com"
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-teal-700 hover:bg-teal-50"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Mở Gemini Web
                      </a>
                      <label className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 font-medium text-white hover:bg-slate-800">
                        <Upload className="h-3 w-3" />
                        Tải ảnh từ máy
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleLocalImageUpload}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>

                  {imageError && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                      {imageError}
                    </div>
                  )}

                  {imageDataUrl ? (
                    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-slate-600">
                          Ảnh đã tạo ({imageModelUsed ?? "gemini-nano-banana-2.1"})
                        </span>
                        <a
                          href={imageDataUrl}
                          download={`marketing-${selectedJob?.order_code ?? "poster"}.png`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Tải ảnh PNG
                        </a>
                      </div>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={imageDataUrl}
                        alt="Ảnh Marketing tạo bởi Gemini"
                        className="mx-auto max-h-[420px] rounded-lg border border-slate-200 object-contain shadow-xs"
                      />
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/70 py-12 text-center">
                      <ImageIcon className="h-8 w-8 text-slate-300" />
                      <p className="mt-2 text-xs font-medium text-slate-600">
                        Chưa có ảnh nào được tạo
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        Bấm &quot;Tạo Content&quot; hoặc &quot;Tạo nhanh Offline&quot; để
                        tự điền prompt ảnh theo đơn hàng, sau đó nhấn &quot;Tạo Ảnh AI&quot;.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {activeTab === "video" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <label className="block text-xs font-medium text-slate-700">
                          Prompt tạo Video (Gemini Omni 1.2 Flash){" "}
                          <span className="font-mono text-[10px] font-normal text-slate-400">
                            {videoPrompt.length}/1500
                          </span>
                        </label>
                        <button
                          type="button"
                          onClick={handleRefillLocalPrompts}
                          className="text-[10px] font-semibold text-teal-700 hover:underline"
                        >
                          Tạo lại prompt Offline từ đơn hàng
                        </button>
                      </div>
                      <textarea
                        rows={3}
                        maxLength={1500}
                        value={videoPrompt}
                        onChange={(e) => setVideoPrompt(e.target.value)}
                        placeholder="Mô tả cảnh quay video tuyển dụng 8-10 giây..."
                        className="w-full rounded-lg border border-slate-200 p-2.5 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
                      />
                    </div>
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">
                            Tỉ lệ
                          </label>
                          <select
                            value={videoAspectRatio}
                            onChange={(e) =>
                              setVideoAspectRatio(
                                e.target.value as "9:16" | "16:9"
                              )
                            }
                            className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                          >
                            <option value="9:16">9:16 Dọc</option>
                            <option value="16:9">16:9 Ngang</option>
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-700">
                            Thời lượng
                          </label>
                          <select
                            value={videoDuration}
                            onChange={(e) =>
                              setVideoDuration(Number(e.target.value))
                            }
                            className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                          >
                            <option value={5}>5 giây</option>
                            <option value={8}>8 giây</option>
                            <option value={10}>10 giây</option>
                          </select>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={
                          !canGenerate ||
                          videoStatus === "starting" ||
                          videoStatus === "in_progress"
                        }
                        onClick={handleStartVideo}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-teal-600 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                      >
                        {videoStatus === "starting" ||
                        videoStatus === "in_progress" ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Đang render video...
                          </>
                        ) : (
                          <>
                            <Video className="h-3.5 w-3.5" />
                            Tạo Video AI
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Quick Google Flow / Veo Helper Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-600">
                    <span>
                      Dùng gói <strong>Google AI / Flow (Veo)</strong> cá nhân:
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!videoPrompt.trim()}
                        onClick={() => void handleCopyPrompt("video")}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                      >
                        {copiedPromptType === "video" ? (
                          <>
                            <Check className="h-3 w-3 text-teal-600" />
                            Đã copy Prompt
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            Copy Prompt
                          </>
                        )}
                      </button>
                      <a
                        href="https://labs.google/fx/tools/flow"
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-teal-700 hover:bg-teal-50"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Mở Google Flow
                      </a>
                      <label className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 font-medium text-white hover:bg-slate-800">
                        <Upload className="h-3 w-3" />
                        Tải video từ máy
                        <input
                          type="file"
                          accept="video/*"
                          onChange={handleLocalVideoUpload}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>

                  {videoError && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                      {videoError}
                    </div>
                  )}

                  {videoStatus === "in_progress" && (
                    <div className="flex items-center gap-2 rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs text-teal-800">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>
                        Gemini Omni 1.2 Flash đang dựng video nền (mất khoảng
                        30–90 giây). Trang sẽ tự động cập nhật khi hoàn tất...
                      </span>
                    </div>
                  )}

                  {videoDataUrl && (
                    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-slate-600">
                          Video hoàn tất (720p · {videoAspectRatio})
                        </span>
                        <a
                          href={videoDataUrl}
                          download={`marketing-${selectedJob?.order_code ?? "video"}.mp4`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Tải Video MP4
                        </a>
                      </div>
                      <video
                        controls
                        src={videoDataUrl}
                        className="mx-auto max-h-[420px] rounded-lg border border-slate-200 bg-black"
                      />
                    </div>
                  )}

                  {storyboard.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-slate-800">
                        Kịch bản phân cảnh (Storyboard gợi ý)
                      </p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {storyboard.map((scene, idx) => (
                          <div
                            key={`${scene.second}-${idx}`}
                            className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs"
                          >
                            <span className="rounded bg-teal-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-teal-800">
                              {scene.second}
                            </span>
                            <p className="mt-1.5 font-medium text-slate-800">
                              {scene.visual}
                            </p>
                            {scene.voiceover && (
                              <p className="mt-1 text-[11px] text-slate-500 italic">
                                &ldquo;{scene.voiceover}&rdquo;
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Approval-First Publishing Panel */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-teal-600" />
              <h2 className="text-sm font-semibold text-slate-900">
                2. Phê duyệt &amp; Đăng bài lên Mạng Xã Hội (Approval-First)
              </h2>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              {[
                {
                  id: "n8n" as const,
                  label: "Webhook n8n (Đa kênh FB / IG / TikTok / Zalo)",
                  ready: integrations.n8n,
                },
                {
                  id: "facebook" as const,
                  label: "Facebook Page (Meta API)",
                  ready: integrations.facebook,
                },
                {
                  id: "instagram" as const,
                  label: "Instagram Business (Meta API)",
                  ready: integrations.instagram,
                },
              ].map((ch) => {
                const checked = selectedChannels.includes(ch.id);
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => toggleChannel(ch.id)}
                    className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                      checked
                        ? "border-teal-600 bg-teal-50 text-teal-800"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        ch.ready ? "bg-teal-500" : "bg-amber-400"
                      }`}
                    />
                    {ch.label}
                  </button>
                );
              })}
            </div>

            {(selectedChannels.includes("facebook") ||
              selectedChannels.includes("instagram")) && (
              <div className="mt-3">
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  URL ảnh công khai HTTPS (tùy chọn cho Facebook, bắt buộc nếu
                  đăng thẳng Instagram API)
                </label>
                <input
                  type="url"
                  value={imagePublicUrl}
                  onChange={(e) => setImagePublicUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
                />
              </div>
            )}

            <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <label className="inline-flex cursor-pointer items-start gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={approvedChecked}
                  onChange={(e) => setApprovedChecked(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                />
                <span>
                  Tôi xác nhận đã kiểm duyệt nội dung (đúng đơn hàng, không cam
                  kết visa/lương sai sự thật) và phê duyệt đăng bài.
                </span>
              </label>

              <button
                type="button"
                disabled={
                  !canPublish ||
                  !approvedChecked ||
                  publishing ||
                  !headline.trim() ||
                  !caption.trim() ||
                  selectedChannels.length === 0
                }
                onClick={handlePublish}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-40"
              >
                {publishing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Đang đăng bài...
                  </>
                ) : (
                  <>
                    <Send className="h-3.5 w-3.5" />
                    Duyệt &amp; Đăng bài
                  </>
                )}
              </button>
            </div>

            {!canPublish && (
              <p className="mt-2 text-[11px] text-amber-700">
                Chỉ tài khoản ADMIN hoặc SUPER_ADMIN mới có quyền phê duyệt đăng
                bài lên mạng xã hội.
              </p>
            )}

            {publishError && (
              <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {publishError}
              </div>
            )}

            {publishResults && (
              <div className="mt-3 space-y-2">
                {publishResults.map((r) => (
                  <div
                    key={r.channel}
                    className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                      r.ok
                        ? "border-teal-200 bg-teal-50 text-teal-900"
                        : "border-amber-200 bg-amber-50 text-amber-900"
                    }`}
                  >
                    {r.ok ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" />
                    ) : (
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    )}
                    <div>
                      <span className="font-semibold uppercase">
                        {r.channel}:
                      </span>{" "}
                      {r.message}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Recent Marketing Publish History */}
      {logs.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <h3 className="text-sm font-semibold text-slate-900">
            Lịch sử bài đăng Marketing gần đây
          </h3>
          <div className="mt-3 divide-y divide-slate-100">
            {logs.map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-1 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="font-semibold text-slate-800">{item.title}</p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Ngôn ngữ: {item.language.toUpperCase()} · Kênh:{" "}
                    {item.channels.join(", ").toUpperCase()} · Duyệt bởi:{" "}
                    {item.approvedBy}
                  </p>
                </div>
                <span
                  className={`inline-flex w-fit rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                    item.anySucceeded
                      ? "bg-teal-50 text-teal-700"
                      : "bg-amber-50 text-amber-700"
                  }`}
                >
                  {item.anySucceeded ? "Đã gửi / Đã đăng" : "Chưa gửi được"}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
