// F8, one-time and offline: writes transcripts.json, the call library the live board replays. The JSON is committed seed data; replays never call an LLM.
// Run from the repo root: set -a; . ../.env; set +a; CLAUDE_MODEL=claude-haiku-5-5 npx tsx services/data/seed/gen-transcripts.ts [limit]
import { writeFileSync } from "node:fs";
import { z } from "zod";
import { demoNow, planTouch, type MerchantProfile } from "@mca/shared";
import { createLlm } from "../../ai/src/llm.js";
import { staticSystem } from "../../ai/src/prompts.js";
import { openDb } from "../src/db.js";
import { INBOUND_REASON } from "../src/repos/calls.js";
import { LibrarySchema, REPLAY_TOOLS, ReplayItemSchema, type ReplayItem } from "../src/replay.js";
import { HERO_IDS } from "./heroes.js";

const MODEL = process.env.CLAUDE_MODEL ?? "claude-haiku-5-5"; // R30
const OUT = new URL("./transcripts.json", import.meta.url), DAY = 86_400_000;
type Scenario = { merchant: MerchantProfile; direction: "inbound" | "outbound"; trigger: string; reason: string; topic: string };

/** Scenarios that fit the merchant's own data: about 24 inbound (5 of 6 merchants) and 2 outbound per merchant the outbound guardrails allow (~40/60). */
function scenarios(m: MerchantProfile, i: number, now: Date): Scenario[] {
  const paid = m.transactions.filter(t => t.status === "success" && now.getTime() - Date.parse(t.at) <= 2 * DAY).at(-1);
  const inbound = [
    m.openIncident && "sự cố: cửa hàng bị ảnh hưởng bởi sự cố đang mở, gọi hỏi bao giờ ổn và cần làm gì",
    !m.device.soundboxOnline && "loa offline: loa không báo tiền, nhờ làm cho loa kêu lại",
    m.device.simExpiresInDays <= 30 && `SIM hết hạn: loa báo SIM sắp hết hạn (còn ${m.device.simExpiresInDays} ngày), hỏi cách gia hạn`,
    paid && `tiền chưa về: khách vừa chuyển ${paid.amount} đồng, merchant chưa chắc tiền đã về`,
    "hộ kinh doanh: vừa đăng ký hộ kinh doanh, hỏi thủ tục cập nhật thông tin trên MoMo",
    "khiếu nại: bực vì loa báo chậm làm khách cãi nhau, muốn khiếu nại",
  ].filter((t): t is string => !!t);
  const out: Scenario[] = [];
  if (i % 6 !== 5) out.push({ merchant: m, direction: "inbound", trigger: "inbound", reason: INBOUND_REASON, topic: inbound[i % inbound.length]! });
  if (m.flags.doNotCall || m.flags.holdout || m.flags.suspectedFraud) return out; // no outbound for them, as in production
  const plan = planTouch(m, now).touch;
  const outbound = [
    plan && { trigger: plan.trigger, reason: plan.reason, topic: plan.reason },
    m.device.simExpiresInDays <= 30 && { trigger: "sim_expiring", reason: `SIM hết hạn sau ${m.device.simExpiresInDays} ngày`, topic: "nhắc gia hạn SIM loa" },
    { trigger: "scheduled", reason: "Ops hẹn gọi lại theo yêu cầu của merchant", topic: "nhắc lịch: gọi lại đúng hẹn, hỏi tiếp tình trạng loa và nhận tiền" },
    { trigger: "nurturing", reason: "Hỏi thăm trải nghiệm loa và ví", topic: "chăm sóc sau bán: hỏi thăm trải nghiệm loa và ví, nhắc tính năng hữu ích" },
  ].filter((s): s is { trigger: string; reason: string; topic: string } => !!s);
  return [...out, { merchant: m, direction: "outbound", ...outbound[0]! }, { merchant: m, direction: "outbound", ...outbound[1 + (i % (outbound.length - 1))]! }];
}

const Gen = z.object({
  lines: z.array(z.object({ role: z.enum(["agent", "merchant"]), text: z.string() })), tools: z.array(z.enum(REPLAY_TOOLS)),
  issue: z.enum(["payment_status", "soundbox", "account_hkd", "complaint", "none"]), actionTaken: z.string(), selfServiceOutcome: z.enum(["not_attempted", "succeeded", "failed"]),
  needsHuman: z.boolean(), summary: z.string(), sentiment: z.enum(["positive", "neutral", "negative"]), satisfaction1to5: z.number().int().nullable(),
});
const SYSTEM = `Bạn viết transcript mẫu, chân thực, cho tổng đài chăm sóc merchant của MoMo: một cuộc gọi điện thoại giữa trợ lý AI của MoMo (agent) và chủ cửa hàng (merchant).
Agent làm đúng các quy tắc sau (trích hướng dẫn của agent):
---
${staticSystem("").replace(/# Knowledge base[\s\S]*$/, "").trim()}
---
Yêu cầu:
- 8 đến 14 câu thoại xen kẽ, agent nói trước. Gọi đến (inbound): agent bắt máy chào kiểu tổng đài (vd "Dạ MoMo xin nghe, em chào chị Sáu bên Cơm Tấm Sườn Bà Sáu ạ"), đã có hồ sơ nên không hỏi lại tên; merchant nói vấn đề. Gọi ra (outbound): agent chào, nêu tên cửa hàng và lý do gọi trong 1 câu, rồi hỏi 1 câu.
- Merchant nói văn nói tự nhiên, ngắn, đúng tính cách suy ra từ nhóm và lý do nhóm (nhóm C: lớn tuổi hoặc không rành app; nhóm A: rành app, trả lời nhanh). Xưng hô theo salutation; nếu là "anh/chị" thì chọn anh hoặc chị theo tên chủ, rồi giữ đúng một cách gọi suốt cuộc gọi (không viết "anh chị").
- Xác thực bằng 4 số cuối CCCD (merchant đọc đúng idLast4 trong hồ sơ) TRƯỚC khi đọc số tiền, reset loa hoặc gửi đường dẫn. Thao tác thay merchant thì đọc lại và chờ đồng ý.
- Chỉ dùng dữ liệu trong hồ sơ. Không bịa số điện thoại, địa chỉ, tên người khác, mã giao dịch. Không nói giờ phút cụ thể (nói "vừa rồi", "sáng nay").
- Kết thúc đúng quy tắc: đã xử lý xong thì hỏi mức yên tâm trên 5 đúng một lần; đã chuyển người thì không hỏi. Câu cuối của agent là lời chào.
- tools: các tool agent đã gọi, theo thứ tự. summary tối đa 2 câu (≤ 250 ký tự), đủ để nhân viên đọc không cần hỏi lại. actionTaken 1 câu ngắn. sentiment = thái độ merchant cuối cuộc gọi. satisfaction1to5 = con số merchant nói, không có thì null.`;

function facts(m: MerchantProfile) {
  return { storeName: m.storeName, ownerName: m.ownerName, salutation: m.salutation ?? "anh/chị", industry: m.industry, district: m.district, idLast4: m.idLast4,
    group: m.segment?.group, groupReasons: m.segment?.reasons, appOpenDays30: m.appOpenDays30, ownerBirthYear: m.ownerBirthYear,
    device: m.device, openIncident: m.openIncident ? { title: m.openIncident.title, approvedMessage: m.openIncident.approvedMessage, etaText: m.openIncident.etaText } : null };
}

async function main() {
  const now = demoNow(), db = openDb(":memory:", () => now); // 12:00 VN: inside the call window; seed facts are relative to "now", so they hold at runtime too
  const all = db.repos.profile.list().filter(m => !HERO_IDS.has(m.id)).flatMap((m, i) => scenarios(m, i, now));
  const todo = all.slice(0, Number(process.argv[2] ?? all.length));
  const llm = createLlm(undefined, MODEL), out: ReplayItem[] = [];
  console.log(`model ${MODEL}: ${todo.length} transcripts (${todo.filter(s => s.direction === "inbound").length} inbound)`);
  let next = 0;
  async function worker() {
    for (let k = next++; k < todo.length; k = next++) {
      const s = todo[k]!, id = `T-${String(k + 1).padStart(3, "0")}`;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const g = await llm.parse({ effort: "low", schema: Gen, system: SYSTEM,
            user: `Hồ sơ merchant (JSON): ${JSON.stringify(facts(s.merchant))}\nCuộc gọi cần viết: ${JSON.stringify({ direction: s.direction === "inbound" ? "gọi đến (inbound)" : "gọi ra (outbound)", reason: s.reason, topic: s.topic })}` });
          out.push(ReplayItemSchema.parse({ ...g, id, merchantId: s.merchant.id, direction: s.direction, trigger: s.trigger, reason: s.reason }));
          console.log(id, s.merchant.id, s.direction, s.trigger, `${g.lines.length} lines`);
          break;
        } catch (e) { console.warn(id, `attempt ${attempt}:`, (e as Error).message.slice(0, 200)); }
      }
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker));
  const library = LibrarySchema.parse(out.sort((a, b) => a.id.localeCompare(b.id)));
  writeFileSync(OUT, JSON.stringify(library, null, 1) + "\n");
  console.log(`wrote ${library.length}/${todo.length}`);
  db.close();
}
await main();
