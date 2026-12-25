import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { isAuthEnabled } from "@/lib/server/auth";
import { safeRedirectPath } from "@/lib/server/request-security";
import { LoginForm } from "@/components/login-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "登录" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  if (!isAuthEnabled()) redirect("/");
  const sp = await searchParams;
  return <LoginForm next={safeRedirectPath(sp.next)} />;
}
