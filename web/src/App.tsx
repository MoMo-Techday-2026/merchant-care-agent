import { useState } from "react";
import { useMerchants } from "./store.js";
import { MerchantView } from "./MerchantView.js";
import { Incident } from "./Incident.js";
import { ReviewQueue, DncList, HandoffQueue } from "./Manage.js";
import { getCode, setCode, send } from "./api.js";
import { trig } from "./labels.js";

type Tab = "merchant" | "review" | "dnc" | "handoffs";
const TABS: [Tab, string][] = [["merchant", "Merchant"], ["review", "Duyệt nhóm"], ["dnc", "Không gọi"], ["handoffs", "Chuyển người"]];

export function App() {
  const { items, incidentOpen, error, reload } = useMerchants();
  const [tab, setTab] = useState<Tab>("merchant");
  const [sel, setSel] = useState<string>();
  const [code, setC] = useState(getCode());
  const [rev, setRev] = useState(0); // bump → open views refetch
  const [msg, setMsg] = useState("");
  const id = sel ?? items[0]?.id;
  const changed = () => { void reload(); setRev(r => r + 1); };
  const open = (mid: string) => { setSel(mid); setTab("merchant"); };
  const count = (g: string) => items.filter(x => x.group === g).length;
  async function reset() { try { await send("POST", "/reset"); setMsg(""); changed(); } catch (e) { setMsg((e as Error).message); } }
  return (
    <div className="app">
      <aside>
        <label>Mã truy cập <input value={code} onChange={e => { setC(e.target.value); setCode(e.target.value); }} onBlur={changed} /></label>
        {(error || msg) && <p className="warn">{error || msg}</p>}
        <p>Nhóm A {count("A")} · B {count("B")} · C {count("C")}</p>
        <button onClick={reset}>Reset dữ liệu demo</button>
        <Incident count={items.length} open={incidentOpen} onChange={changed} />
        <nav className="tabs">{TABS.map(([t, label]) => <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{label}</button>)}</nav>
        <ul>{items.map(x => (
          <li key={x.id} className={x.id === id ? "on" : ""}><button className="link" onClick={() => open(x.id)}>
            <b>{x.storeName}</b> <span className={`g${x.group}`}>{x.group}</span>{x.touch && <em> · {trig(x.touch.trigger)}</em>}</button></li>))}</ul>
      </aside>
      <main>
        {tab === "merchant" && id && <MerchantView id={id} rev={rev} onChanged={changed} />}
        {tab === "review" && <ReviewQueue key={rev} onOpen={open} onChanged={changed} />}
        {tab === "dnc" && <DncList key={rev} onOpen={open} onChanged={changed} />}
        {tab === "handoffs" && <HandoffQueue key={rev} onOpen={open} />}
      </main>
      <footer>Dữ liệu giả lập · Merchant Care Agent · Tech Day 2026</footer>
    </div>
  );
}
