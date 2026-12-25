"use client";

import * as React from "react";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { Topbar } from "@/components/shell/topbar";
import { DemoNotice } from "@/components/shell/demo-notice";

type AppMeta = {
  authEnabled: boolean;
  demo: boolean;
};

const AppMetaContext = React.createContext<AppMeta>({ authEnabled: false, demo: false });

export function useAppMeta(): AppMeta {
  return React.useContext(AppMetaContext);
}

export function AppShell({
  children,
  authEnabled,
  demo = false,
}: {
  children: React.ReactNode;
  authEnabled: boolean;
  demo?: boolean;
}) {
  const meta = React.useMemo(() => ({ authEnabled, demo }), [authEnabled, demo]);
  return (
    <AppMetaContext.Provider value={meta}>
      <SidebarProvider>
        <AppSidebar />
        <SidebarInset className="min-w-0">
          <Topbar authEnabled={authEnabled} />
          {demo && <DemoNotice />}
          <div className="mx-auto w-full max-w-[1480px] flex-1 px-4 pb-12 pt-5 md:px-6">{children}</div>
        </SidebarInset>
      </SidebarProvider>
    </AppMetaContext.Provider>
  );
}
