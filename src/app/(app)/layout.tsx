import { redirect } from "next/navigation";
import { isAuthEnabled } from "@/lib/server/auth";
import { AppShell } from "@/components/shell/app-shell";
import { isDemoMode } from "@/lib/server/demo";

export const dynamic = "force-dynamic";

export default function AppLayout({ children }: LayoutProps<"/">) {
  const enabled = isAuthEnabled();
  const demo = isDemoMode();
  if (enabled) {
    // proxy.ts already gates requests; this is a second line of defence.
    return (
      <AuthGate enabled demo={demo}>
        {children}
      </AuthGate>
    );
  }
  return (
    <AppShell authEnabled={false} demo={demo}>
      {children}
    </AppShell>
  );
}

async function AuthGate({ children, enabled, demo }: { children: React.ReactNode; enabled: boolean; demo: boolean }) {
  const { hasValidSession } = await import("@/lib/server/auth");
  if (!(await hasValidSession())) redirect("/login");
  return (
    <AppShell authEnabled={enabled} demo={demo}>
      {children}
    </AppShell>
  );
}
