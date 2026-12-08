import type { JlptLevel, PipelineStageKey } from "@/lib/utils/tokutei";

export type UserRole = "admin" | "manager" | "recruiter" | "doc_specialist";

export type CandidateLocationStatus = "vietnam" | "japan_tts" | "japan_student" | "japan_tokutei" | "other";

export interface CandidateSummary {
  id: string;
  fullName: string;
  fullNameKana?: string;
  jlptLevel: JlptLevel;
  sectorCode: string;
  locationStatus: CandidateLocationStatus;
  visaExpiresAt?: string | null;
  stage: PipelineStageKey;
  aiMatchScore?: number | null;
}

export interface HealthResponse {
  status: "ok";
  app: string;
  timestamp: string;
  environment: string;
  integrations: {
    supabase: boolean;
    gemini: boolean;
    n8n: boolean;
  };
}
