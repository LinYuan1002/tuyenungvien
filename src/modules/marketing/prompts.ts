export type MarketingLanguage = "id" | "vi" | "ja";
export type MarketingPlatform = "facebook" | "instagram" | "tiktok";
export type MarketingTone = "friendly" | "urgent" | "professional";

export interface MarketingJobContext {
  order_code: string;
  title: string;
  tokutei_sector: string;
  sub_sector?: string | null;
  prefecture: string;
  city?: string | null;
  required_jlpt: string;
  accept_jft_basic?: boolean;
  preferred_gender?: "any" | "male" | "female";
  headcount: number;
  base_salary_jpy?: number | null;
  housing_support?: boolean;
  order_type?: string | null;
  target_nationality?: string | null;
  deadline_at?: string | null;
}

export interface MarketingContentRequest {
  jobOrder?: MarketingJobContext | null;
  customTopic?: string | null;
  language: MarketingLanguage;
  platform: MarketingPlatform;
  tone: MarketingTone;
  extraNotes?: string | null;
}

export interface StoryboardScene {
  second: string;
  visual: string;
  voiceover: string;
}

export interface GeneratedMarketingContent {
  headline: string;
  caption: string;
  hashtags: string[];
  callToAction: string;
  vietnameseSummary: string;
  imagePrompt: string;
  videoPrompt: string;
  storyboard: StoryboardScene[];
  model: string;
  /** True when content had to be built from the local template because AI providers failed. */
  isFallback?: boolean;
  /** Safe, short explanation shown to the user when isFallback is true. */
  fallbackReason?: string;
}

const LANGUAGE_LABELS: Record<MarketingLanguage, string> = {
  id: "Bahasa Indonesia (tự nhiên, gần gũi với ứng viên Indonesia muốn đi làm tại Nhật Bản)",
  vi: "Tiếng Việt (rõ ràng, chuyên nghiệp, dùng cho nội bộ / đối tác người Việt)",
  ja: "日本語 (自然で丁寧な求人広報トーン)",
};

const PLATFORM_GUIDELINES: Record<MarketingPlatform, string> = {
  facebook:
    "Facebook Page post: mở đầu thu hút (hook), bullet ngắn gọn dễ đọc về ngành/tỉnh/số lượng/yêu cầu tiếng Nhật, CTA rõ ràng nhắn tin inbox để được tư vấn miễn phí.",
  instagram:
    "Instagram Feed/Reels caption: ngắn gọn, giàu nhịp điệu, chia đoạn thoáng mắt, CTA nhắn DM hoặc click link bio, kèm 8-12 hashtags phù hợp.",
  tiktok:
    "TikTok / Reels short video caption + kịch bản 3-4 cảnh (8-10 giây) thu hút trong 2 giây đầu, CTA bình luận hoặc nhắn tin tư vấn.",
};

const TONE_LABELS: Record<MarketingTone, string> = {
  friendly: "Thân thiện, chân thành, tạo niềm tin cao",
  urgent: "Tuyển gấp, nổi bật cơ hội, thúc đẩy ứng viên đăng ký sớm nhưng vẫn lịch sự và trung thực",
  professional: "Chuyên nghiệp, chuẩn mực doanh nghiệp Nhật Bản",
};

export function formatGenderText(gender?: "any" | "male" | "female"): string {
  if (gender === "male") return "Nam (Pria / 男性)";
  if (gender === "female") return "Nữ (Wanita / 女性)";
  return "Nam & Nữ (Pria & Wanita / 男女不問)";
}

export function formatJobLanguageRequirement(
  job: Pick<MarketingJobContext, "required_jlpt" | "accept_jft_basic">
): string {
  if (job.required_jlpt === "JFT-Basic") return "JFT-Basic";
  return job.accept_jft_basic
    ? `${job.required_jlpt} hoặc JFT-Basic`
    : job.required_jlpt;
}

export function buildMarketingContentSystemPrompt(): string {
  return [
    "Bạn là Giám đốc Marketing của hệ thống Recruitment OS chuyên tuyển dụng nhân lực Tokutei Ginou (特定技能) cho ứng viên Indonesia làm việc tại Nhật Bản.",
    "PHẠM VI TUYỂN DỤNG HIỆN TẠI: Chỉ tuyển ứng viên quốc tịch Indonesia đi làm tại Nhật Bản; ưu tiên bài đăng bằng Bahasa Indonesia (ID), nhưng vẫn hỗ trợ Tiếng Việt (nội bộ) và Tiếng Nhật khi được yêu cầu.",
    "QUY TẮC TUÂN THỦ BẮT BUỘC (KHÔNG ĐƯỢC VI PHẠM):",
    "1. KHÔNG BAO GIỜ cam kết đậu visa 100%, đậu phỏng vấn 100%, hay đảm bảo hợp đồng chắc chắn.",
    "2. KHÔNG BAO GIỜ tự bịa mức lương, tiền thưởng, phí dịch vụ hoặc phúc lợi nếu dữ liệu đầu vào không cung cấp. Nếu không có mức lương, ghi rõ 'Liên hệ tư vấn để nhận chi tiết mức lương theo đúng thông báo doanh nghiệp' (hoặc tương đương bằng ngôn ngữ mục tiêu).",
    "3. Giữ nguyên chính xác mã đơn hàng, tên tỉnh Nhật Bản, số lượng tuyển, giới tính và trình độ JLPT/JFT-Basic từ dữ liệu đầu vào.",
    "4. Nếu phần ghi chú bổ sung có số điện thoại, hotline, Zalo, WhatsApp, link đăng ký hoặc lịch phỏng vấn, đây là thông tin liên hệ tuyển dụng hợp lệ: hãy giữ nguyên chính xác (không tự đổi số, không bịa thêm số khác) và đưa vào cuối caption hoặc callToAction.",
    "5. Trả về DUY NHẤT một JSON hợp lệ (không bọc markdown ```json, không thêm chữ giải thích ngoài JSON), gồm đúng các trường:",
    '   - "headline": string (tiêu đề ngắn thu hút)',
    '   - "caption": string (nội dung bài đăng hoàn chỉnh bằng ngôn ngữ mục tiêu, có xuống dòng rõ ràng)',
    '   - "hashtags": string[] (6-10 hashtag không chứa khoảng trắng, bắt đầu bằng #)',
    '   - "callToAction": string (câu kêu gọi hành động nhắn tin tư vấn)',
    '   - "vietnameseSummary": string (bản dịch / tóm tắt nội dung bài đăng bằng Tiếng Việt để quản trị viên kiểm duyệt trước khi đăng)',
    '   - "imagePrompt": string (prompt tiếng Anh chi tiết để thiết kế poster/banner tuyển dụng hiện đại, chuyên nghiệp tại Nhật Bản — BẮT BUỘC có bố cục hiển thị rõ ràng, sắc nét các thông tin đơn hàng dưới dạng thẻ/badge dễ đọc bằng đúng ngôn ngữ bài đăng mục tiêu: Mã đơn hàng, Ngành nghề, Tỉnh Nhật Bản, Số lượng & Giới tính, Yêu cầu tiếng Nhật JLPT/JFT-Basic, và Mức lương CHỈ KHI dữ liệu đầu vào có cung cấp; không bịa số liệu, không cam kết đậu visa 100%, không watermark)',
    '   - "videoPrompt": string (prompt tiếng Anh chi tiết cho video ngắn 8-10 giây phong cách quảng cáo tuyển dụng chuyên nghiệp tại Nhật Bản, chuyển động camera mượt mà, ánh sáng chân thực)',
    '   - "storyboard": Array<{ "second": string, "visual": string, "voiceover": string }> (3-4 phân cảnh ngắn cho video Reels/TikTok)',
  ].join("\n");
}

export function buildMarketingContentUserPrompt(
  req: MarketingContentRequest
): string {
  const lines: string[] = [
    `Ngôn ngữ bài đăng mục tiêu: ${LANGUAGE_LABELS[req.language]}`,
    `Nền tảng đăng bài: ${PLATFORM_GUIDELINES[req.platform]}`,
    `Giọng điệu: ${TONE_LABELS[req.tone]}`,
  ];

  if (req.jobOrder) {
    const j = req.jobOrder;
    const langReq = formatJobLanguageRequirement(j);

    lines.push(
      "",
      "THÔNG TIN ĐƠN HÀNG TUYỂN DỤNG (DỮ LIỆU CHÍNH XÁC TỪ HỆ THỐNG):",
      `- Mã đơn hàng: ${j.order_code}`,
      `- Ngành nghề: ${j.sub_sector || j.title} (${j.tokutei_sector})`,
      `- Khu vực làm việc: ${j.prefecture}${j.city ? `, ${j.city}` : ""}, Nhật Bản`,
      `- Số lượng tuyển: ${j.headcount} người`,
      `- Giới tính: ${formatGenderText(j.preferred_gender)}`,
      `- Yêu cầu tiếng Nhật: ${langReq}`,
      `- Mức lương cơ bản: ${j.base_salary_jpy ? `¥${j.base_salary_jpy.toLocaleString("en-US")}/tháng` : "Không công khai trong dữ liệu — KHÔNG tự bịa số tiền"}`,
      `- Hỗ trợ nhà ở: ${j.housing_support ? "Có hỗ trợ nhà ở / ký túc xá" : "Theo thỏa thuận doanh nghiệp"}`
    );

    if (j.order_type) {
      lines.push(`- Phân loại đơn: ${j.order_type}`);
    }
    if (j.target_nationality) {
      lines.push(`- Đối tượng ứng viên ưu tiên: ${j.target_nationality}`);
    }
    if (j.deadline_at) {
      lines.push(`- Hạn nộp hồ sơ: ${j.deadline_at}`);
    }

    lines.push(
      "",
      `YÊU CẦU RIÊNG CHO "imagePrompt": Hãy viết prompt tiếng Anh mô tả poster tuyển dụng hiện đại (nền ảnh người lao động/môi trường làm việc Nhật Bản sạch đẹp + bảng/thẻ thông tin thiết kế gọn gàng, chữ to rõ nét) và liệt kê chính xác các dòng chữ cần hiển thị trên ảnh bằng ${LANGUAGE_LABELS[req.language]} gồm: Mã đơn ${j.order_code}, Ngành ${j.sub_sector || j.title}, Địa điểm ${j.prefecture}, Tuyển ${j.headcount} (${formatGenderText(j.preferred_gender)}), Tiếng Nhật ${langReq}${j.base_salary_jpy ? `, Lương ¥${j.base_salary_jpy.toLocaleString("en-US")}/tháng` : ""}.`
    );
  } else if (req.customTopic) {
    lines.push("", `CHỦ ĐỀ BÀI ĐĂNG TỰ DO: ${req.customTopic}`);
  }

  if (req.extraNotes?.trim()) {
    lines.push(
      "",
      `Ghi chú bổ sung từ nhân sự Marketing (giữ nguyên nội dung liên hệ nếu có, không tự bịa thêm): ${req.extraNotes.trim()}`
    );
  }

  lines.push(
    "",
    "Hãy trả về duy nhất JSON theo đúng cấu trúc đã yêu cầu, không bọc markdown, không thêm chữ ngoài JSON."
  );

  return lines.join("\n");
}
