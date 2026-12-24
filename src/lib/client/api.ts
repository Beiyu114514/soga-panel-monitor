export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function parse(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return { error: { code: "invalid_response", message: text.slice(0, 200) || "空响应" } };
  }
}

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { signal, headers: { Accept: "application/json" }, cache: "no-store" });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError(0, "network_error", "无法连接到监控服务");
  }
  const body = (await parse(res)) as { error?: { code?: string; message?: string } } & T;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      body?.error?.code ?? "error",
      body?.error?.message ?? `请求失败（HTTP ${res.status}）`,
    );
  }
  return body as T;
}

export async function apiPost<T>(path: string, payload?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: payload === undefined ? undefined : { "Content-Type": "application/json" },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const body = await parse(res);
  if (!res.ok) {
    const b = body as { error?: { code?: string; message?: string } | string };
    const msg = typeof b?.error === "string" ? b.error : (b?.error?.message ?? `请求失败（HTTP ${res.status}）`);
    const code = typeof b?.error === "string" ? "error" : (b?.error?.code ?? "error");
    throw new ApiError(res.status, code, msg);
  }
  return body as T;
}
