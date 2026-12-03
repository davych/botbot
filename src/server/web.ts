import "server-only";
import { ZodError } from "zod";
import { httpsOrigin, lanOrigin } from "./auth";
import { HttpError } from "./dal";

export function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function handle(action: () => Promise<Response>) {
  try {
    return await action();
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    if (error instanceof ZodError || error instanceof SyntaxError) return json({ error: "请检查提交内容。" }, 400);
    console.error("Unhandled request failure", error instanceof Error ? error.name : "unknown");
    return json({ error: "请求失败，请重试。" }, 500);
  }
}

export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return;
  const host = request.headers.get("host");
  const alternateOrigin = [lanOrigin, httpsOrigin].find(url => url?.host === host);
  const expected = alternateOrigin?.origin ?? new URL(process.env.BETTER_AUTH_URL ?? request.url).origin;
  if (origin !== expected) {
    throw new HttpError(403, "请求来源无效。");
  }
}
