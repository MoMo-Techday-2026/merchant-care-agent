import { describe, expect, it } from "vitest";
import { boardColumns, callOver, createListenPlayer, listenStatus, listenStep, newestFirst, readMs, typingMs, type ListenLine } from "./listen.js";
import { tickWork } from "./api.js";

const tick = () => new Promise(r => setTimeout(r, 0));
function harness(muted = false) {
  const log: string[] = [];
  const pending: { what: string; done: () => void }[] = [];
  const hold = (what: string) => new Promise<void>(done => { log.push(what); pending.push({ what, done }); });
  const player = createListenPlayer({
    speak: text => hold(`speak:${text}`),
    wait: (ms) => hold(`wait:${ms}`),
    muted: () => muted,
    onLine: l => log.push(`show:${l.role}:${l.text}`),
    onTyping: on => log.push(`typing:${on}`),
    onBusy: busy => log.push(`busy:${busy}`),
  });
  const finish = async () => { pending.shift()!.done(); await tick(); };
  const release = async (what: string) => { pending.splice(pending.findIndex(p => p.what === what), 1)[0]!.done(); await tick(); };
  return { log, player, finish, release, pending };
}
const m = (text: string): ListenLine => ({ role: "merchant", text }), a = (text: string): ListenLine => ({ role: "agent", text });

describe("listen pacing", () => {
  it("merchant typing delay: 35 ms/ký tự, kẹp trong 0,8–3 s", () => {
    expect(typingMs("dạ")).toBe(800);
    expect(typingMs("x".repeat(40))).toBe(1400);
    expect(typingMs("x".repeat(500))).toBe(3000);
    expect(readMs("x")).toBe(1500); expect(readMs("x".repeat(1000))).toBe(8000);
  });
  it("đúng thứ tự trong một lượt: merchant gõ rồi mới hiện; câu agent tiếp theo chỉ hiện khi audio câu trước kết thúc", async () => {
    const { log, player, finish } = harness();
    player.push([m("alo em"), a("Dạ em nghe"), a("Chị cần gì ạ")]);
    await tick();
    expect(log).toEqual(["busy:true", "typing:true", `wait:${typingMs("alo em")}`]);
    await finish();
    expect(log.slice(3)).toEqual(["typing:false", "show:merchant:alo em", "show:agent:Dạ em nghe", "speak:Dạ em nghe"]);
    await finish();
    expect(log.slice(7)).toEqual(["show:agent:Chị cần gì ạ", "speak:Chị cần gì ạ"]);
    await finish();
    expect(log.slice(9)).toEqual(["busy:false"]);
    expect(log.filter(e => e.startsWith("speak:"))).toEqual(["speak:Dạ em nghe", "speak:Chị cần gì ạ"]); // merchant lines are never spoken
  });
  it("theo kịp cuộc gọi: lượt mới tới khi lượt trước còn đang phát → phần còn lại của lượt trước hiện ngay, không đọc; chỉ lượt mới được phát", async () => {
    const { log, player, finish, release } = harness();
    player.push([m("alo em"), a("Dạ em nghe"), a("Chị cần gì ạ")]);
    await tick(); await finish();
    expect(log.at(-1)).toBe("speak:Dạ em nghe"); // the AI is still talking…
    player.push([m("ok"), a("Dạ")]); // …when the call's next turn arrives
    await tick();
    expect(log.slice(7)).toEqual(["show:agent:Chị cần gì ạ", "typing:true", "wait:800"]); // the earlier turn's last line at once, unspoken
    await release("wait:800");
    expect(log.slice(10)).toEqual(["typing:false", "show:merchant:ok", "show:agent:Dạ", "speak:Dạ"]);
    await release("speak:Dạ");
    expect(log.at(-1)).toBe("busy:false");
    expect(log.filter(e => e.startsWith("speak:"))).toEqual(["speak:Dạ em nghe", "speak:Dạ"]);
  });
  it("tắt tiếng: câu agent chờ thời gian đọc, không gọi TTS", async () => {
    const { log, player, finish } = harness(true);
    player.push([a("Dạ em nghe")]);
    await tick();
    expect(log).toEqual(["busy:true", "show:agent:Dạ em nghe", `wait:${readMs("Dạ em nghe")}`]);
    await finish();
    expect(log.at(-1)).toBe("busy:false");
  });
  it("Dừng nghe: dừng giữa chừng, không hiện thêm câu nào", async () => {
    const { log, player, finish } = harness();
    player.push([m("alo"), a("Dạ")]);
    await tick();
    player.stop();
    await finish();
    expect(log).toEqual(["busy:true", "typing:true", "wait:800", "typing:false"]);
  });
  it("vào giữa cuộc gọi: mọi câu đã nói hiện ngay, không phát lại; chỉ câu nói sau đó mới được phát", () => {
    const said = [a("chào"), m("loa im"), a("dạ")];
    expect(listenStep(said, 0, true)).toEqual({ show: said, play: [] }); // joining (a cached view, then the first fresh read): all at once
    expect(listenStep([...said, m("ừ"), a("xong")], 3, false)).toEqual({ play: [m("ừ"), a("xong")] }); // said after joining: paced
    expect(listenStep(said, 3, false)).toEqual({ play: [] });
  });
});

describe("listen status (không kẹt khi cuộc gọi kết thúc không có Enrich)", () => {
  const base = { notFound: false, typing: false, busy: false };
  const call = (o: object) => ({ ended: false, closed: false, transcript: [1, 2, 3], ...o });
  it("đóng dở (closed, không finished) → kết thúc sau khi phát hết, ngừng poll", () => {
    const c = call({ ended: true, closed: true });
    expect(listenStatus({ ...base, call: c, busy: true, shown: 3 })).toEqual({ text: "AI đang nói…", done: false }); // still playing the last line
    expect(listenStatus({ ...base, call: c, shown: 2 })).toEqual({ text: "Đang ghi kết quả…", done: false }); // a line not played yet
    expect(listenStatus({ ...base, call: c, shown: 3 })).toEqual({ text: "Cuộc gọi đã kết thúc", done: true });
    expect(callOver(c)).toBe(true);
  });
  it("bỏ dở (closed, ended=false) → kết thúc; đang chờ Enrich → chưa; Enrich xong → kết thúc", () => {
    expect(listenStatus({ ...base, call: call({ closed: true }), shown: 3 })).toEqual({ text: "Cuộc gọi đã kết thúc", done: true });
    expect(listenStatus({ ...base, call: call({ ended: true }), shown: 3 })).toEqual({ text: "Đang ghi kết quả…", done: false });
    expect(callOver(call({ ended: true }))).toBe(false);
    expect(listenStatus({ ...base, call: call({ ended: true, finished: {} }), shown: 3 }).done).toBe(true);
    expect(listenStatus({ ...base, call: call({}), shown: 3 }).text).toBe("Đang xử lý…");
  });
  it("chưa có dữ liệu: 404 → đang đồng bộ; còn lại → đang kết nối; merchant gõ ưu tiên", () => {
    expect(listenStatus({ ...base, notFound: true, shown: 0 }).text).toBe("Đang đồng bộ cuộc gọi…");
    expect(listenStatus({ ...base, shown: 0 }).text).toBe("Đang kết nối…");
    expect(listenStatus({ ...base, call: call({}), typing: true, busy: true, shown: 1 }).text).toBe("Merchant đang trả lời…");
  });
});

describe("listen ticker", () => {
  it("lịch đến hạn luôn tính; cuộc gọi nền chỉ khi tab đang hiển thị", () => {
    expect(tickWork({ due: 0, traffic: true }, true)).toBe(1);
    expect(tickWork({ due: 0, traffic: true }, false)).toBe(0);
    expect(tickWork({ due: 2, traffic: true }, false)).toBe(2);
    expect(tickWork(undefined, true)).toBe(0);
  });
});

describe("live board columns", () => {
  it("Cuộc gọi đến | Cuộc gọi ra giữ thứ tự server; bộ đếm chỉ tính cuộc còn trên máy", () => {
    const c = (id: string, direction: "inbound" | "outbound", leaving = false) => ({ call: { id, direction }, leaving });
    const cols = boardColumns([c("a", "outbound"), c("b", "inbound"), c("c", "outbound", true), c("d", "inbound"), c("e", "outbound")]);
    expect(cols.map(col => [col.direction, col.cards.map(x => x.call.id), col.live])).toEqual([["inbound", ["b", "d"], 2], ["outbound", ["a", "c", "e"], 2]]);
    expect(boardColumns([]).map(col => [col.direction, col.cards.length, col.live])).toEqual([["inbound", 0, 0], ["outbound", 0, 0]]);
  });
  it("cuộc gọi mới nhất lên đầu, cùng giờ thì theo mã; thẻ đang mờ đi giữ chỗ theo giờ bắt đầu", () => {
    const c = (id: string, startedAt: string, leaving = false) => ({ call: { id, startedAt }, leaving });
    const cards = newestFirst([c("old", "2026-11-29T03:00:00.000Z"), c("b", "2026-11-29T03:05:00.000Z"), c("gone", "2026-11-29T03:02:00.000Z", true), c("a", "2026-11-29T03:05:00.000Z"), c("new", "2026-11-29T03:09:00.000Z")]);
    expect(cards.map(x => x.call.id)).toEqual(["new", "a", "b", "gone", "old"]);
  });
});
