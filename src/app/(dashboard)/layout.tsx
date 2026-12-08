import { env, getIntegrationStatus } from "@/lib/env";
import { DashboardShell } from "@/components/layout/dashboard-shell";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const integrations = getIntegrationStatus();

  return (
    <DashboardShell integrations={integrations} environment={env.NODE_ENV}>
      {children}
    </DashboardShell>
  );
}
