import { useEffect, useState } from "react";
import type { DncRow, Group, HandoffRow, MerchantDetail, MerchantSummary } from "@mca/shared";
import { getJson, send } from "./api.js";
import { RULE, TO, when } from "./labels.js";

const ok = (r: string) => r.trim().length >= 3;
const Link = ({ onClick, children }: { onClick: () => void; children: React.ReactNode }) => <button className="link" onClick={onClick}>{children}</button>;

// FR-04: change group with a mandatory reason (stored in audit as a learning label). Confirming the current group also clears it from the review queue.
export function GroupOverride({ id, current, overridden, onSaved }: { id: string; current?: Group; overridden: boolean; onSaved: (d: MerchantDetail) => void }) {
  const [group, setGroup] = useState<Group>(current ?? "B"); const [reason, setReason] = useState(""); const [msg, setMsg] = useState("");
  async function save(g: Group | null) {
    try { onSaved(await send<MerchantDetail>("PATCH", `/merchants/${id}/group`, { group: g, reason })); setReason(""); setMsg("Đã lưu"); } catch (e) { setMsg((e as Error).message); }
  }
  return (
    <div className="actions">
      <select value={group} onChange={e => setGroup(e.target.value as Group)} aria-label="Nhóm">{(["A", "B", "C"] as const).map(g => <option key={g}>{g}</option>)}</select>
      <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Lý do (bắt buộc)" aria-label="Lý do đổi nhóm" />
      <button disabled={!ok(reason)} onClick={() => save(group)}>Chốt nhóm</button>
      {overridden && <button disabled={!ok(reason)} onClick={() => save(null)}>Bỏ sửa tay</button>}
      {msg && <span>{msg}</span>}
    </div>
  );
}

// FR-19: Ops remove / restore with a reason
export function DncToggle({ id, on, onSaved }: { id: string; on: boolean; onSaved: (d: MerchantDetail) => void }) {
  const [reason, setReason] = useState(""); const [msg, setMsg] = useState("");
  async function save() { try { onSaved(await send<MerchantDetail>("PATCH", `/merchants/${id}/dnc`, { doNotCall: !on, reason })); setReason(""); setMsg(""); } catch (e) { setMsg((e as Error).message); } }
  return (
    <div className="actions">
      <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Lý do" aria-label="Lý do đổi danh sách không gọi" />
      <button disabled={!ok(reason)} onClick={save}>{on ? "Gỡ khỏi danh sách không gọi" : "Đưa vào danh sách không gọi"}</button>
      {msg && <span>{msg}</span>}
    </div>
  );
}

function useList<T>(path: string) {
  const [items, setItems] = useState<T[]>([]); const [msg, setMsg] = useState("");
  const load = () => getJson<{ items: T[] }>(path).then(r => { setItems(r.items); setMsg(""); }, (e: Error) => setMsg(e.message));
  useEffect(() => { void load(); }, [path]);
  return { items, msg, load };
}

export function ReviewQueue({ onOpen, onChanged }: { onOpen: (id: string) => void; onChanged: () => void }) {
  const { items, msg, load } = useList<MerchantSummary>("/merchants?review=1");
  return (
    <article><h2>Hàng chờ duyệt nhóm ({items.length})</h2><p>Độ tin cậy dưới 0,7: Care lead chốt hoặc sửa nhóm, kèm lý do.</p>{msg}
      <table><thead><tr><th>Merchant</th><th>Nhóm</th><th>Luật</th><th>Tin cậy</th><th>Duyệt</th></tr></thead>
        <tbody>{items.map(x => <tr key={x.id}><td><Link onClick={() => onOpen(x.id)}>{x.storeName}</Link></td><td>{x.group}</td><td>{RULE[x.rule]} ({x.rule})</td><td>{x.confidence}</td>
          <td><GroupOverride id={x.id} current={x.group} overridden={false} onSaved={() => { void load(); onChanged(); }} /></td></tr>)}</tbody></table>
    </article>
  );
}

export function DncList({ onOpen, onChanged }: { onOpen: (id: string) => void; onChanged: () => void }) {
  const { items, msg, load } = useList<DncRow>("/dnc");
  return (
    <article><h2>Danh sách không gọi</h2>{msg}
      <table><thead><tr><th>Merchant</th><th>Trạng thái</th><th>Lý do gần nhất</th><th>Lúc</th><th></th></tr></thead>
        <tbody>{items.map(x => <tr key={x.id}><td><Link onClick={() => onOpen(x.id)}>{x.storeName}</Link></td><td>{x.doNotCall ? "Không gọi" : "Đã gỡ"}</td><td>{x.reason}</td><td>{when(x.at)}</td>
          <td><DncToggle id={x.id} on={x.doNotCall} onSaved={() => { void load(); onChanged(); }} /></td></tr>)}</tbody></table>
    </article>
  );
}

export function HandoffQueue({ onOpen }: { onOpen: (id: string) => void }) {
  const [all, setAll] = useState(false); const [by, setBy] = useState("CS demo"); const [err, setErr] = useState("");
  const { items, msg, load } = useList<HandoffRow>(`/handoffs?status=${all ? "all" : "open"}`);
  async function take(id: number) { try { await send("POST", `/handoffs/${id}/take`, { by }); setErr(""); void load(); } catch (e) { setErr((e as Error).message); } }
  return (
    <article><h2>Ca chuyển người</h2>
      <div className="actions"><label>Người nhận <input value={by} onChange={e => setBy(e.target.value)} /></label>
        <label><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} /> Hiện cả ca đã nhận</label></div>{msg}{err}
      <table><thead><tr><th>Lúc</th><th>Merchant</th><th>Chuyển tới</th><th>Lý do</th><th>Tóm tắt</th><th></th></tr></thead>
        <tbody>{items.map(h => <tr key={h.id}><td>{when(h.createdAt)}</td><td><Link onClick={() => onOpen(h.merchantId)}>{h.storeName}</Link> · nhóm {h.group}</td><td>{TO[h.to]}</td><td>{h.reason}</td><td>{h.summary}</td>
          <td>{h.takenAt ? `${h.takenBy} · ${when(h.takenAt)}` : <button disabled={!by.trim()} onClick={() => take(h.id)}>Nhận ca</button>}</td></tr>)}</tbody></table>
    </article>
  );
}
