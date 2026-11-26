export const getCode = () => localStorage.getItem("mca.code") ?? "";
export const setCode = (c: string) => localStorage.setItem("mca.code", c);
type Method = "GET" | "POST" | "PATCH" | "DELETE";
const MSG: Record<string, string> = { busy: "Hệ thống đang bận, thử lại sau ít phút", no_call_planned: "Merchant này không còn đề xuất gọi", call_busy: "Cuộc gọi đang xử lý", call_mismatch: "Cuộc gọi không khớp merchant", stale_seq: "Cuộc gọi đã đi tiếp, đang đồng bộ lại", call_ended: "Cuộc gọi đã kết thúc", agent_failed: "Agent gặp lỗi, thử lại", empty_utterance: "Agent chưa trả lời, thử lại", already_taken: "Ca đã có người nhận", not_found: "Không tìm thấy", bad_request: "Dữ liệu không hợp lệ (lý do cần ≥ 3 ký tự)" };
export const errMsg = (code: string | undefined, status: number) => MSG[code ?? ""] ?? `Lỗi ${status}`;
async function call(method: Method, path: string, body?: unknown): Promise<Response> {
  const res = await fetch(`/api${path}`, { method, headers: { "content-type": "application/json", "x-access-code": getCode() }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (res.status === 401) throw new Error("Sai mã truy cập");
  if (res.status === 429) throw new Error("Hệ thống đang bận, thử lại sau ít phút");
  return res;
}
export const post = (path: string, body: unknown) => call("POST", path, body);
export async function send<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const res = await call(method, path, body);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(errMsg((data as { error?: string }).error, res.status));
  return data as T;
}
export const getJson = <T>(path: string) => send<T>("GET", path);
// One-shot routes answer 503 busy / 502 empty_utterance with retryable:true: retry once, then surface a message.
export async function postJson<T>(path: string, body: unknown, retried = false): Promise<T> {
  const res = await post(path, body);
  if (res.ok) return res.json();
  const err = await res.json().catch(() => ({})) as { error?: string; retryable?: boolean };
  if (err.retryable && !retried) return postJson<T>(path, body, true);
  throw new Error(errMsg(err.error, res.status));
}
