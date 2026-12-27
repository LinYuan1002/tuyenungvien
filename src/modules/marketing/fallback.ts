import {
  formatJobLanguageRequirement,
  type GeneratedMarketingContent,
  type MarketingContentRequest,
  type MarketingJobContext,
  type MarketingLanguage,
  type StoryboardScene,
} from "./prompts.ts";

export const LOCAL_FALLBACK_MODEL = "local-fallback";
export const LOCAL_QUICK_MODEL = "local-quick";

type GenderKey = "any" | "male" | "female";

const GENDER_LABELS: Record<MarketingLanguage, Record<GenderKey, string>> = {
  id: { any: "Pria & Wanita", male: "Pria", female: "Wanita" },
  vi: { any: "Nam & Nữ", male: "Nam", female: "Nữ" },
  ja: { any: "男女不問", male: "男性", female: "女性" },
};

function resolveGender(raw?: "any" | "male" | "female"): GenderKey {
  return raw === "male" || raw === "female" ? raw : "any";
}

export function sanitizeLocalHashtags(raw: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const token = item
      .trim()
      .replace(/^#+/, "")
      .replace(/[^\p{L}\p{N}_]/gu, "");
    if (!token) continue;
    const tag = `#${token}`.slice(0, 60);
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= 10) break;
  }
  return out;
}

function oneLine(raw: string | null | undefined, max = 160): string {
  return (raw ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function buildHashtag(raw: string | null | undefined): string | null {
  const token = (raw ?? "")
    .trim()
    .replace(/^#+/, "")
    .replace(/[^\p{L}\p{N}_]/gu, "");
  return token ? `#${token}` : null;
}

function salaryAmount(jpy?: number | null): number | null {
  return typeof jpy === "number" && Number.isFinite(jpy) && jpy > 0
    ? Math.round(jpy)
    : null;
}

function formatSalary(amount: number, language: MarketingLanguage): string {
  const base = `¥${amount.toLocaleString("en-US")}`;
  if (language === "id") return `${base}/bulan`;
  if (language === "ja") return `月給${base}`;
  return `${base}/tháng`;
}

function formatDeadline(raw?: string | null): string | null {
  if (!raw?.trim()) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw.trim();
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${date.getFullYear()}`;
}

function localizeLanguageRequirement(
  language: MarketingLanguage,
  job: MarketingJobContext
): string {
  if (job.required_jlpt === "JFT-Basic") return "JFT-Basic";
  if (language === "ja") {
    return job.accept_jft_basic
      ? `${job.required_jlpt} または JFT-Basic`
      : job.required_jlpt;
  }
  if (language === "id") {
    return job.accept_jft_basic
      ? `${job.required_jlpt} atau JFT-Basic`
      : job.required_jlpt;
  }
  return formatJobLanguageRequirement(job);
}

function quoteText(raw: string): string {
  return raw.replace(/\s+/g, " ").replace(/"/g, "'").trim();
}

const MAX_MARKETING_PROMPT_CHARS = 1480;

function clampPromptText(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length <= MAX_MARKETING_PROMPT_CHARS) return trimmed;
  return `${trimmed.slice(0, MAX_MARKETING_PROMPT_CHARS - 3).trimEnd()}...`;
}

interface LocalizedCopy {
  headline: string;
  caption: string;
  callToAction: string;
  hashtags: string[];
  vietnameseSummary: string;
  budgetSummaryLine: string;
}

function buildLocalizedCopy(
  req: MarketingContentRequest,
  signature?: string | null
): LocalizedCopy {
  const job = req.jobOrder;
  const lang = req.language;
  const notes = req.extraNotes?.trim() ?? "";
  const sig = signature?.trim() ?? "";
  const extraLine = [notes, sig].filter(Boolean).join("\n");

  if (!job) {
    const topic = (req.customTopic?.trim() || "Thông tin tuyển dụng mới").slice(0, 1500);
    const topicShort = oneLine(topic, 90);

    if (lang === "id") {
      const cta =
        "Kirim pesan (DM/WhatsApp) ke tim rekrutmen kami untuk konsultasi gratis dan info lengkap!";
      const headline = `Info Terbaru: ${topicShort}`;
      const caption = [
        "📢 Informasi terbaru dari tim rekrutmen kami:",
        "",
        topic,
        "",
        "Tim kami siap menjelaskan detail program, persyaratan, dan tahapan pendaftaran secara transparan.",
        "",
        `💬 ${cta}`,
        ...(extraLine ? ["", `📌 ${extraLine}`] : []),
      ].join("\n");
      return {
        headline,
        caption,
        callToAction: cta,
        hashtags: sanitizeLocalHashtags([
          "#InfoLowongan",
          "#KerjaDiJepang",
          "#TokuteiGinou",
          "#LowonganKerja",
          "#RecruitmentOS",
          "#LowonganJepang",
        ]),
        vietnameseSummary: `Bài đăng tự do bằng tiếng Indonesia: "${topicShort}". CTA: ${cta}`,
        budgetSummaryLine: `Info terbaru: ${topicShort}`,
      };
    }

    if (lang === "ja") {
      const cta =
        "ご質問・ご応募はDMまたはWhatsAppまでお気軽にご連絡ください！";
      const headline = `お知らせ：${topicShort}`;
      const caption = [
        "📢 採用担当からのお知らせです。",
        "",
        topic,
        "",
        "制度や応募条件、手続きの流れについて、担当スタッフが分かりやすくご説明いたします。",
        "",
        `💬 ${cta}`,
        ...(extraLine ? ["", `📌 ${extraLine}`] : []),
      ].join("\n");
      return {
        headline,
        caption,
        callToAction: cta,
        hashtags: sanitizeLocalHashtags([
          "#お知らせ",
          "#日本就職",
          "#特定技能",
          "#求人情報",
          "#外国人採用",
          "#RecruitmentOS",
        ]),
        vietnameseSummary: `Bài đăng tự do bằng tiếng Nhật: "${topicShort}". CTA: ${cta}`,
        budgetSummaryLine: `お知らせ：${topicShort}`,
      };
    }

    const cta =
      "Nhắn tin ngay cho tư vấn viên để được giải đáp miễn phí và nhận thông tin chi tiết!";
    const headline = `Thông tin mới: ${topicShort}`;
    const caption = [
      "📢 Thông tin mới từ đội ngũ tuyển dụng:",
      "",
      topic,
      "",
      "Đội ngũ tư vấn sẵn sàng giải thích rõ chương trình, điều kiện tham gia và quy trình hồ sơ minh bạch.",
      "",
      `💬 ${cta}`,
      ...(extraLine ? ["", `📌 ${extraLine}`] : []),
    ].join("\n");
    return {
      headline,
      caption,
      callToAction: cta,
      hashtags: sanitizeLocalHashtags([
        "#ThongTinTuyenDung",
        "#ViecLamNhatBan",
        "#TokuteiGinou",
        "#TuyenDung",
        "#XuatKhauLaoDong",
        "#RecruitmentOS",
      ]),
      vietnameseSummary: `Bài đăng tự do: "${topicShort}". CTA: ${cta}`,
      budgetSummaryLine: `Thông tin mới: ${topicShort}`,
    };
  }

  const sector = job.sub_sector?.trim() || job.title;
  const location = `${job.prefecture}${job.city ? `, ${job.city}` : ""}`;
  const genderKey = resolveGender(job.preferred_gender);
  const gender = GENDER_LABELS[lang][genderKey];
  const genderVi = GENDER_LABELS.vi[genderKey];
  const langReq = localizeLanguageRequirement(lang, job);
  const langReqVi = formatJobLanguageRequirement(job);
  const headcount =
    Number.isFinite(job.headcount) && job.headcount > 0
      ? Math.round(job.headcount)
      : 1;
  const salaryNum = salaryAmount(job.base_salary_jpy);
  const salaryText = salaryNum !== null ? formatSalary(salaryNum, lang) : null;
  const salaryAmountText =
    salaryNum !== null ? `¥${salaryNum.toLocaleString("en-US")}` : null;
  const deadline = formatDeadline(job.deadline_at);
  const urgent = req.tone === "urgent";
  const professional = req.tone === "professional";

  let headline: string;
  let caption: string;
  let cta: string;
  let hashtags: string[];

  if (lang === "id") {
    headline = urgent
      ? `SEGERA! Lowongan ${sector} di ${job.prefecture} — ${headcount} orang`
      : professional
        ? `Lowongan Kerja ${sector} di ${job.prefecture}, Jepang (${headcount} orang)`
        : `Lowongan ${sector} di ${job.prefecture}, Jepang — ${headcount} orang`;
    cta =
      "Kirim pesan (DM/WhatsApp) ke tim rekrutmen kami untuk konsultasi gratis dan info selengkapnya!";
    const hook = urgent
      ? "🔥 SEGERA DIBUKA! Kesempatan kerja resmi di Jepang untuk posisi berikut:"
      : professional
        ? "PT Recruitment OS membuka kesempatan kerja resmi di Jepang:"
        : "✨ Kabar baik! Lowongan kerja resmi di Jepang sedang dibuka:";
    const bullets = [
      `🆔 Kode Lowongan: ${job.order_code}`,
      `🏢 Bidang: ${sector}`,
      `📍 Lokasi: ${location}, Jepang`,
      `👥 Kuota: ${headcount} orang`,
      `🚻 Gender: ${gender}`,
      `🗣️ Bahasa Jepang: ${langReq}`,
      ...(salaryText ? [`💰 Gaji pokok: ${salaryText}`] : []),
      `🏠 Tempat tinggal: ${
        job.housing_support
          ? "Tersedia bantuan tempat tinggal / dormitori"
          : "Sesuai kesepakatan perusahaan"
      }`,
      ...(deadline ? [`📅 Batas pendaftaran: ${deadline}`] : []),
    ];
    caption = [
      hook,
      "",
      bullets.join("\n"),
      "",
      salaryText
        ? "Proses pendampingan dokumen dan persiapan keberangkatan dibantu oleh tim kami."
        : "Detail gaji dan tunjangan akan dijelaskan secara transparan oleh tim kami sesuai ketentuan perusahaan.",
      "",
      `💬 ${cta}`,
      ...(extraLine ? ["", `📌 ${extraLine}`] : []),
    ].join("\n");
    hashtags = sanitizeLocalHashtags([
      "#TokuteiGinou",
      "#KerjaDiJepang",
      "#LowonganJepang",
      "#LowonganKerjaJepang",
      buildHashtag(sector) ?? "#LokerJepang",
      buildHashtag(job.prefecture) ?? "#JP",
    ]);
  } else if (lang === "ja") {
    headline = urgent
      ? `【急募】${job.prefecture} ${sector} 特定技能求人 ${headcount}名`
      : `【${job.prefecture}】${sector} 特定技能求人 ${headcount}名募集`;
    cta = "ご質問・ご応募はDMまたはWhatsAppまでお気軽にご連絡ください！";
    const hook = urgent
      ? "🔥 急募！日本での就労チャンスのお知らせです："
      : professional
        ? "採用情報のご案内です。以下の条件で募集しております："
        : "✨ 日本でのお仕事募集のお知らせです：";
    const bullets = [
      `🆔 求人コード：${job.order_code}`,
      `🏢 職種：${sector}`,
      `📍 勤務地：${location}（日本）`,
      `👥 募集人数：${headcount}名`,
      `🚻 性別：${gender}`,
      `🗣️ 日本語レベル：${langReq}`,
      ...(salaryText ? [`💰 給与：${salaryText}`] : []),
      `🏠 住居：${
        job.housing_support ? "寮・住居サポートあり" : "会社規定による"
      }`,
      ...(deadline ? [`📅 応募締切：${deadline}`] : []),
    ];
    caption = [
      hook,
      "",
      bullets.join("\n"),
      "",
      salaryText
        ? "書類準備から来日前のサポートまで、担当スタッフが丁寧にご案内します。"
        : "給与・手当の詳細は、会社規定に基づき担当スタッフより丁寧にご案内いたします。",
      "",
      `💬 ${cta}`,
      ...(extraLine ? ["", `📌 ${extraLine}`] : []),
    ].join("\n");
    hashtags = sanitizeLocalHashtags([
      "#特定技能",
      "#日本就職",
      "#求人募集",
      "#外国人採用",
      buildHashtag(sector) ?? "#求人",
      buildHashtag(job.prefecture) ?? "#日本",
    ]);
  } else {
    headline = urgent
      ? `TUYỂN GẤP: ${sector} tại ${job.prefecture} — ${headcount} suất`
      : professional
        ? `Tuyển dụng ${sector} tại ${job.prefecture}, Nhật Bản (${headcount} suất)`
        : `${sector} tại ${job.prefecture}, Nhật Bản — tuyển ${headcount} ứng viên`;
    cta =
      "Nhắn tin ngay cho tư vấn viên để được giải đáp miễn phí và nhận thông tin chi tiết!";
    const hook = urgent
      ? "🔥 TUYỂN GẤP! Cơ hội làm việc chính thức tại Nhật Bản:"
      : professional
        ? "Công ty tuyển dụng thông báo cơ hội việc làm tại Nhật Bản:"
        : "✨ Cơ hội việc làm hấp dẫn tại Nhật Bản đang mở:";
    const bullets = [
      `🆔 Mã đơn hàng: ${job.order_code}`,
      `🏢 Ngành nghề: ${sector}`,
      `📍 Địa điểm: ${location}, Nhật Bản`,
      `👥 Số lượng: ${headcount} người`,
      `🚻 Giới tính: ${gender}`,
      `🗣️ Tiếng Nhật: ${langReq}`,
      ...(salaryText ? [`💰 Lương cơ bản: ${salaryText}`] : []),
      `🏠 Nhà ở: ${
        job.housing_support
          ? "Có hỗ trợ nhà ở / ký túc xá"
          : "Theo thỏa thuận doanh nghiệp"
      }`,
      ...(deadline ? [`📅 Hạn nộp hồ sơ: ${deadline}`] : []),
    ];
    caption = [
      hook,
      "",
      bullets.join("\n"),
      "",
      salaryText
        ? "Đội ngũ tư vấn hỗ trợ chuẩn bị hồ sơ và hướng dẫn phỏng vấn miễn phí."
        : "Chi tiết mức lương và phúc lợi sẽ được tư vấn viên thông báo minh bạch theo đúng thông báo của doanh nghiệp.",
      "",
      `💬 ${cta}`,
      ...(extraLine ? ["", `📌 ${extraLine}`] : []),
    ].join("\n");
    hashtags = sanitizeLocalHashtags([
      "#TokuteiGinou",
      "#ViecLamNhatBan",
      "#TuyenDungNhatBan",
      "#XuatKhauLaoDong",
      buildHashtag(sector) ?? "#ViecLam",
      buildHashtag(job.prefecture) ?? "#NhatBan",
    ]);
  }

  const summaryParts = [
    `Đơn hàng ${job.order_code}: tuyển ${headcount} vị trí ${sector} tại ${location}, Nhật Bản`,
    `giới tính ${genderVi}`,
    `yêu cầu tiếng Nhật ${langReqVi}`,
  ];
  if (salaryNum !== null) {
    summaryParts.push(`lương cơ bản ${formatSalary(salaryNum, "vi")}`);
  }
  if (deadline) summaryParts.push(`hạn nộp ${deadline}`);
  if (notes) summaryParts.push(`ghi chú: ${oneLine(notes, 180)}`);

  const locationShort = location;
  const budgetSummaryLine = [
    `${sector} · ${locationShort}`,
    `${headcount} ${lang === "ja" ? "名" : lang === "id" ? "orang" : "người"}`,
    gender,
    langReq,
    salaryAmountText ? formatSalary(salaryNum!, lang) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return {
    headline,
    caption,
    callToAction: cta,
    hashtags,
    vietnameseSummary: `${summaryParts.join("; ")}.`,
    budgetSummaryLine,
  };
}

function buildOverlayLines(
  req: MarketingContentRequest,
  copy: LocalizedCopy
): string[] {
  const lang = req.language;
  const job = req.jobOrder;

  if (!job) {
    return [
      `Headline: "${quoteText(copy.headline)}"`,
      `Subtitle: "${quoteText(oneLine(req.customTopic ?? "", 120))}"`,
      `Call to action: "${quoteText(copy.callToAction)}"`,
    ];
  }

  const sector = job.sub_sector?.trim() || job.title;
  const location = `${job.prefecture}${job.city ? `, ${job.city}` : ""}`;
  const gender = GENDER_LABELS[lang][resolveGender(job.preferred_gender)];
  const langReq = localizeLanguageRequirement(lang, job);
  const headcount =
    Number.isFinite(job.headcount) && job.headcount > 0
      ? Math.round(job.headcount)
      : 1;
  const salaryNum = salaryAmount(job.base_salary_jpy);
  const salaryText = salaryNum !== null ? formatSalary(salaryNum, lang) : null;
  const deadline = formatDeadline(job.deadline_at);
  const notes = oneLine(req.extraNotes, 120);

  const lines: string[] = [
    `Order badge: "${quoteText(job.order_code)}"`,
    `Headline: "${quoteText(copy.headline)}"`,
  ];

  if (lang === "id") {
    lines.push(
      `Sector: "Bidang: ${quoteText(sector)}"`,
      `Location: "Lokasi: ${quoteText(location)}, Jepang"`,
      `Headcount & gender: "Kuota: ${headcount} orang · ${quoteText(gender)}"`,
      `Japanese level: "Bahasa Jepang: ${quoteText(langReq)}"`
    );
    if (salaryText) lines.push(`Salary: "Gaji pokok: ${quoteText(salaryText)}"`);
    if (deadline) lines.push(`Deadline: "Batas pendaftaran: ${deadline}"`);
    lines.push('Call to action: "Konsultasi gratis via DM/WhatsApp"');
  } else if (lang === "ja") {
    lines.push(
      `Sector: "職種：${quoteText(sector)}"`,
      `Location: "勤務地：${quoteText(location)}（日本）"`,
      `Headcount & gender: "募集人数：${headcount}名・${quoteText(gender)}"`,
      `Japanese level: "日本語：${quoteText(langReq)}"`
    );
    if (salaryText) lines.push(`Salary: "給与：${quoteText(salaryText)}"`);
    if (deadline) lines.push(`Deadline: "応募締切：${deadline}"`);
    lines.push('Call to action: "DM・WhatsAppにてお気軽にご相談ください"');
  } else {
    lines.push(
      `Sector: "Ngành nghề: ${quoteText(sector)}"`,
      `Location: "Địa điểm: ${quoteText(location)}, Nhật Bản"`,
      `Headcount & gender: "Số lượng: ${headcount} người · ${quoteText(gender)}"`,
      `Japanese level: "Tiếng Nhật: ${quoteText(langReq)}"`
    );
    if (salaryText) lines.push(`Salary: "Lương cơ bản: ${quoteText(salaryText)}"`);
    if (deadline) lines.push(`Deadline: "Hạn nộp hồ sơ: ${deadline}"`);
    lines.push('Call to action: "Tư vấn miễn phí qua tin nhắn"');
  }

  if (notes) {
    lines.push(`Footer contact note: "${quoteText(notes)}"`);
  }

  return lines;
}

export function buildLocalImagePrompt(
  req: MarketingContentRequest,
  copyOverride?: LocalizedCopy
): string {
  const copy = copyOverride ?? buildLocalizedCopy(req);
  const job = req.jobOrder;
  const langLabel =
    req.language === "id"
      ? "Bahasa Indonesia"
      : req.language === "ja"
        ? "Japanese"
        : "Vietnamese";
  const overlay = buildOverlayLines(req, copy);
  const scene = job
    ? `modern ${quoteText(job.sub_sector?.trim() || job.title)} workplace in ${quoteText(job.prefecture)}${job.city ? `, ${quoteText(job.city)}` : ""}, Japan with clean bright facility and natural candid workers in neat uniforms (faces not recognizable), subtle Japanese urban and industry details`
    : `clean modern Japanese recruitment scene for Indonesian candidates representing "${quoteText(oneLine(req.customTopic ?? "tuyển dụng Nhật Bản cho ứng viên Indonesia", 100))}", bright natural daylight, professional editorial photography`;

  return clampPromptText(
    [
      "Professional recruitment poster photograph for Japan job vacancy, high-end editorial commercial style, bright natural daylight, soft depth of field, teal and warm white color palette, balanced asymmetrical layout with generous negative space, crisp print-ready quality.",
      `Background scene: ${scene}.`,
      `Prominent structured information card/badge overlay with crisp, bold, highly legible typography in ${langLabel}; every line must be spelled exactly as written:`,
      ...overlay.map((line) => `- ${line}`),
      "Design rules: keep all text large, clean and readable on mobile; no gibberish text, no extra invented numbers, no salary mentioned if not listed above, no visa guarantee badge, no watermarks, no real company logos, no recognizable real people.",
    ].join("\n")
  );
}

export function buildLocalVideoPrompt(req: MarketingContentRequest): string {
  const copy = buildLocalizedCopy(req);
  const job = req.jobOrder;
  const headline = quoteText(copy.headline);
  const cta = quoteText(copy.callToAction);

  if (!job) {
    const topicShort = quoteText(oneLine(req.customTopic ?? "Recruitment OS", 100));
    return clampPromptText(
      `Cinematic 8-10 second vertical 9:16 recruitment video about "${topicShort}", bright modern Japanese setting, clean natural lighting, smooth gimbal camera movement and gentle push-in, modern editorial color grading in teal and warm white. Opening 0-2s: eye-catching hook shot with bold on-screen title "${headline}". 2-6s: montage of clean Japanese city/workplace details with subtle motion graphics. 6-8s: friendly recruitment consultant gesture and closing card with text "${cta}". No watermark, no garbled text, no false promises.`
    );
  }

  const sector = quoteText(job.sub_sector?.trim() || job.title);
  const location = quoteText(
    `${job.prefecture}${job.city ? `, ${job.city}` : ""}`
  );
  const headcount =
    Number.isFinite(job.headcount) && job.headcount > 0
      ? Math.round(job.headcount)
      : 1;
  const langReq = quoteText(localizeLanguageRequirement(req.language, job));
  const salaryNum = salaryAmount(job.base_salary_jpy);
  const salaryLine =
    salaryNum !== null
      ? `, on-screen badge "${quoteText(formatSalary(salaryNum, req.language))}"`
      : "";

  return clampPromptText(
    `Cinematic 8-10 second vertical 9:16 recruitment video for a Japan job opening, shot in ${location}, Japan, bright morning sunlight, realistic natural lighting, smooth gimbal camera movement, modern editorial teal and warm white color grading. Opening 0-2s hook: energetic shot of a clean modern ${sector} workplace with motion of skilled workers in neat uniforms (natural candid, faces not recognizable) and bold on-screen hook text "${headline}". 2-5s: smooth tracking shot through the bright facility and tidy Japanese neighborhood, with clean floating info badges: "${sector}", "${location}", "${headcount} positions", Japanese level "${langReq}"${salaryLine}. 5-8s: confident young international worker smiling toward camera (medium shot, unobtrusive), gentle push-in, ending on a clean call-to-action card with text "${cta}". No watermark, no garbled on-screen text, no visa guarantee, no real brand logos.`
  );
}

export function buildLocalStoryboard(
  req: MarketingContentRequest
): StoryboardScene[] {
  const copy = buildLocalizedCopy(req);
  const job = req.jobOrder;
  const lang = req.language;
  const secondLabel = (from: number, to: number) => `${from}-${to}s`;

  if (!job) {
    const topicShort = oneLine(req.customTopic ?? "tuyển dụng Nhật Bản", 70);
    const ctaVoice = copy.callToAction;
    if (lang === "id") {
      return [
        { second: secondLabel(0, 2), visual: "Pembukaan cepat dengan teks hook besar di latar Jepang cerah", voiceover: copy.headline },
        { second: secondLabel(2, 5), visual: `Cuplikan suasana kerja dan aktivitas tim: ${topicShort}`, voiceover: "Informasi lengkap dan persyaratan dijelaskan secara transparan." },
        { second: secondLabel(5, 8), visual: "Kartu penutup bersih dengan ajakan menghubungi tim rekrutmen", voiceover: ctaVoice },
      ];
    }
    if (lang === "ja") {
      return [
        { second: secondLabel(0, 2), visual: "明るい日本の街並みを背景に、大きなフックテキストを表示", voiceover: copy.headline },
        { second: secondLabel(2, 5), visual: `職場の清潔な環境と働くスタッフの様子：${topicShort}`, voiceover: "制度や応募条件について分かりやすくご案内します。" },
        { second: secondLabel(5, 8), visual: "採用担当の案内カードとお問い合わせ先を表示", voiceover: ctaVoice },
      ];
    }
    return [
      { second: secondLabel(0, 2), visual: "Mở đầu nhanh với dòng tiêu đề lớn trên nền Nhật Bản tươi sáng", voiceover: copy.headline },
      { second: secondLabel(2, 5), visual: `Cận cảnh môi trường làm việc và nội dung: ${topicShort}`, voiceover: "Thông tin chương trình, điều kiện tham gia được giải thích rõ ràng." },
      { second: secondLabel(5, 8), visual: "Thẻ kết thúc gọn gàng kèm thông tin liên hệ tư vấn", voiceover: ctaVoice },
    ];
  }

  const sector = job.sub_sector?.trim() || job.title;
  const headcount =
    Number.isFinite(job.headcount) && job.headcount > 0
      ? Math.round(job.headcount)
      : 1;
  const langReq = localizeLanguageRequirement(lang, job);
  const salaryNum = salaryAmount(job.base_salary_jpy);
  const salaryText = salaryNum !== null ? formatSalary(salaryNum, lang) : null;

  if (lang === "id") {
    return [
      { second: secondLabel(0, 2), visual: `Bidikan pembuka tempat kerja ${sector} modern di ${job.prefecture}, Jepang, cahaya pagi cerah`, voiceover: `Lowongan ${sector} di ${job.prefecture}!` },
      { second: secondLabel(2, 5), visual: "Kamera bergerak halus melewati fasilitas bersih dengan badge informasi lowongan", voiceover: `Kuota ${headcount} orang, bahasa Jepang ${langReq}${salaryText ? `, gaji ${salaryText}` : ""}.` },
      { second: secondLabel(5, 8), visual: "Pekerja tersenyum percaya diri dan kartu penutup berisi arahan menghubungi tim", voiceover: copy.callToAction },
    ];
  }

  if (lang === "ja") {
    return [
      { second: secondLabel(0, 2), visual: `${job.prefecture}の清潔な${sector}職場、朝の自然光、印象的なオープニング`, voiceover: `${job.prefecture}で${sector}の求人募集！` },
      { second: secondLabel(2, 5), visual: "カメラが施設内を滑らかに移動し、募集情報バッジを表示", voiceover: `募集${headcount}名、日本語レベル${langReq}${salaryText ? `、給与${salaryText}` : ""}。` },
      { second: secondLabel(5, 8), visual: "明るい表情のスタッフと問い合わせ案内のクロージングカード", voiceover: copy.callToAction },
    ];
  }

  return [
    { second: secondLabel(0, 2), visual: `Cảnh mở đầu môi trường làm việc ${sector} hiện đại tại ${job.prefecture}, Nhật Bản, nắng sớm tươi sáng`, voiceover: `Tuyển dụng ${sector} tại ${job.prefecture}!` },
    { second: secondLabel(2, 5), visual: "Camera lia mượt qua cơ sở sạch sẽ kèm thẻ thông tin đơn hàng", voiceover: `Tuyển ${headcount} người, tiếng Nhật ${langReq}${salaryText ? `, lương ${salaryText}` : ""}.` },
    { second: secondLabel(5, 8), visual: "Người lao động cười tự tin và thẻ kết thúc hướng dẫn liên hệ tư vấn", voiceover: copy.callToAction },
  ];
}

export function buildLocalMarketingContent(
  req: MarketingContentRequest,
  options?: {
    signature?: string | null;
    reason?: string | null;
    isFallback?: boolean;
    model?: string;
  }
): GeneratedMarketingContent {
  const signature = options?.signature ?? null;
  const copy = buildLocalizedCopy(req, signature);

  return {
    headline: copy.headline,
    caption: copy.caption,
    hashtags: copy.hashtags,
    callToAction: copy.callToAction,
    vietnameseSummary: copy.vietnameseSummary,
    imagePrompt: buildLocalImagePrompt(req, copy),
    videoPrompt: buildLocalVideoPrompt(req),
    storyboard: buildLocalStoryboard(req),
    model: options?.model ?? LOCAL_FALLBACK_MODEL,
    ...(options?.isFallback
      ? {
          isFallback: true,
          fallbackReason: options.reason?.trim()
            ? options.reason.trim()
            : "Gemini hiện không phản hồi nên hệ thống đã tạo nội dung bằng mẫu dự phòng.",
        }
      : {}),
  };
}
