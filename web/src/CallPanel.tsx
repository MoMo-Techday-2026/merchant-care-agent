import { useEffect, useRef, useState } from "react";
import type { CallFinished, CallView, Handoff, MerchantProfile } from "@mca/shared";
import { post, postJson, getJson, errMsg } from "./api.js";
import { readSse } from "./sse.js";
import { settle, finalizeStep, onRejected } from "./turn.js";
import { speak, listenOnce, sttSupported } from "./voice.js";
import { TO } from "./labels.js";

type Line = { role: "agent" | "merchant" | "tool"; text: string };
type Turn = "ok" | "busy" | "lost";
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
export function CallPanel({ merchant, direction, reason, onDone }: { merchant: MerchantProfile; direction: "outbound" | "inbound"; reason: string; onDone: () => void }) {
  const [lines, setLines] = useState<Line[]>([]);      // committed on the server
  const [pending, setPending] = useState<Line[]>([]);  // this turn, shown live; dropped on busy (CR-A#3)
  const [status, setStatus] = useState("Sẵn sàng");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [retryText, setRetryText] = useState<string | null | undefined>(undefined); // undefined = nothing to retry
  const st = useRef({ callId: crypto.randomUUID(), seq: 0, ended: false });
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []); // stop polling after unmount
  const done = (f: CallFinished) => { st.current.ended = true; setLines(l => [...l, { role: "tool", text: `Enrich: ${f.enrich.summary} · nhóm ${f.groupBefore} → ${f.groupAfter}` }]); setStatus("Đã kết thúc"); onDone(); };

  // R36: the call is over but `enriched` never arrived. Poll GET /calls/:id (~1.5s, cap ~30s) until `finished`; POST /end at most once (it counts toward the daily cap); a 409 call_busy means the server is finishing it, keep polling.
  async function awaitFinished() {
    setStatus("Đang ghi kết quả…");
    let endTried = false;
    for (let i = 0; i < 20 && alive.current; i++) {
      const c = await getJson<CallView>(`/calls/${st.current.callId}`).catch(() => null);
      if (!alive.current) return;
      if (c) {
        const step = finalizeStep(c, endTried);
        if (step === "done") return done(c.finished!);
        if (step === "end") {
          endTried = true;
          const r = await post(`/calls/${st.current.callId}/end`, {}).catch(() => null);
          if (!alive.current) return;
          if (r?.ok) return done(await r.json() as CallFinished);
        }
      }
      await sleep(1500);
    }
    if (alive.current) setStatus("Chưa ghi được kết quả, tải lại trang để xem");
  }

  // CR-A#2: stream closed without `end` → read back what the server committed. Returns true if the turn was committed.
  async function resync(prevSeq: number): Promise<boolean> {
    const c = await getJson<CallView>(`/calls/${st.current.callId}`).catch(() => null);
    if (!c) { setStatus("Mất kết nối, bấm Thử lại"); return false; }
    st.current.seq = c.seq; st.current.ended = c.ended; setLines(c.transcript);
    if (c.finished) done(c.finished); else if (c.ended) await awaitFinished(); else setStatus(c.seq > prevSeq ? "Mất kết nối, đã đồng bộ lại" : "Mất kết nối, bấm Thử lại");
    return c.seq > prevSeq;
  }

  async function agentTurn(utterance: string | null): Promise<Turn> {
    const s = st.current, local: Line[] = [];
    const push = (l: Line) => { local.push(l); setPending([...local]); };
    if (utterance) push({ role: "merchant", text: utterance });
    setStatus("Agent đang trả lời…"); setRetryText(undefined);
    // post threw (429/network) or the server rejected: drop the pending line; later turns offer retry, a first turn gets its start buttons back
    const fail = (msg: string): never => { setPending([]); if (s.seq > 0) setRetryText(utterance); throw new Error(msg); };
    const res = await post("/call/turn", { callId: s.callId, merchantId: merchant.id, direction, utterance, seq: s.seq }).catch((e: Error) => fail(e.message || "Mất kết nối"));
    if (!res.ok) {
      const e = await res.json().catch(() => ({})) as { error?: string };
      setPending([]);
      const act = onRejected(e.error);
      if (act === "resync") { setStatus(errMsg(e.error, res.status)); if (!(await resync(s.seq)) && s.seq > 0) setRetryText(utterance); return "lost"; }
      if (act === "retry") { setRetryText(utterance); throw new Error(errMsg(e.error, res.status)); }
      return fail(errMsg(e.error, res.status));
    }
    const events: [string, Record<string, unknown>][] = []; let chain = Promise.resolve(); let fin: CallFinished | undefined;
    await readSse(res, (ev, d) => {
      const e = d as Record<string, unknown>; events.push([ev, e]);
      if (ev === "say") { const t = e.text as string; push({ role: "agent", text: t }); chain = chain.then(() => speak(t)); }
      if (ev === "tool") push({ role: "tool", text: `${e.name} ${e.isError ? "✗" : "✓"}` });
      if (ev === "handoff") { const h = e.handoff as Handoff; push({ role: "tool", text: `Chuyển ${TO[h.to]}: ${h.reason}` }); }
      if (ev === "error") push({ role: "tool", text: e.code === "busy" ? "Hệ thống bận, thử lại" : "Lỗi agent, đã chuyển người" });
      if (ev === "enriched") fin = e as unknown as CallFinished;
    }).catch(() => { /* dropped socket: settle() reports lost */ });
    await chain; // shortcut: lines spoken before a busy error are spoken again on retry; buffer audio per turn if judges notice
    const out = settle(events); setPending([]);
    if (out.kind === "busy") { setRetryText(utterance); setStatus("Hệ thống bận, bấm Thử lại"); return "busy"; }
    if (out.kind === "lost") { if (!(await resync(s.seq))) setRetryText(utterance); return "lost"; }
    setLines(l => [...l, ...local]); s.seq = out.seq; s.ended = out.ended;
    if (fin) done(fin); else if (s.ended) await awaitFinished(); else setStatus("Đến lượt merchant");
    return "ok";
  }

  const turnAuto = async (u: string | null): Promise<Turn> => { const r = await agentTurn(u); return r === "busy" ? agentTurn(u) : r; }; // auto-play retries busy once

  async function run(mode: "live" | "auto") {
    setBusy(true);
    try {
      const first = direction === "outbound" ? null : input.trim() || null;
      if ((mode === "auto" ? await turnAuto(first) : await agentTurn(first)) !== "ok") return;
      setInput("");
      if (mode === "auto") {
        for (let i = 0; i < 12 && !st.current.ended; i++) {
          const { utterance } = await postJson<{ utterance: string }>("/merchant-sim", { callId: st.current.callId });
          if ((await turnAuto(utterance)) !== "ok") return;
        }
        if (!st.current.ended) done(await postJson<CallFinished>(`/calls/${st.current.callId}/end`, {}));
      }
    } catch (err) { setStatus((err as Error).message); } finally { setBusy(false); }
  }
  async function reply(text: string) { if (!text.trim()) return; setBusy(true); try { if ((await agentTurn(text.trim())) === "ok") setInput(""); } catch (err) { setStatus((err as Error).message); } finally { setBusy(false); } }
  async function mic() { setListening(true); try { await reply(await listenOnce()); } catch (err) { setStatus((err as Error).message); } finally { setListening(false); } }
  async function again() { setBusy(true); try { await agentTurn(retryText ?? null); } catch (err) { setStatus((err as Error).message); } finally { setBusy(false); } }

  const shown = [...lines, ...pending], started = shown.length > 0 || st.current.seq > 0;
  return (
    <section className="call">
      <header><b>{direction === "outbound" ? "MoMo gọi ra" : "Merchant gọi đến"}</b> · {reason} · <i>{status}</i></header>
      <div className="lines">{shown.map((l, i) => <p key={i} className={l.role}>{l.role === "tool" ? `⚙ ${l.text}` : l.text}</p>)}</div>
      {direction === "inbound" && !started && <input value={input} onChange={e => setInput(e.target.value)} placeholder='Vd: "tiền 200 nghìn lúc nãy về chưa em"' aria-label="Câu đầu của merchant" />}
      {!started && retryText === undefined && <div className="actions">
        <button disabled={busy} onClick={() => run("live")}>{direction === "outbound" ? "Bắt đầu gọi (Live)" : "Gửi câu đầu (Live)"}</button>
        <button disabled={busy} onClick={() => run("auto")}>Auto-play (AI đóng merchant)</button>
      </div>}
      {retryText !== undefined && !busy && !st.current.ended && <div className="actions"><button onClick={again}>Thử lại (cùng câu)</button></div>}
      {started && !st.current.ended && retryText === undefined && <div className="actions">
        <input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === "Enter" && !busy && reply(input)} placeholder="Gõ câu của merchant…" aria-label="Câu của merchant" />
        <button disabled={busy} onClick={() => reply(input)}>Gửi</button>
        {sttSupported() && <button disabled={busy || listening} onClick={mic} aria-label="Nói bằng micro">🎙 Nói</button>}
      </div>}
    </section>
  );
}
