// Optional live smoke of the four agents with the REAL model (not in the default test suite; it costs a few model calls).
//   npm run smoke:agents                      local: starts api/index.ts in this process on a fresh in-memory DB, every model forced to haiku
//                                             (needs ANTHROPIC_API_KEY in the environment, e.g. `set -a; . ../.env; set +a`)
//   npm run smoke:agents -- --url <base>      a running server (its own models); ACCESS_CODE from the environment
//   npm run smoke:agents -- --vercel <url>    a protected Vercel deployment, through `vercel curl` (run from a folder linked to the project)
// Prints pass/fail and seconds per agent; never prints a key, a token or the access code. Exit code 1 when a flow fails.
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const HAIKU = "claude-haiku-5-5";
type Res = { status: number; text: string; json: () => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
let send: (method: string, path: string, body?: unknown) => Promise<Res>;
let local: { regroup: () => Promise<string> } | undefined;

async function setup(): Promise<string> {
  const remote = arg("--url"), vercel = arg("--vercel");
  if (vercel) {
    const run = promisify(execFile);
    send = async (method, path, body) => {
      const args = ["curl", path, "--deployment", vercel, "--yes", "--", "-s", "-X", method, "-H", "content-type: application/json", "-H", `x-access-code: ${process.env.ACCESS_CODE ?? ""}`,
        ...(body === undefined ? [] : ["--data-binary", JSON.stringify(body)]), "-w", "\n%{http_code}"];
      const { stdout } = await run("vercel", args, { maxBuffer: 20 * 1024 * 1024, timeout: 180_000 });
      const i = stdout.lastIndexOf("\n"), text = stdout.slice(0, i);
      return { status: Number(stdout.slice(i + 1)), text, json: () => JSON.parse(text) };
    };
    return `${vercel} (vercel curl)`;
  }
  let base = remote;
  if (!base) {
    if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set: load it into the environment or pass --url / --vercel");
    for (const k of ["CLAUDE_MODEL", "AUTO_MODEL", "JUDGE_MODEL", "SIM_MODEL"]) process.env[k] = HAIKU; // before the modules read them
    process.env.ACCESS_CODE ||= crypto.randomUUID(); process.env.TTS_DISABLED = "1"; process.env.SIM_TRAFFIC = "off";
    const { createRuntime } = await import("../../api/index.js");
    const rt = await createRuntime({ dbPath: ":memory:" });
    const server = createServer(rt.handler).listen(0, "127.0.0.1");
    await new Promise(r => server.once("listening", r)); server.unref();
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const { handleSignal } = await import("../ai/src/agents/orchestrator.js"), { createLlm } = await import("../ai/src/llm.js");
    // call_regrouped has no public trigger (it follows a call whose result changed the group): run the job itself on the real model
    local = { regroup: () => handleSignal(createLlm(undefined, HAIKU), { type: "call_regrouped", regroup: { before: { label: "Cần hướng dẫn, nghiêng tự làm được", level: "Cao", pct: 88, queued: false, route: "call" },
      after: { label: "Tự làm được", level: "Trung bình", pct: 74, queued: false, route: "notify" }, changed: ["group", "band", "route"], threshold: 70, signals: ["Gia hạn SIM: Tự trước hạn (điểm cộng)"],
      template: "Sau cuộc gọi, luật chấm lại: Cần hướng dẫn, nghiêng tự làm được (Cao 88%) → Tự làm được (Trung bình 74%) về khả năng tự xử lý." } }, AbortSignal.timeout(60_000)) };
  }
  send = async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: { "content-type": "application/json", "x-access-code": process.env.ACCESS_CODE ?? "" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, text, json: () => JSON.parse(text) };
  };
  return remote ?? "local (in-process, haiku)";
}

const rows: { agent: string; flow: string; ok: boolean; s: string; detail: string }[] = [];
async function flow(agent: string, name: string, f: () => Promise<string>) {
  const t = performance.now();
  try { const detail = await f(); rows.push({ agent, flow: name, ok: true, s: ((performance.now() - t) / 1000).toFixed(1), detail }); }
  catch (e) { rows.push({ agent, flow: name, ok: false, s: ((performance.now() - t) / 1000).toFixed(1), detail: (e instanceof Error ? e.message : String(e)).slice(0, 160) }); }
}
const must = (c: unknown, msg: string) => { if (!c) throw new Error(msg); };
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

async function main() {
  const target = await setup();
  console.log(`smoke:agents → ${target}`);
  await flow("Điều phối", "1 merchant_registered", async () => {
    const tag = Date.now().toString().slice(-7);
    const r = await send("POST", "/api/v1/merchants", { storeName: `Quán Thử Nghiệm ${tag}`, industry: "Ăn uống", businessType: "Hộ kinh doanh", ownerName: "Lê Thị Thử", phone: `097${tag}`,
      province: "Hà Nội", district: "Quận Đống Đa", ward: "", street: "", houseNumber: "", addressType: "Địa chỉ cố định", operator: "Chủ cửa hàng", purchaseChannel: "Qua Sale", acceptedTerms: true });
    must(r.status === 201, `đăng ký ${r.status}`);
    const id = r.json().id as string;
    for (let i = 0; i < 90; i++) {
      const o = (await send("GET", `/api/v1/merchants/${id}`)).json().row.orchestration as { status: string; note: string };
      if (o.status === "done") return `ghi chú ${o.note.length} ký tự`;
      if (o.status === "fallback") throw new Error("agent trả câu mẫu (fallback)");
      await wait(1000);
    }
    throw new Error("quá 90 s chưa có ghi chú");
  });
  await flow("Callbot + Cập nhật hồ sơ", "2 cuộc gọi đến ngắn", async () => {
    const callId = crypto.randomUUID(), merchantId = "M-000003";
    const t = await send("POST", "/api/ai/calls/turn", { callId, merchantId, direction: "inbound", utterance: "Alo em, cho chị hỏi dùng loa có mất phí hằng tháng không?", seq: 0 });
    must(t.status === 200, `lượt nói ${t.status}`);
    must(/event: say/.test(t.text) && /event: end/.test(t.text) && !/event: error/.test(t.text), "lượt nói không có câu trả lời hoặc có lỗi");
    const e = await send("POST", `/api/ai/calls/${callId}/end`, {});
    must(e.status === 200 && e.json().enrich?.summary, `kết thúc ${e.status}`);
    return `Enrich: "${String(e.json().enrich.summary).slice(0, 60)}"`;
  });
  await flow("Đánh giá", "2b điểm chấm độc lập", async () => {
    const calls = (await send("GET", "/api/v1/calls?merchantId=M-000003&limit=5")).json().items as { id: string; source: string }[];
    const id = calls.find(c => c.source === "live")?.id; must(id, "không thấy cuộc gọi vừa xong");
    for (let i = 0; i < 60; i++) { const j = (await send("GET", `/api/v1/calls/${id}`)).json().judge; if (j) return `điểm tổng ${j.overall}/5`; await wait(1000); }
    throw new Error("quá 60 s chưa có điểm");
  });
  await flow("Điều phối", "4 incident_created (chỉ soạn)", async () => {
    const inc = ((await send("GET", "/api/v1/incidents")).json().items as { id: string; status: string; severity: string; title: string; description: string; etaText: string; affectedCount: number }[])
      .find(i => i.status === "PENDING_APPROVAL" && i.severity === "P1");
    must(inc, "không có sự cố P1 đang chờ duyệt");
    const r = await send("POST", "/api/ai/incidents/draft", { incident: { title: inc!.title, description: inc!.description, etaText: inc!.etaText }, affectedCount: inc!.affectedCount, incidentId: inc!.id });
    must(r.status === 200, `soạn ${r.status} ${r.text.slice(0, 80)}`);
    const d = r.json(); must(d.note && d.speakerText && d.inAppTitle && d.inAppBody && d.callScript, "thiếu trường");
    return `lời giải thích: "${String(d.note).slice(0, 70)}…"`;
  });
  await flow("Điều phối", "3 call_regrouped", async () => {
    if (!local) throw new Error("bỏ qua: không có đường công khai, chỉ chạy được ở chế độ cục bộ");
    const note = await local.regroup();
    return `"${note.slice(0, 70)}…"`;
  });
  for (const r of rows) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.agent.padEnd(26)} ${r.flow.padEnd(32)} ${r.s.padStart(6)} s  ${r.detail}`);
  process.exitCode = rows.every(r => r.ok) ? 0 : 1;
}
main().catch(e => { console.error("smoke_failed", e instanceof Error ? e.message : e); process.exitCode = 1; });
