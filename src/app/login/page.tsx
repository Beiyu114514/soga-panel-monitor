import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { isAuthEnabled } from "@/lib/server/auth";
import { LoginForm } from "@/components/login-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "登录" };

function safeNext(input: string | string[] | undefined): string {
  const raw = Array.isArray(input) ? input[0] : input;
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw;
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  if (!isAuthEnabled()) redirect("/");
  const sp = await searchParams;
  return <LoginForm next={safeNext(sp.next)} />;
}
