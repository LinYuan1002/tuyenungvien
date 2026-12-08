-- ============================================================================
-- Migration 0001: Initial Schema for Recruitment OS (Tokutei Ginou)
-- Tables: profiles, candidates, job_orders, applications, documents,
--         conversations, activities, approvals, audit_logs
-- Note: Safe to review before applying. Does NOT drop existing data.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. ENUM TYPES
-- ----------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE public.app_role AS ENUM (
    'admin',
    'manager',
    'recruiter',
    'doc_specialist',
    'viewer'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.jlpt_level AS ENUM (
    'N1', 'N2', 'N3', 'N4', 'N5', 'JFT-Basic', 'NONE'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.candidate_location_status AS ENUM (
    'vietnam',
    'japan_tts',
    'japan_student',
    'japan_tokutei',
    'other'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.pipeline_stage AS ENUM (
    'sourcing',
    'screening',
    'rirekisho',
    'employer_review',
    'interview',
    'naitei',
    'coe_visa',
    'onboarded',
    'rejected',
    'withdrawn'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.job_order_status AS ENUM (
    'draft',
    'open',
    'paused',
    'filled',
    'closed'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.document_type AS ENUM (
    'cv',
    'rirekisho',
    'passport',
    'zairyu_card',
    'jlpt_certificate',
    'tokutei_certificate',
    'coe_application',
    'employment_contract',
    'other'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.approval_status AS ENUM (
    'pending',
    'approved',
    'rejected',
    'cancelled'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ----------------------------------------------------------------------------
-- 2. UPDATED_AT TRIGGER FUNCTION
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. PROFILES (RBAC identity linked to auth.users)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role public.app_role NOT NULL DEFAULT 'recruiter',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', split_part(NEW.email, '@', 1)),
    'viewer'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. CANDIDATES (Ứng viên Tokutei Ginou)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_code TEXT UNIQUE,
  full_name TEXT NOT NULL,
  full_name_kana TEXT,
  email TEXT,
  phone TEXT,
  date_of_birth DATE,
  gender TEXT CHECK (gender IN ('male', 'female', 'other')),
  nationality TEXT NOT NULL DEFAULT 'Vietnam',
  jlpt_level public.jlpt_level NOT NULL DEFAULT 'NONE',
  tokutei_sector TEXT NOT NULL,
  tokutei_cert_passed BOOLEAN NOT NULL DEFAULT FALSE,
  location_status public.candidate_location_status NOT NULL DEFAULT 'vietnam',
  current_prefecture TEXT,
  visa_type TEXT,
  visa_expires_at DATE,
  source_channel TEXT NOT NULL DEFAULT 'manual',
  stage public.pipeline_stage NOT NULL DEFAULT 'sourcing',
  ai_summary_vi TEXT,
  ai_summary_ja TEXT,
  ai_match_score NUMERIC(5,2) CHECK (ai_match_score >= 0 AND ai_match_score <= 100),
  assigned_recruiter_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_candidates_sector ON public.candidates(tokutei_sector);
CREATE INDEX IF NOT EXISTS idx_candidates_stage ON public.candidates(stage);
CREATE INDEX IF NOT EXISTS idx_candidates_jlpt ON public.candidates(jlpt_level);
CREATE INDEX IF NOT EXISTS idx_candidates_visa_expires ON public.candidates(visa_expires_at) WHERE visa_expires_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_candidates_recruiter ON public.candidates(assigned_recruiter_id);
CREATE INDEX IF NOT EXISTS idx_candidates_created_at ON public.candidates(created_at DESC);

DROP TRIGGER IF EXISTS trg_candidates_updated_at ON public.candidates;
CREATE TRIGGER trg_candidates_updated_at
  BEFORE UPDATE ON public.candidates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. JOB_ORDERS (Đơn tuyển dụng / 求人票)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.job_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_code TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  company_name TEXT NOT NULL,
  rso_name TEXT,
  tokutei_sector TEXT NOT NULL,
  prefecture TEXT NOT NULL,
  city TEXT,
  required_jlpt public.jlpt_level NOT NULL DEFAULT 'N4',
  headcount INTEGER NOT NULL DEFAULT 1 CHECK (headcount > 0),
  base_salary_jpy INTEGER CHECK (base_salary_jpy > 0),
  housing_support BOOLEAN NOT NULL DEFAULT TRUE,
  status public.job_order_status NOT NULL DEFAULT 'open',
  requirements_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  deadline_at DATE,
  owner_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_job_orders_sector ON public.job_orders(tokutei_sector);
CREATE INDEX IF NOT EXISTS idx_job_orders_status ON public.job_orders(status);
CREATE INDEX IF NOT EXISTS idx_job_orders_prefecture ON public.job_orders(prefecture);
CREATE INDEX IF NOT EXISTS idx_job_orders_owner ON public.job_orders(owner_id);

DROP TRIGGER IF EXISTS trg_job_orders_updated_at ON public.job_orders;
CREATE TRIGGER trg_job_orders_updated_at
  BEFORE UPDATE ON public.job_orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. APPLICATIONS (Hồ sơ ứng tuyển: Candidate <-> Job Order)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  job_order_id UUID NOT NULL REFERENCES public.job_orders(id) ON DELETE CASCADE,
  stage public.pipeline_stage NOT NULL DEFAULT 'sourcing',
  ai_match_score NUMERIC(5,2) CHECK (ai_match_score >= 0 AND ai_match_score <= 100),
  ai_match_reasoning TEXT,
  interview_scheduled_at TIMESTAMPTZ,
  naitei_date DATE,
  coe_submitted_at DATE,
  coe_issued_at DATE,
  assigned_to UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_applications_candidate_job UNIQUE (candidate_id, job_order_id)
);

CREATE INDEX IF NOT EXISTS idx_applications_candidate ON public.applications(candidate_id);
CREATE INDEX IF NOT EXISTS idx_applications_job_order ON public.applications(job_order_id);
CREATE INDEX IF NOT EXISTS idx_applications_stage ON public.applications(stage);
CREATE INDEX IF NOT EXISTS idx_applications_interview ON public.applications(interview_scheduled_at) WHERE interview_scheduled_at IS NOT NULL;

DROP TRIGGER IF EXISTS trg_applications_updated_at ON public.applications;
CREATE TRIGGER trg_applications_updated_at
  BEFORE UPDATE ON public.applications
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 7. DOCUMENTS (Giấy tờ PII lưu trong Private Storage Bucket)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  application_id UUID REFERENCES public.applications(id) ON DELETE SET NULL,
  doc_type public.document_type NOT NULL,
  file_name TEXT NOT NULL,
  storage_bucket TEXT NOT NULL DEFAULT 'candidate-documents',
  storage_path TEXT NOT NULL,
  mime_type TEXT,
  file_size_bytes BIGINT,
  ai_extracted_data JSONB,
  verified_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  expires_at DATE,
  uploaded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_documents_candidate ON public.documents(candidate_id);
CREATE INDEX IF NOT EXISTS idx_documents_application ON public.documents(application_id);
CREATE INDEX IF NOT EXISTS idx_documents_type ON public.documents(doc_type);
CREATE INDEX IF NOT EXISTS idx_documents_expires ON public.documents(expires_at) WHERE expires_at IS NOT NULL;

DROP TRIGGER IF EXISTS trg_documents_updated_at ON public.documents;
CREATE TRIGGER trg_documents_updated_at
  BEFORE UPDATE ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 8. CONVERSATIONS (Hội thoại đa kênh & AI Copilot với ứng viên / doanh nghiệp)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID REFERENCES public.candidates(id) ON DELETE CASCADE,
  application_id UUID REFERENCES public.applications(id) ON DELETE SET NULL,
  channel TEXT NOT NULL CHECK (channel IN ('internal', 'zalo', 'line', 'facebook', 'email', 'phone', 'ai_copilot')),
  external_thread_id TEXT,
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound', 'system')),
  sender_name TEXT,
  content TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversations_candidate ON public.conversations(candidate_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_application ON public.conversations(application_id);
CREATE INDEX IF NOT EXISTS idx_conversations_channel ON public.conversations(channel);

-- ----------------------------------------------------------------------------
-- 9. ACTIVITIES (Nhật ký tác nghiệp: gọi điện, phỏng vấn, chuyển bước)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID REFERENCES public.candidates(id) ON DELETE CASCADE,
  job_order_id UUID REFERENCES public.job_orders(id) ON DELETE SET NULL,
  application_id UUID REFERENCES public.applications(id) ON DELETE SET NULL,
  activity_type TEXT NOT NULL CHECK (
    activity_type IN ('stage_change', 'note', 'call', 'follow_up', 'interview', 'document_check', 'ai_screening', 'n8n_event')
  ),
  title TEXT NOT NULL,
  description TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activities_candidate ON public.activities(candidate_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activities_application ON public.activities(application_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activities_type ON public.activities(activity_type);

-- ----------------------------------------------------------------------------
-- 10. APPROVALS (Phê duyệt Human-in-the-Loop cho bước quan trọng)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type TEXT NOT NULL CHECK (entity_type IN ('candidate', 'application', 'document', 'job_order')),
  entity_id UUID NOT NULL,
  approval_type TEXT NOT NULL CHECK (
    approval_type IN ('rirekisho_release', 'employer_submission', 'naitei_offer', 'coe_submission', 'candidate_deletion', 'ai_override')
  ),
  status public.approval_status NOT NULL DEFAULT 'pending',
  requested_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  decided_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  request_notes TEXT,
  decision_notes TEXT,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_approvals_status ON public.approvals(status);
CREATE INDEX IF NOT EXISTS idx_approvals_entity ON public.approvals(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_approvals_requested_by ON public.approvals(requested_by);

DROP TRIGGER IF EXISTS trg_approvals_updated_at ON public.approvals;
CREATE TRIGGER trg_approvals_updated_at
  BEFORE UPDATE ON public.approvals
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 11. AUDIT_LOGS (Nhật ký kiểm toán bất biến — Append-only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID,
  before_data JSONB,
  after_data JSONB,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON public.audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON public.audit_logs(actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs(created_at DESC);
