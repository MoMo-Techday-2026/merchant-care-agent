export const code = () => sessionStorage.getItem("mca.code") ?? "";
export const setCode = (c: string) => sessionStorage.setItem("mca.code", c);
/** The live phone (/phone) holds no access code: its session token, and the open call its voice requests belong to. */
let phone: { session?: string; call?: string } = {};
export const setPhone = (p: { session?: string; call?: string }) => { phone = { ...phone, ...p }; };
export const onPhone = () => !!phone.session;
const auth = (): Record<string, string> => ({ "x-access-code": code(), ...(phone.session ? { "x-phone-session": phone.session } : {}), ...(phone.call ? { "x-call-id": phone.call } : {}) });
const MSG: Record<string, string> = { no_call_planned: "Merchant hiện chưa có kế hoạch AI gọi", call_mismatch: "Cuộc gọi thuộc merchant khác", call_busy: "Cuộc gọi đang xử lý", merchant_busy: "Merchant đang trong một cuộc gọi khác, thử lại sau ít phút", busy: "Hệ thống đang bận", bad_scope: "Không có merchant phù hợp với phạm vi đã chọn", bad_request: "Dữ liệu không hợp lệ, vui lòng kiểm tra các trường", not_found: "Không tìm thấy", already_taken: "Ca đã có người nhận", not_taken: "Cần nhận ca trước khi đóng",
  access_code: "Sai mã truy cập", rate_limit: "Hệ thống đang bận, thử lại sau ít phút", daily_cap: "Đã hết lượt dùng hôm nay", version_conflict: "Dữ liệu vừa được người khác cập nhật, tải lại rồi thử lại",
  self_approval: "Người duyệt phải khác người tạo", bad_transition: "Trạng thái hiện tại không cho phép thao tác này", duplicate: "Yêu cầu trùng với incident đã gửi",
  locked_message: "Câu báo nhận tiền cố định, không chỉnh sửa", admin_code: "Sai mã quản trị", reset_disabled: "Reset đang tắt", phone_call: "Cuộc gọi của quán này diễn ra trên điện thoại của chủ quán" };
export class HttpError extends Error { constructor(readonly status: number, readonly code: string, serverMessage?: string) { super(serverMessage || MSG[code] || code); } }
export async function http<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...auth(), ...init.headers } });
  const body = r.status === 204 ? null : await r.json().catch(() => null); // stored names as is: they are sent back as `by` and matched exactly (WHERE name = ?); tidy them only where they are shown (noShout)
  if (r.status === 401) window.dispatchEvent(new Event("mca:access-code")); // App shows the access-code prompt
  if (!r.ok) throw new HttpError(r.status, body?.error ?? "http_" + r.status, typeof body?.message === "string" ? body.message : undefined);
  return body as T;
}
export const get = <T>(p: string) => http<T>(p);
export const send = <T>(method: string, p: string, b?: unknown, h?: Record<string, string>) => http<T>(p, { method, body: b === undefined ? undefined : JSON.stringify(b), headers: h });
/** POST that outlives the page (closed tab, route change): `keepalive` lets the browser finish it after unload. */
export const leave = (p: string) => fetch(p, { method: "POST", keepalive: true, headers: { "Content-Type": "application/json", ...auth() }, body: "{}" });
/** Raw response (SSE, audio): caller reads the body. A Blob body (recorded audio) is sent as is with its own type. */
export async function post(p: string, b: unknown, signal?: AbortSignal) {
  const blob = b instanceof Blob;
  const r = await fetch(p, { method: "POST", signal, headers: { "Content-Type": blob ? b.type : "application/json", ...auth() }, body: blob ? b : JSON.stringify(b) });
  if (r.status === 401) window.dispatchEvent(new Event("mca:access-code"));
  return r;
}
