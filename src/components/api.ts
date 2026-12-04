export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const content = await response.json();
  if (!response.ok) throw new ApiError(response.status, content.error ?? "请求失败，请重试。");
  return content;
}
export function post<T>(url: string, body: unknown) {
  return request<T>(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}
export function message(error: unknown) { return error instanceof Error ? error.message : "请求失败，请重试。"; }
