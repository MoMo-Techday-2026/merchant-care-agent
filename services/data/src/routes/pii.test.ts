import { readFileSync } from "node:fs";
import { afterEach, describe, it, expect, vi } from "vitest";
import request from "supertest";
import { createApp } from "@mca/http";
import { demoNow, type NewMerchantBody } from "@mca/shared";
import { registerPublic } from "./public.js";
import { openDb } from "../db.js";
import { rows } from "../repos/ctx.js";
import { clean, maskSecrets, redact } from "../pii.js";

// The shared access code is not an identity (every user holds it): no public response may carry verify_caller's secret (CCCD last 4) or a full phone.
const H = { "x-access-code": "c" };
const SAY = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];
const WORD: Record<string, string> = { ...Object.fromEntries(SAY.map((w, i) => [w, String(i)])), mốt: "1", tư: "4", lăm: "5" };
/** The digits a text says, numerals and Vietnamese digit words alike; any other word, or punctuation other than , . -, breaks the run. */
const digitsOf = (s: string) => s.normalize("NFC").toLowerCase().split(/[^\s,.\-\p{L}\p{M}\d]+/u)
  .map(seg => (seg.match(/\d+|[\p{L}\p{M}]+/gu) ?? []).map(t => /\d/.test(t) ? t : WORD[t] ?? "|").join("")).join("|");
const spell = (d: string) => [...d].map(c => SAY[Number(c)]).join(" ");
const ISO = /^\d{4}-\d\d-\d\d(T|$)/;

function leaks(v: unknown, secret: Map<string, string>, phones: string[], path = "$", mid?: string): string[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => leaks(x, secret, phones, `${path}[${i}]`, mid));
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>, here = typeof o.merchantId === "string" ? o.merchantId : typeof o.id === "string" && secret.has(o.id) ? o.id : mid;
    return Object.entries(o).flatMap(([k, x]) => [...(/idlast4|id_last4|cccd/i.test(k) ? [`${path}.${k} (key)`] : []), ...leaks(x, secret, phones, `${path}.${k}`, here)]);
  }
  if (typeof v !== "string" || /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)) return []; // a call id (UUID) is not a phone even when its hex holds 0 + 9 digits
  const out: string[] = [], s = secret.get(mid ?? "");
  if (/(?<!\d)0\d{9}(?!\d)/.test(v.replace(/[ .-]/g, "")) || phones.some(p => v.includes(p))) out.push(`${path} phone: ${v}`);
  if ([...secret.values()].includes(v.trim())) out.push(`${path} idLast4 value: ${v}`);
  if (s && !ISO.test(v) && digitsOf(v).includes(s)) out.push(`${path} says ${mid}'s idLast4: ${v.slice(0, 80)}`);
  return out;
}

const REG: NewMerchantBody = { storeName: "Bánh Mì Cô Hoa", industry: "Ăn uống", businessType: "Hộ kinh doanh", ownerName: "Phạm Thị Hoa", phone: "0912345678",
  province: "TP. Hồ Chí Minh", district: "Quận 10", ward: "Phường 12", street: "Ba Tháng Hai", houseNumber: "215A", addressType: "Địa chỉ cố định", operator: "Chủ cửa hàng",
  purchaseChannel: "Tự mua in-app", serial: "MM26-PII-0001", model: "Y6W", acceptedTerms: true };

describe("PII at the public API", () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  it("no endpoint returns idLast4 (as a key, a value, or read out in a transcript / summary) or an unmasked phone", { timeout: 60_000 }, async () => {
    vi.stubEnv("REPLAY_ACTIVE", "8"); // replays on: the seeded library has merchants reading their real CCCD digits
    const clock = { t: demoNow().getTime() };
    const db = openDb(":memory:", () => new Date(clock.t));
    const app = createApp({ accessCode: "c", dailyCap: 10_000, perMinute: 10_000, mount: "/api/v1", routes: r => registerPublic(r, db) });
    const get = async (p: string) => (await request(app).get(`/api/v1${p}`).set(H).expect(200)).body;
    const { id: reg } = (await request(app).post("/api/v1/merchants").set(H).send(REG).expect(201)).body as { id: string };
    const ms = rows<{ id: string; s: string; phone: string }>(db.raw, "SELECT id, id_last4 AS s, phone FROM merchants");
    const secret = new Map(ms.map(m => [m.id, m.s])), phones = ms.map(m => m.phone), hero = "M-H00002", s = secret.get(hero)!, heroPhone = ms.find(m => m.id === hero)!.phone;

    // a live call where the merchant reads the secret, verify_caller gets it, and Enrich echoes it in the summary
    db.repos.calls.commitTurn("pii-call", { expectedSeq: 0, merchantId: hero, direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", startedAt: new Date(clock.t).toISOString(),
      agentState: {}, lines: [{ role: "agent", text: "Dạ chị đọc giúp em 4 số cuối CCCD ạ." }, { role: "merchant", text: `Dạ ${spell(s)}.` }, { role: "merchant", text: `${s} nha em, số điện thoại ${heroPhone}` }],
      actions: [{ tool: "verify_caller", input: { idLast4: s }, result: JSON.stringify({ verified: true }) }], ended: true, patch: {} });
    db.repos.calls.finish("pii-call", { enrich: { issue: "payment_status", actionTaken: `Xác thực CCCD ${s}`, selfResolved: true, needsHuman: false, summary: `Đã xác thực ${s}, đọc giao dịch`,
      sentiment: "positive", satisfaction1to5: 5, doNotCallRequested: false }, enrichFailed: false });
    const raw = db.repos.calls.get("pii-call")!; // internal view keeps what the ai-service needs
    expect(raw.actions[0]!.input).toEqual({ idLast4: s });
    // the after-call explanation (Điều phối, call_regrouped) repeating the secret and the phone: stored through clean(), shown in the merchant's change log
    expect(db.repos.calls.saveRegroupNote("pii-call", { note: `Sau cuộc gọi luật chấm lại B → C; merchant đọc ${spell(s)} (${s}), số ${heroPhone}`, by: "agent", before: "B", after: "C" })).toEqual({ saved: true });

    const found: string[] = [], seenCalls = new Set<string>();
    let masked = 0;
    const walk = async (p: string, mid?: string) => { const b = await get(p); masked += JSON.stringify(b).split("••••").length - 1; found.push(...leaks(b, secret, phones, p, mid)); };
    const walkCalls = async () => {
      const ids = [...(await get("/calls?limit=100")).items, ...(await get("/calls/active")).items].map((c: { id: string }) => c.id).filter(id => !seenCalls.has(id));
      for (const id of ids) { seenCalls.add(id); await walk(`/calls/${id}`); }
    };
    for (const p of ["/master-data/catalog", "/merchants", "/merchants?review=1", "/merchants/lookup?q=802", `/merchants/lookup?q=${heroPhone}`, "/merchants/lookup?q=M-H00001", "/dnc",
      "/calls", "/calls/active", "/notifications", "/handoffs?status=all", "/settings", "/users", "/incidents", "/incidents/catalog", "/views/dashboard", "/views/care", "/views/merchant-insights", "/views/merchant-insights/list?kind=problem&key=speaker_offline&period=30", "/views/merchant-insights/list?kind=churn&key=complaint&period=30", "/views/care/list?status=done&all=1", "/views/care/list?status=notContacted&all=1", "/schedules", "/threshold"]) await walk(p);
    for (let page = 1; ; page++) { const b = await get(`/master-data?size=50&page=${page}`); found.push(...leaks(b, secret, phones, `/master-data p${page}`)); if (page * 50 >= b.total) break; }
    for (const id of secret.keys()) { await walk(`/merchants/${id}`, id); await walk(`/merchants/${id}/timeline`, id); }
    for (const { id } of (await get("/incidents")).items as { id: string }[]) await walk(`/incidents/${id}`);
    found.push(...leaks((await request(app).post("/api/v1/incidents/plan").set(H).send({ incidentId: "INC-2026-1125-04" }).expect(200)).body, secret, phones, "POST /incidents/plan"));
    found.push(...leaks((await request(app).post("/api/v1/incidents/plan").set(H).send({ scope: { merchantIds: [hero, reg] }, severity: "P1" }).expect(200)).body, secret, phones, "POST /incidents/plan scope"));
    expect(JSON.stringify(await get(`/merchants/${hero}`))).toContain("Sau cuộc gọi luật chấm lại B → C"); // the note is there, and was scanned by the walk above
    found.push(...leaks((await request(app).patch(`/api/v1/merchants/${hero}/group`).set(H).send({ group: "C", reason: "Kiểm tra PII", by: "QC" }).expect(200)).body, secret, phones, "PATCH group", hero));
    // replays (seeded transcripts read the merchant's real CCCD digits) over a day of the replay schedule
    const before = masked;
    for (let k = 0; k < 9; k++, clock.t += 3 * 3_600_000) { await walk("/calls/active"); await walkCalls(); }

    expect(found).toEqual([]);
    expect(seenCalls.size).toBeGreaterThan(50);
    expect(masked - before).toBeGreaterThan(5); // the sweep did show replayed lines with the digits, redacted
    // still useful: masked phones, last-3 search, the registration's master data
    expect((await get("/merchants/lookup?q=802")).items.map((x: { id: string }) => x.id)).toContain("M-H00002");
    const d = await get(`/merchants/${reg}`);
    expect(d.merchant).toMatchObject({ phone: "09xx xxx 678", master: { profile: { phone: "09xx xxx 678", walletId: `••••${reg.slice(-4)}` } } });
    const v = await get("/calls/pii-call");
    expect(v.transcript.map((l: { text: string }) => l.text)).toEqual(["Dạ chị đọc giúp em 4 số cuối CCCD ạ.", "Dạ ••••.", "•••• nha em, số điện thoại 09xx xxx 802"]);
    expect(v.actions).toEqual([{ tool: "verify_caller", result: JSON.stringify({ verified: true }) }]);
  });

  it("redact: masks the secret read as digits or Vietnamese words and full phones, leaves other numbers", () => {
    expect(redact("Dạ một, không, bảy, bốn ạ", "1074")).toBe("Dạ •••• ạ");
    expect(redact("Bốn số 1074 nha em", "1074")).toBe("Bốn số •••• nha em");
    expect(redact("Mười giờ 30, khoản 200.000 đồng, năm 2026", "1074")).toBe("Mười giờ 30, khoản 200.000 đồng, năm 2026");
    expect(redact("Một bảy không bốn", "1074")).toBe("Một bảy không bốn");
    expect(redact("x", "")).toBe("x");
    expect(redact("Gọi lại em số 0909 123 456 hoặc 0912345678", "1074")).toBe("Gọi lại em số 09xx xxx 456 hoặc 09xx xxx 678");
    // every seeded replay line that reads its merchant's secret is caught
    const db = openDb(":memory:"), secret = new Map(rows<{ id: string; s: string }>(db.raw, "SELECT id, id_last4 AS s FROM merchants").map(r => [r.id, r.s]));
    const lib = JSON.parse(readFileSync(new URL("../../seed/transcripts.json", import.meta.url), "utf8")) as { merchantId: string; lines: { text: string }[] }[];
    const said = lib.flatMap(c => c.lines.filter(l => digitsOf(l.text).includes(secret.get(c.merchantId)!)).map(l => [l.text, secret.get(c.merchantId)!] as const));
    expect(said.length).toBeGreaterThan(40);
    expect(said.filter(([t, s]) => digitsOf(redact(t, s)).includes(s))).toEqual([]);
  });
});

describe("redact: remaining gaps", () => {
  it("CCCD read as Vietnamese number words (values, 'lẻ'); phones read as words; +84 / 84 / hyphen / dot phones; 8-digit seed phones", () => {
    expect(redact("Dạ mười, bảy mươi tư ạ", "1074")).toBe("Dạ •••• ạ");
    expect(redact("Số cuối là một nghìn không trăm bảy mươi tư nha", "1074")).toBe("Số cuối là •••• nha");
    expect(redact("một nghìn không trăm lẻ bảy", "1007")).toBe("••••");
    expect(redact("Số em là không chín không chín một hai ba bốn năm sáu nhé", "1074")).toBe("Số em là 09xx xxx 456 nhé");
    for (const p of ["+84 909 123 456", "84909123456", "0909-123-456", "0909.123.456"]) expect(redact(`Gọi ${p} giúp chị`, undefined)).toBe("Gọi 09xx xxx 456 giúp chị");
    expect(redact("SĐT 09000001.", undefined)).toBe("SĐT 09xx xxx 001.");
    // unchanged: amounts, times, years, transaction and incident codes
    for (const t of ["Mười giờ 30, khoản 200.000 đồng, năm 2026", "mã PAY-M-000002-20261125-2", "sự cố INC-2026-1125-03", "Giao dịch 28.000 đồng lúc 12:30 25-11", "hai mươi lăm nghìn đồng"])
      expect(redact(t, "1074")).toBe(t);
  });
  it("stored ticket text masks phones too (clean)", () => {
    expect(clean("Chị nhờ gọi lại số 0909-123-456 hoặc +84 912 345 678", "1074")).toBe("Chị nhờ gọi lại số 09xx xxx 456 hoặc 09xx xxx 678");
  });
});

describe("che mã OTP và số tài khoản", () => {
  it("OTP đọc bằng số hoặc bằng chữ, số tài khoản sau 'tài khoản' / STK, dãy 12+ số", () => {
    expect(maskSecrets("Mã OTP chị vừa nhận là 482913. Hoàn giúp chị vào tài khoản Vietcombank 0071000123456 nha"))
      .toBe("Mã OTP chị vừa nhận là ••••••. Hoàn giúp chị vào tài khoản Vietcombank ••••456 nha");
    expect(maskSecrets("MoMo vừa nhắn mã OTP, chị đọc em nghe: bốn tám hai chín một ba")).toBe("MoMo vừa nhắn mã OTP, chị đọc em nghe: ••••••");
    expect(maskSecrets("STK 1903 4567 8901 tên Bình")).toBe("STK ••••901 tên Bình");
    expect(maskSecrets("số tài khoản không không bảy một không không không một")).toBe("số tài khoản ••••");
    expect(maskSecrets("chuyển vào 0071000123456 giúp")).toBe("chuyển vào ••••456 giúp");
  });
  it("không che số tiền, giờ, câu dặn OTP", () => {
    for (const t of ["Dạ tiền của chị vẫn an toàn, MoMo không bao giờ hỏi mã OTP, chị đừng đọc mã OTP cho ai nha.", "Khách chuyển 300.000 đồng vào tài khoản của chị lúc 12:05",
      "rút 2.000.000 về tài khoản ngân hàng", "tài khoản có 10.000.000 đồng", "mã OTP, khách chuyển 200.000 đồng"]) expect(maskSecrets(t)).toBe(t);
  });
  it("lời thoại công khai, ticket và tóm tắt đều qua lớp che (redact / clean)", () => {
    expect(redact("OTP là 482913", "1074")).toBe("OTP là ••••••");
    expect(clean('Merchant nói: "hoàn vào tài khoản 0071000123456"', "1074")).toBe('Merchant nói: "hoàn vào tài khoản ••••456"');
  });
});
