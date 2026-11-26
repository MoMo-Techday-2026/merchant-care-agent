import { useEffect, useState } from "react";
import { nextNurtureAt, CONFIG, type MerchantDetail } from "@mca/shared";
import { CallPanel } from "./CallPanel.js";
import { GroupOverride, DncToggle } from "./Manage.js";
import { getJson, postJson } from "./api.js";
import { RULE, TO, trig, when } from "./labels.js";

const KIND = { group_override: "Care lead đổi nhóm", group_auto: "Tự đổi nhóm", dnc_on: "Vào DS không gọi", dnc_off: "Gỡ khỏi DS không gọi" } as const;

export function MerchantView({ id, rev, onChanged }: { id: string; rev: number; onChanged: () => void }) {
  const [d, setD] = useState<MerchantDetail>(); const [err, setErr] = useState("");
  const [call, setCall] = useState<null | { direction: "outbound" | "inbound"; reason: string; key: number }>(null);
  const [why, setWhy] = useState("");
  const load = () => getJson<MerchantDetail>(`/merchants/${id}`).then(x => { if (x.merchant.id === id) { setD(x); setErr(""); } }, (e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, [id, rev]);
  useEffect(() => { setCall(null); setWhy(""); }, [id]); // a call panel belongs to one merchant
  if (!d) return <p className="warn">{err || "Đang tải…"}</p>;
  const { merchant: m, decision, audit } = d;
  const saved = (x: MerchantDetail) => { setD(x); onChanged(); };
  return (
    <article className="profile">
      {err && <p className="warn">{err}</p>}
      <h2>{m.storeName} <small>{m.id} · {m.district}</small></h2>
      <p><b>Nhóm {m.segment?.group}</b> ({m.segment ? `${RULE[m.segment.rule]}, ` : ""}tin cậy {m.segment?.confidence}) — {m.segment?.reasons.join("; ")}
        {m.groupOverride && <span> · Care lead đã chốt: {m.groupOverride.reason}</span>}
        {m.segment && m.segment.confidence < 0.7 && !m.groupOverride && <span className="warn"> · chờ Care lead duyệt</span>}</p>
      <GroupOverride key={`${m.id}-${m.segment?.group}-${!!m.groupOverride}`} id={m.id} current={m.segment?.group} overridden={!!m.groupOverride} onSaved={saved} />
      <button onClick={async () => { try { setWhy((await postJson<{ text: string }>("/segment/explain", { merchantId: m.id })).text); } catch (e) { setWhy((e as Error).message); } }}>Vì sao nhóm này?</button>
      {why && <p className="why">{why}</p>}
      <ul>
        <li>Tự xử lý 180 ngày: {m.selfServe.success180} thành công · {m.selfServe.fail180} thất bại · FO {m.selfServe.foVisits180}</li>
        <li>Loa: {m.device.soundboxOnline ? "online" : `offline ${m.device.offlineSinceDays} ngày`} · SIM còn {m.device.simExpiresInDays} ngày · sentiment {m.sentimentHistory}</li>
        <li>CCCD (giả lập — dùng để thử xác thực): {m.idLast4}</li>
        <li>Cờ: {[m.flags.doNotCall && "không gọi", m.flags.holdout && "Holdout", m.flags.suspectedFraud && "nghi gian lận"].filter(Boolean).join(", ") || "—"}</li>
        <li>Lần chạm kế tiếp: {decision.touch ? `${decision.touch.reason} → ${decision.touch.channel === "ai_call" ? "AI gọi" : "tin in-app"}` : `không chạm (${decision.skipped ?? "chưa đến kỳ"})${!decision.skipped && m.lastProactiveTouchAt ? ` · hỏi thăm lại ~${nextNurtureAt(m).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", timeZone: "Asia/Ho_Chi_Minh" })} (${CONFIG.cadenceDays[m.sentimentHistory]} ngày, sentiment ${m.sentimentHistory})` : ""}`}</li>
      </ul>
      <DncToggle key={`${m.id}-${m.flags.doNotCall}`} id={m.id} on={m.flags.doNotCall} onSaved={saved} />
      <div className="actions">
        <button disabled={!decision.touch || decision.touch.channel !== "ai_call"} onClick={() => setCall({ direction: "outbound", reason: decision.touch!.reason, key: Date.now() })}>Gọi theo đề xuất</button>
        <button onClick={() => setCall({ direction: "inbound", reason: "Merchant gọi tổng đài", key: Date.now() })}>Giả lập merchant gọi đến</button>
      </div>
      {call && <CallPanel key={call.key} merchant={m} direction={call.direction} reason={call.reason} onDone={() => { void load(); onChanged(); }} />}
      <h3>Lịch sử cuộc gọi</h3>
      <ol>{[...m.callLog].reverse().map(c => <li key={c.id}>{when(c.startedAt)} · {c.direction === "outbound" ? "gọi ra" : "gọi đến"} · {c.enrich?.summary ?? c.reason ?? trig(c.trigger)}{c.handedOff ? ` · chuyển ${TO[c.handedOff.to]}` : ""}</li>)}</ol>
      <h3>Lịch sử thay đổi</h3>
      <ol>{audit.map(a => <li key={a.id}>{when(a.at)} · {KIND[a.kind]} {a.before ?? ""} → {a.after ?? ""} · {a.reason}</li>)}</ol>
    </article>
  );
}
