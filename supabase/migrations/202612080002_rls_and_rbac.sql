-- ============================================================================
-- Migration 0002: Row Level Security (RLS) & Role-Based Access Control (RBAC)
-- Roles: admin, manager, recruiter, doc_specialist, viewer
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. RBAC HELPER FUNCTIONS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS public.app_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role
  FROM public.profiles
  WHERE id = auth.uid()
    AND is_active = TRUE
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.has_role(allowed_roles public.app_role[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_user_role() = ANY(allowed_roles), FALSE);
$$;

-- ----------------------------------------------------------------------------
-- 2. ENABLE ROW LEVEL SECURITY ON ALL TABLES
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 3. POLICIES: PROFILES
-- ----------------------------------------------------------------------------
CREATE POLICY "profiles_select_self_or_admin_manager"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (
    id = auth.uid()
    OR public.has_role(ARRAY['admin', 'manager']::public.app_role[])
  );

CREATE POLICY "profiles_manage_admin_only"
  ON public.profiles FOR ALL
  TO authenticated
  USING (public.has_role(ARRAY['admin']::public.app_role[]))
  WITH CHECK (public.has_role(ARRAY['admin']::public.app_role[]));

-- ----------------------------------------------------------------------------
-- 4. POLICIES: CANDIDATES
-- ----------------------------------------------------------------------------
CREATE POLICY "candidates_select_authenticated_staff"
  ON public.candidates FOR SELECT
  TO authenticated
  USING (
    public.has_role(ARRAY['admin', 'manager', 'recruiter', 'doc_specialist', 'viewer']::public.app_role[])
  );

CREATE POLICY "candidates_insert_ops"
  ON public.candidates FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_role(ARRAY['admin', 'manager', 'recruiter']::public.app_role[])
  );

CREATE POLICY "candidates_update_ops"
  ON public.candidates FOR UPDATE
  TO authenticated
  USING (
    public.has_role(ARRAY['admin', 'manager', 'recruiter', 'doc_specialist']::public.app_role[])
  )
  WITH CHECK (
    public.has_role(ARRAY['admin', 'manager', 'recruiter', 'doc_specialist']::public.app_role[])
  );

CREATE POLICY "candidates_delete_admin_manager"
  ON public.candidates FOR DELETE
  TO authenticated
  USING (
    public.has_role(ARRAY['admin', 'manager']::public.app_role[])
  );

-- ----------------------------------------------------------------------------
-- 5. POLICIES: JOB_ORDERS
-- ----------------------------------------------------------------------------
CREATE POLICY "job_orders_select_staff"
  ON public.job_orders FOR SELECT
  TO authenticated
  USING (
    public.has_role(ARRAY['admin', 'manager', 'recruiter', 'doc_specialist', 'viewer']::public.app_role[])
  );

CREATE POLICY "job_orders_write_admin_manager"
  ON public.job_orders FOR ALL
  TO authenticated
  USING (public.has_role(ARRAY['admin', 'manager']::public.app_role[]))
  WITH CHECK (public.has_role(ARRAY['admin', 'manager']::public.app_role[]));

-- ----------------------------------------------------------------------------
-- 6. POLICIES: APPLICATIONS
-- ----------------------------------------------------------------------------
CREATE POLICY "applications_select_staff"
  ON public.applications FOR SELECT
  TO authenticated
  USING (
    public.has_role(ARRAY['admin', 'manager', 'recruiter', 'doc_specialist', 'viewer']::public.app_role[])
  );

CREATE POLICY "applications_write_ops"
  ON public.applications FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_role(ARRAY['admin', 'manager', 'recruiter']::public.app_role[])
  );

CREATE POLICY "applications_update_ops"
  ON public.applications FOR UPDATE
  TO authenticated
  USING (
    public.has_role(ARRAY['admin', 'manager', 'recruiter', 'doc_specialist']::public.app_role[])
  )
  WITH CHECK (
    public.has_role(ARRAY['admin', 'manager', 'recruiter', 'doc_specialist']::public.app_role[])
  );

CREATE POLICY "applications_delete_admin_manager"
  ON public.applications FOR DELETE
  TO authenticated
  USING (
    public.has_role(ARRAY['admin', 'manager']::public.app_role[])
  );

-- ----------------------------------------------------------------------------
-- 7. POLICIES: DOCUMENTS (PII — restricted from viewer)
-- ----------------------------------------------------------------------------
CREATE POLICY "documents_select_ops"
  ON public.documents FOR SELECT
  TO authenticated
  USING (
    public.has_role(ARRAY['admin', 'manager', 'recruiter', 'doc_specialist']::public.app_role[])
  );

CREATE POLICY "documents_write_ops"
  ON public.documents FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_role(ARRAY['admin', 'manager', 'recruiter', 'doc_specialist']::public.app_role[])
  );

CREATE POLICY "documents_update_ops"
  ON public.documents FOR UPDATE
  TO authenticated
  USING (
    public.has_role(ARRAY['admin', 'manager', 'doc_specialist']::public.app_role[])
  )
  WITH CHECK (
    public.has_role(ARRAY['admin', 'manager', 'doc_specialist']::public.app_role[])
  );

CREATE POLICY "documents_delete_admin_manager"
  ON public.documents FOR DELETE
  TO authenticated
  USING (
    public.has_role(ARRAY['admin', 'manager']::public.app_role[])
  );

-- ----------------------------------------------------------------------------
-- 8. POLICIES: CONVERSATIONS
-- ----------------------------------------------------------------------------
CREATE POLICY "conversations_select_ops"
  ON public.conversations FOR SELECT
  TO authenticated
  USING (
    public.has_role(ARRAY['admin', 'manager', 'recruiter', 'doc_specialist']::public.app_role[])
  );

CREATE POLICY "conversations_insert_ops"
  ON public.conversations FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_role(ARRAY['admin', 'manager', 'recruiter', 'doc_specialist']::public.app_role[])
  );

-- ----------------------------------------------------------------------------
-- 9. POLICIES: ACTIVITIES
-- ----------------------------------------------------------------------------
CREATE POLICY "activities_select_staff"
  ON public.activities FOR SELECT
  TO authenticated
  USING (
    public.has_role(ARRAY['admin', 'manager', 'recruiter', 'doc_specialist', 'viewer']::public.app_role[])
  );

CREATE POLICY "activities_insert_ops"
  ON public.activities FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_role(ARRAY['admin', 'manager', 'recruiter', 'doc_specialist']::public.app_role[])
  );

-- ----------------------------------------------------------------------------
-- 10. POLICIES: APPROVALS (HITL — only admin/manager can approve/reject)
-- ----------------------------------------------------------------------------
CREATE POLICY "approvals_select_ops"
  ON public.approvals FOR SELECT
  TO authenticated
  USING (
    public.has_role(ARRAY['admin', 'manager', 'recruiter', 'doc_specialist']::public.app_role[])
  );

CREATE POLICY "approvals_insert_ops"
  ON public.approvals FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_role(ARRAY['admin', 'manager', 'recruiter', 'doc_specialist']::public.app_role[])
    AND status = 'pending'
  );

CREATE POLICY "approvals_decide_admin_manager"
  ON public.approvals FOR UPDATE
  TO authenticated
  USING (
    public.has_role(ARRAY['admin', 'manager']::public.app_role[])
  )
  WITH CHECK (
    public.has_role(ARRAY['admin', 'manager']::public.app_role[])
  );

-- ----------------------------------------------------------------------------
-- 11. POLICIES: AUDIT_LOGS (Append-only; read by admin & manager)
-- ----------------------------------------------------------------------------
CREATE POLICY "audit_logs_select_admin_manager"
  ON public.audit_logs FOR SELECT
  TO authenticated
  USING (
    public.has_role(ARRAY['admin', 'manager']::public.app_role[])
  );

CREATE POLICY "audit_logs_insert_authenticated"
  ON public.audit_logs FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_role(ARRAY['admin', 'manager', 'recruiter', 'doc_specialist']::public.app_role[])
  );
