import { useState } from "react";
import { postJson, send } from "./api.js";

type Draft = { speakerText: string; inAppTitle: string; inAppBody: string; callScript: string };
// Broadcast demo: AI drafts 3 channel texts, PIC approves, the server opens the incident on every merchant (planTouch then proposes an "incident" call).
export function Incident({ count, open, onChange }: { count: number; open: boolean; onChange: () => void }) {
  const [f, setF] = useState({ title: "Sự cố chậm thông báo loa", description: "Loa nhận thông báo giao dịch trễ do lỗi nhà mạng", etaText: "14:00 hôm nay" });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [msg, setMsg] = useState("");
  async function compose() { setMsg("Đang soạn…"); try { setDraft(await postJson<Draft>("/incident/draft", { incident: f, affectedCount: count })); setMsg(""); } catch (e) { setMsg((e as Error).message); } }
  const broadcast = async () => { if (!draft) return; try { await send("POST", "/incident", { title: f.title, approvedMessage: draft.callScript, etaText: f.etaText }); setDraft(null); onChange(); } catch (e) { setMsg((e as Error).message); } };
  const close = async () => { try { await send("DELETE", "/incident"); onChange(); } catch (e) { setMsg((e as Error).message); } };
  return (
    <details className="incident"><summary>Báo sự cố hàng loạt {open && "· đang mở"}</summary>
      <input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} aria-label="Tiêu đề sự cố" />
      <input value={f.description} onChange={e => setF({ ...f, description: e.target.value })} aria-label="Mô tả" />
      <input value={f.etaText} onChange={e => setF({ ...f, etaText: e.target.value })} aria-label="Dự kiến khắc phục" />
      <button onClick={compose}>Soạn nội dung (AI)</button> {msg}
      {draft && <div className="why"><p><b>Loa:</b> {draft.speakerText}</p><p><b>In-app:</b> {draft.inAppTitle} — {draft.inAppBody}</p><p><b>AI gọi:</b> {draft.callScript}</p>
        <button onClick={broadcast}>PIC duyệt &amp; phát cho {count} merchant</button></div>}
      {open && <button onClick={close}>Đóng sự cố</button>}
    </details>
  );
}
