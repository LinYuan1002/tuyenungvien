import { redirect } from "next/navigation";
import { env, getIntegrationStatus } from "@/lib/env";
import { AuthError, requireAuth } from "@/lib/auth/session";
import { DashboardShell } from "@/components/layout/dashboard-shell";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let staffUser: { fullName: string; email: string; role: string };

  try {
    const { profile } = await requireAuth();
    staffUser = {
      fullName: profile.fullName,
      email: profile.email,
      role: profile.role,
    };
  } catch (error) {
    if (error instanceof AuthError && error.httpStatus === 401) {
      redirect("/login?reason=session_expired");
    }
    redirect("/login");
  }

  const integrations = getIntegrationStatus();

  return (
    <DashboardShell
      integrations={integrations}
      environment={
        process.env.VERCEL_TARGET_ENV ??
        process.env.VERCEL_ENV ??
        env.NODE_ENV
      }
      user={staffUser}
    >
      {children}
    </DashboardShell>
  );
}
