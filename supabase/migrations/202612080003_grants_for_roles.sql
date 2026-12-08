-- ============================================================================
-- Migration 0003: Grant Table & Function Privileges to Supabase Roles
-- Note: RLS remains strictly enabled on all tables; these GRANTs allow
-- service_role (server-only Secret Key) and authenticated users (governed by RLS)
-- to access the newly created tables in schema public.
-- ============================================================================

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_role(public.app_role[]) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
