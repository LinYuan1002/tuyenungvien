import { z } from "zod";
import {
  DEFAULT_CANDIDATE_NATIONALITY,
  HOME_COUNTRY_LOCATION_STATUS,
  JLPT_LEVELS,
} from "@/lib/utils/tokutei";

export const CANDIDATE_LOCATION_VALUES = [
  "vietnam",
  "japan_tts",
  "japan_student",
  "japan_tokutei",
  "other",
] as const;

export const CANDIDATE_STAGE_VALUES = [
  "sourcing",
  "screening",
  "rirekisho",
  "employer_review",
  "interview",
  "naitei",
  "coe_visa",
  "onboarded",
  "rejected",
  "withdrawn",
] as const;

const dateStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày phải có định dạng YYYY-MM-DD");

export const createCandidateSchema = z.object({
  candidate_code: z.string().trim().min(2).max(50).optional(),
  full_name: z.string().trim().min(2, "Họ tên phải có ít nhất 2 ký tự").max(150),
  full_name_kana: z.string().trim().max(150).optional().nullable(),
  email: z.string().trim().email("Email không hợp lệ").optional().nullable(),
  phone: z.string().trim().min(6).max(30).optional().nullable(),
  date_of_birth: dateStringSchema.optional().nullable(),
  gender: z.enum(["male", "female", "other"]).optional().nullable(),
  nationality: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .default(DEFAULT_CANDIDATE_NATIONALITY),
  jlpt_level: z.enum(JLPT_LEVELS).default("NONE"),
  tokutei_sector: z.string().trim().min(2, "Cần chọn ngành Tokutei").max(80),
  tokutei_cert_passed: z.boolean().default(false),
  location_status: z
    .enum(CANDIDATE_LOCATION_VALUES)
    .default(HOME_COUNTRY_LOCATION_STATUS),
  current_prefecture: z.string().trim().max(80).optional().nullable(),
  visa_type: z.string().trim().max(80).optional().nullable(),
  visa_expires_at: dateStringSchema.optional().nullable(),
  source_channel: z.string().trim().max(50).default("manual"),
  stage: z.enum(CANDIDATE_STAGE_VALUES).default("sourcing"),
  notes: z.string().max(4000).optional().nullable(),
});

export const updateCandidateSchema = createCandidateSchema.partial().refine(
  (data) => Object.keys(data).length > 0,
  { message: "Cần cung cấp ít nhất một trường để cập nhật." }
);

export const listCandidatesQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  nationality: z.string().trim().max(80).optional(),
  sector: z.string().trim().max(80).optional(),
  jlpt: z.enum(JLPT_LEVELS).optional(),
  stage: z.enum(CANDIDATE_STAGE_VALUES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const createConversationSchema = z.object({
  channel: z
    .enum([
      "whatsapp",
      "messenger",
      "instagram",
      "internal",
      "zalo",
      "line",
      "facebook",
      "email",
      "phone",
      "ai_copilot",
    ])
    .default("whatsapp"),
  direction: z.enum(["inbound", "outbound", "system"]).default("outbound"),
  sender_name: z.string().trim().min(1).max(120).default("Tư vấn viên"),
  content: z.string().trim().min(2, "Nội dung tư vấn quá ngắn").max(4000),
});

export const createActivitySchema = z.object({
  activity_type: z
    .enum(["note", "call", "follow_up", "interview", "document_check", "stage_change"])
    .default("note"),
  title: z.string().trim().min(2, "Tiêu đề cần ít nhất 2 ký tự").max(200),
  description: z.string().trim().max(4000).optional().nullable(),
  follow_up_at: z.string().trim().max(40).optional().nullable(),
});

export const deleteRequestSchema = z.object({
  reason: z.string().trim().min(5, "Vui lòng nhập lý do yêu cầu xóa (tối thiểu 5 ký tự)").max(1000),
});

export type CreateConversationInput = z.infer<typeof createConversationSchema>;
export type CreateActivityInput = z.infer<typeof createActivitySchema>;
export type DeleteRequestInput = z.infer<typeof deleteRequestSchema>;

export const uuidParamSchema = z.string().uuid("ID ứng viên phải là UUID hợp lệ");

export type CreateCandidateInput = z.infer<typeof createCandidateSchema>;
export type UpdateCandidateInput = z.infer<typeof updateCandidateSchema>;
export type ListCandidatesQuery = z.infer<typeof listCandidatesQuerySchema>;

export interface CandidateRecord {
  id: string;
  candidate_code: string | null;
  full_name: string;
  full_name_kana: string | null;
  email: string | null;
  phone: string | null;
  date_of_birth: string | null;
  gender: "male" | "female" | "other" | null;
  nationality: string;
  jlpt_level: (typeof JLPT_LEVELS)[number];
  tokutei_sector: string;
  tokutei_cert_passed: boolean;
  location_status: (typeof CANDIDATE_LOCATION_VALUES)[number];
  current_prefecture: string | null;
  visa_type: string | null;
  visa_expires_at: string | null;
  source_channel: string;
  stage: (typeof CANDIDATE_STAGE_VALUES)[number];
  ai_summary_vi: string | null;
  ai_summary_ja: string | null;
  ai_match_score: number | null;
  assigned_recruiter_id: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}
