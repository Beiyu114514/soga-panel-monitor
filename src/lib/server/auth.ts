import "server-only";
import { cookies } from "next/headers";
import { isAuthEnabled, verifySessionToken, SESSION_COOKIE } from "@/lib/session";

export { isAuthEnabled, checkPassword, createSessionToken, verifySessionToken, SESSION_COOKIE, SESSION_MAX_AGE_SEC } from "@/lib/session";

export async function hasValidSession(): Promise<boolean> {
  if (!isAuthEnabled()) return true;
  const jar = await cookies();
  return verifySessionToken(jar.get(SESSION_COOKIE)?.value);
}
