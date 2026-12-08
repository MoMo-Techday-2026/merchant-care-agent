import { describe, it, expect } from "vitest";
import { dropArea, dynamicSystem, staticSystem } from "./prompts.js";
import { ASK_QUESTION, VOICE, VOICE_LEVELS } from "./voiceCard.js";
import { makeMerchant, makeSegment } from "../../../shared/src/testing.js";
import { URGENT_TRIGGER } from "@mca/shared";

describe("prompt hồ sơ và việc bot tự làm", () => {
  it("hồ sơ có xưng hô + ngành; luật giọng theo merchant", () => {
    const d = dynamicSystem(makeMerchant({ salutation: "chị Ba", industry: "FNB" }), "outbound", "Loa offline", new Date("2026-11-28T05:00:00Z"));
    expect(d).toContain('"salutation":"chị Ba"'); expect(d).toContain('"industry":"FNB"');
    const s = staticSystem("");
    expect(s).toMatch(/salutation/); expect(s).toMatch(/đang bực hoặc đã gọi nhiều lần[^\n]*xin lỗi MỘT lần/); expect(s).toMatch(/giờ cao điểm[^\n]*30 giây/);
  });
  it("bỏ luật 'không tự gia hạn'; gia hạn cần đồng ý; mọi việc cần người → ghi nhận + kết thúc cuộc gọi", () => {
    const s = staticSystem("");
    expect(s).not.toMatch(/không tự gia hạn/);
    expect(s).toMatch(/chỉ khi merchant nói đồng ý mới gọi renew_sim với consentConfirmed=true/);
    expect(s).not.toMatch(/KHÔNG kết thúc cuộc gọi|giữ cuộc gọi/);
    expect(s).toMatch(/Hệ thống tự nói "Dạ em đã ghi nhận, bên \.\.\. sẽ liên hệ[^\n]*còn cần em hỗ trợ gì thêm không[^\n]*KẾT THÚC cuộc gọi/);
    expect(s).toMatch(/trước tiên hỏi MỘT lần "anh\/chị còn cần em hỗ trợ gì thêm không ạ\?"[^\n]*Merchant nêu việc mới[^\n]*Merchant nói không[^\n]*yên tâm ở mức mấy trên 5/);
    expect(s).toMatch(/không hứa được duyệt/i);
  });
});

describe("mục đích cuộc gọi, sự cố, xưng hô, ví dụ không chép được", () => {
  const NOW = new Date("2026-11-28T05:00:00Z");
  const inc = { id: "INC-1", title: "Chậm báo biến động số dư", approvedMessage: "MoMo đang khắc phục chậm báo số dư, tiền vẫn an toàn", etaText: "trước 15 giờ" };
  it("cuộc gọi sau sự cố: nói sự cố nào đã khắc phục, xin lỗi, hỏi thanh toán và loa đã bình thường chưa; không hứa gì thêm", () => {
    const m = makeMerchant({ lastIncidentClosedAt: NOW.toISOString(), lastIncident: { id: "INC-1", title: "Gián đoạn thanh toán QR", approvedMessage: "MoMo đang xử lý lỗi thanh toán QR." } });
    const d = dynamicSystem(m, "outbound", "recovery", NOW, { source: "plan", trigger: "recovery", reason: "Báo sự cố đã khắc phục", incidentId: "INC-1" });
    expect(d).toContain('"resolvedIncident":{"title":"Gián đoạn thanh toán QR"');
    expect(d).toMatch(/đã được khắc phục[^\n]*xin lỗi[^\n]*thanh toán và loa[^\n]*Không hứa bồi thường/);
    expect(dynamicSystem(m, "outbound", "nurturing", NOW)).not.toContain("resolvedIncident"); // only on the recovery call
  });

  it("cuộc gọi nhắc nói đúng việc đã nhắn; ghi chú Ops chỉ để hiểu; không hỏi 'đang cần em hỗ trợ việc gì'", () => {
    const r = dynamicSystem(makeMerchant(), "outbound", "map_reminder", NOW, { source: "reminder", trigger: "map_reminder", reason: "Nhắc gắn loa vào cửa hàng, kèm hướng dẫn từng bước" });
    expect(r).toContain("hỗ trợ gắn loa vào cửa hàng"); expect(r).toMatch(/cuộc gọi nhắc: MoMo đã gửi merchant hướng dẫn "Nhắc gắn loa vào cửa hàng, kèm hướng dẫn từng bước"/);
    expect(r).toMatch(/không hỏi merchant "đang cần em hỗ trợ việc gì"/);
    expect(dynamicSystem(makeMerchant(), "outbound", "nurturing", NOW, { source: "ops", trigger: "nurturing", reason: "Hẹn lại sau khi chủ đi vắng" })).toMatch(/không đọc nguyên văn[^\n]*Hẹn lại sau khi chủ đi vắng/);
  });
  it("cuộc gọi khẩn mở đầu bằng tín hiệu nặng nhất: rời bỏ thì hỏi vì sao dạo này giao dịch giảm; tín hiệu khác nói lý do của bước chăm sóc; lý do nội bộ không vào prompt", () => {
    const urgent = (code: "M1" | "L2") => dynamicSystem(makeMerchant(), "outbound", URGENT_TRIGGER[code], NOW, { source: "plan", trigger: URGENT_TRIGGER[code], reason: "Điểm khẩn 70", urgent: { code, score: 70 } });
    expect(urgent("M1")).toMatch(/Lý do \(nói với merchant đúng ý này\): dạo này giao dịch qua MoMo của quán giảm, em gọi hỏi thăm vì sao/);
    expect(urgent("L2")).toMatch(/Lý do \(nói với merchant đúng ý này\): mạng của loa sắp hết hạn\./);
    expect(urgent("M1")).not.toContain("Điểm khẩn");
    // group A: the bot does the fix remotely after verification, never step by step; only churn may say "giao dịch giảm"
    expect(urgent("L2")).toMatch(/cuộc gọi khẩn: MoMo gọi ngay để làm giúp[^\n]*verify_caller[^\n]*remote_reset_device, hoặc renew_sim theo mục Gia hạn SIM[^\n]*Không hướng dẫn merchant làm từng bước/);
    expect(urgent("M1")).toMatch(/cuộc gọi khẩn[^\n]*giao dịch qua MoMo của quán dạo này giảm/); expect(urgent("L2")).not.toMatch(/dạo này giảm/);
    expect(dynamicSystem(makeMerchant(), "outbound", "txn_drop", NOW)).not.toContain("cuộc gọi khẩn");
    expect(dynamicSystem(makeMerchant(), "outbound", "txn_drop", NOW)).toMatch(/Lý do \(nói với merchant đúng ý này\): hỏi thăm việc buôn bán/); // a planned (non-urgent) call keeps its line
  });
  it("sự cố mở → nội dung duyệt nằm sẵn trong hồ sơ; cuộc gọi khác lý do vẫn báo sự cố trước", () => {
    const m = makeMerchant({ openIncident: inc });
    expect(dynamicSystem(m, "outbound", "incident", NOW)).toContain('"approvedMessage":"MoMo đang khắc phục chậm báo số dư, tiền vẫn an toàn","etaText":"trước 15 giờ"');
    expect(dynamicSystem(m, "outbound", "incident", NOW)).not.toMatch(/báo sự cố trước/);
    expect(dynamicSystem(m, "outbound", "nurturing", NOW)).toMatch(/báo sự cố trước theo approvedMessage/);
    expect(dynamicSystem(m, "outbound", "nurturing", NOW)).toContain("Lý do (nói với merchant đúng ý này): báo về sự cố hệ thống MoMo đang khắc phục, sau đó hỏi thăm định kỳ.");
  });
  it("cuộc gọi sự cố lần đầu (merchant chưa nghe) → không có notified, nói approvedMessage; đã nghe rồi (Hub gọi lại khi sự cố còn mở) → cuộc gọi cập nhật, không đọc lại thông báo", () => {
    const purpose = { source: "plan", trigger: "incident", reason: "Gọi báo sự cố", incidentId: "INC-1" } as const;
    const first = dynamicSystem(makeMerchant({ openIncident: inc }), "outbound", "incident", NOW, purpose);
    expect(first).toContain('"approvedMessage":"MoMo đang khắc phục chậm báo số dư, tiền vẫn an toàn"'); expect(first).not.toContain('"notified":true');
    expect(first).not.toMatch(/cuộc gọi cập nhật/); expect(first).toContain("Lý do (nói với merchant đúng ý này): báo về sự cố hệ thống MoMo đang khắc phục.");
    const again = dynamicSystem(makeMerchant({ openIncident: { ...inc, notified: true } }), "outbound", "incident", NOW, { source: "manual", trigger: "incident", reason: "Sự cố đang mở", incidentId: "INC-1" });
    expect(again).toContain('"notified":true'); expect(again).toContain('"approvedMessage":"MoMo đang khắc phục chậm báo số dư, tiền vẫn an toàn"');
    expect(again).toContain("Lý do (nói với merchant đúng ý này): gọi lại cập nhật về sự cố hệ thống MoMo đã báo trước đó.");
    expect(again).toMatch(/Đây là cuộc gọi cập nhật[^\n]*Không đọc lại toàn bộ thông báo lần đầu; không thêm nguyên nhân, giờ hay lời hứa nào khác/);
    expect(staticSystem("")).toMatch(/openIncident\.notified là true[^\n]*cuộc gọi cập nhật sự cố thì làm theo phần Cuộc gọi hiện tại/);
  });
  it("sự cố đã báo rồi → cuộc gọi sau mở bằng lý do của chính nó; hồ sơ đánh dấu notified", () => {
    const m = makeMerchant({ openIncident: { ...inc, notified: true } });
    const d = dynamicSystem(m, "outbound", "sim_expiring", NOW);
    expect(d).toContain("Lý do (nói với merchant đúng ý này): mạng của loa sắp hết hạn.");
    expect(d).not.toMatch(/báo sự cố trước/); expect(d).toContain('"notified":true');
    expect(staticSystem("")).toMatch(/openIncident\.notified là true[^\n]*không mở đầu bằng sự cố/);
  });
  it("nội dung duyệt bỏ khu vực khác quán; cùng khu vực thì giữ", () => {
    const t = "MoMo đang khắc phục sự cố loa báo tiền khu vực TP.HCM đang gián đoạn, tiền vẫn an toàn.";
    expect(dropArea(t, { district: "Hải Châu", province: "Đà Nẵng" })).toBe("MoMo đang khắc phục sự cố loa báo tiền đang gián đoạn, tiền vẫn an toàn.");
    expect(dropArea(t, { district: "Q.1, TP.HCM", province: undefined })).toBe(t);
    expect(dropArea(t, { district: "Quận 3", province: "Hồ Chí Minh" })).toBe(t);
    expect(dynamicSystem(makeMerchant({ district: "Hải Châu", province: "Đà Nẵng", openIncident: { ...inc, approvedMessage: t } }), "outbound", "incident", NOW)).not.toContain("TP.HCM");
  });
  it("xưng hô không gạch chéo; gọi đến không nói 'em gọi về'; không còn ví dụ 0801; cấm nói quy trình nội bộ và hứa tiền trước khi tra", () => {
    expect(dynamicSystem(makeMerchant({ salutation: "anh/chị" }), "outbound", "nurturing", NOW)).toContain('"salutation":"anh chị"');
    expect(dynamicSystem(makeMerchant(), "inbound", "inbound", NOW)).toMatch(/không bao giờ nói "em gọi về", "em đang gọi"/);
    const s = staticSystem("");
    expect(s).not.toMatch(/0801|về ví đủ|5 giờ chiều/); expect(s).toMatch(/không bao giờ nói "anh\/chị"/);
    expect(s).toMatch(/em đọc thông báo đã duyệt/); expect(s).toMatch(/chưa verify_caller thành công VÀ chưa tra get_recent_transactions/);
    expect(s).toMatch(/simExpired là true[^\n]*không reset/); expect(s).toMatch(/play_test_sound/); expect(s).toMatch(/quán vắng giao dịch[^\n]*handoff_human RETENTION/);
  });
});

describe("disclosure, guardrails, safe reasons", () => {
  const CODES = ["incident", "recovery", "soundbox_offline_while_selling", "sim_expiring", "battery_low", "txn_drop", "welcome", "map_reminder", "first_txn_check", "first_txn_followup", "nurturing", "scheduled"];
  const DISCLOSURE = "Dạ em là Mai, trợ lý tổng đài tự động của MoMo";
  it("staticSystem: danh tính, guardrail, từ ngữ", () => {
    const s = staticSystem("");
    for (const t of [DISCLOSURE, "người hay máy", "OTP", "tiền của anh/chị vẫn an toàn", "yêu cầu hỗ trợ", "vẫn bực sau hai lần"]) expect(s).toContain(t);
    expect(s).not.toContain("Moni"); expect(s).not.toContain("rất bực");
  });
  it.each(CODES)("outbound %s: có lời chào, không lộ nhãn/dữ liệu", code => {
    const d = dynamicSystem(makeMerchant({ salutation: "chị Ba" }), "outbound", code, new Date("2026-11-28T05:00:00Z"));
    expect(d).toContain(DISCLOSURE); expect(d).not.toMatch(/groupReasons|selfServe|appOpenDays30|giảm|%|ít dùng/);
  });
  it("txn_drop nói hỏi thăm; inbound có 'em nghe đây ạ'; lý do tự do đi qua", () => {
    expect(dynamicSystem(makeMerchant(), "outbound", "txn_drop")).toContain("hỏi thăm việc buôn bán");
    expect(dynamicSystem(makeMerchant(), "inbound", "inbound")).toContain("em nghe đây ạ");
    expect(dynamicSystem(makeMerchant(), "outbound", "Loa offline 2 ngày")).toContain("Loa offline 2 ngày");
  });
});

describe("voice card, label voice, overlays, shifts", () => {
  const NOW = new Date("2026-11-28T05:00:00Z");
  it("dynamicSystem: thẻ voice thay group/purchaseChannel", () => {
    const d = dynamicSystem(makeMerchant({ salutation: "chị Ba", industry: "RETAIL", segment: makeSegment("A", { reasons: ["tự gia hạn"], M: 0.91 }) }), "outbound", "sim_expiring", NOW);
    expect(d).toContain('"voice":{'); expect(d).toContain('"voiceLevel":"A"'); expect(d).toContain('"ttsRate":1.05');
    expect(d).not.toContain('"group"'); expect(d).not.toContain("purchaseChannel"); expect(d).not.toMatch(/"score"|"reasons"|tự gia hạn/);
    for (const k of ['"storeName"', '"ownerName"', '"salutation"', '"industry"', '"district"', '"sentimentHistory"', '"openIncident"', '"lastCalls"']) expect(d).toContain(k);
  });
  it("staticSystem: mức hướng dẫn, đổi giọng, lớp phủ, người nghe máy, NĐ 91; bỏ 'bí 1 lần'", () => {
    const s = staticSystem("");
    for (const t of ["Mức hướng dẫn", "Độ tin cậy và câu hỏi thêm", "Đổi giọng giữa cuộc gọi", "Lớp phủ", "Người nghe máy", "Nghị định 91", "Trí nhớ và dữ liệu", "Việc cần người"]) expect(s).toContain(t);
    expect(s).not.toContain("bí 1 lần");
    expect(s).toMatch(/send_self_service_link[^\n]*mức A hoặc B nghiêng A đã xác thực/);
  });
});

describe("luật chuyển người và câu chữ của prompt", () => {
  it("nghi gian lận → ticket RISK urgent; ngoài phạm vi → ghi lại + ticket Sale/CS; C giúp từ xa không xong → FO/TELESALE kèm hồ sơ", () => {
    const s = staticSystem("");
    expect(s).toMatch(/Nghi gian lận \(mọi mức;[^\n]*đòi mã OTP[^\n]*create_ticket RISK, priority urgent ngay trong lượt đó/);
    expect(s).toMatch(/priority=urgent CHỈ khi nghi gian lận hoặc merchant mất tiền/);
    expect(s).toMatch(/Ngoài phạm vi[^\n]*"Dạ để em ghi lại yêu cầu này ạ"[^\n]*TELESALE; còn lại → CS/);
    expect(s).toMatch(/C, lo giúm[^\n]*không xong: giao ngay[^\n]*cần người đến quán thì schedule_fo[^\n]*không cần đến quán thì create_ticket TELESALE\), kèm hồ sơ/);
    expect(s).toMatch(/em đã thử gì \(tried\), vì sao chưa xong \(whyFailed\)/);
  });
  it("lastCalls chỉ mang loại việc + việc đã làm, không mang summary của Enrich", () => {
    const enrich = { issue: "soundbox" as const, actionTaken: "reset loa từ xa", selfResolved: false, needsHuman: false, summary: "Nhóm B, giao dịch giảm 40%", sentiment: "neutral" as const, satisfaction1to5: null, doNotCallRequested: false };
    const d = dynamicSystem(makeMerchant({ callLog: [{ id: "c1", direction: "outbound", startedAt: "2026-11-27T03:00:00Z", trigger: "txn_drop", transcript: [], actions: [], enrich }] }), "inbound", "inbound");
    expect(d).toContain('"issue":"soundbox"'); expect(d).not.toMatch(/Nhóm B|giảm|summary|reset loa từ xa/); // enums only, no Enrich free text
  });
  it("'mỗi lượt tối đa 2 câu' chỉ nói một lần", () => {
    expect(staticSystem("").match(/mỗi lượt tối đa 2 câu/gi)).toHaveLength(1);
  });
  it("merchant không nghe rõ → xin lỗi, nhắc lại bước, không làm giúp; 2 lần vẫn không nghe → CS", () => {
    expect(staticSystem("")).toMatch(/# Giọng nói[^#]*Merchant không nghe rõ lời em[^\n]*nhắc lại đúng bước[^\n]*không đề nghị làm giúp[^\n]*2 lần[^\n]*handoff_human CS/);
  });
  it("chửi tục → không nói lại từ tục, không giảng đạo đức; chửi kèm sự cố vẫn xử lý; xúc phạm em sau 1 lần nhắc → giao người", () => {
    expect(staticSystem("")).toMatch(/# Giọng nói[^#]*chửi thề, nói tục[^\n]*không bao giờ nói lại từ tục[^\n]*không giảng đạo đức[^\n]*xử lý vấn đề như bình thường[^\n]*nhắc nhẹ MỘT lần[^\n]*handoff_human[^\n]*"merchant dùng ngôn từ xúc phạm"[^\n]*Quấy rối tình dục[^\n]*handoff_human CS/);
  });
});

describe("câu xin chờ do hệ thống nói", () => {
  it("staticSystem báo model hệ thống tự nói câu chờ; vẫn giữ luật 'gọi tool thì gọi luôn'", () => {
    const s = staticSystem("");
    expect(s).toMatch(/# Giọng nói[^#]*Khi bạn gọi tool kiểm tra, hệ thống tự nói một câu xin merchant chờ; bạn không cần nói "chờ em"\./);
    expect(s).toContain("cần gọi tool thì gọi luôn, không viết gì trước");
  });
});

describe("HKD: giải thích trước, ticket TELESALE khi merchant thấy phức tạp", () => {
  const s = staticSystem("");
  const hkd = s.split("\n").filter(l => /hộ kinh doanh/.test(l));
  it("mọi mức: giải thích các bước trước, chỉ tạo ticket TELESALE khi merchant thấy phức tạp/nhờ làm giúp", () => {
    expect(s).toMatch(/- Nâng cấp hộ kinh doanh \(mọi mức\): CHƯA tạo ticket[^\n]*giải thích các bước theo knowledge base[^\n]*Chỉ khi merchant nói phức tạp quá[^\n]*TELESALE/);
    expect(s).not.toMatch(/Nâng cấp hộ kinh doanh[^\n]*tạo ticket rồi đọc ngay/);
    expect(s).toMatch(/Nâng cấp hộ kinh doanh[^\n]*kể cả A, đọc ngay từng loại hồ sơ/); // A dropped the document list
    expect(s).not.toMatch(/Merchant đã nêu yêu cầu thì tạo ngay[^.]*hộ kinh doanh/);
  });
  it("chỉ nói thời hạn tool trả về; thời hạn 3–7 ngày không nằm trong prompt", () => {
    expect(s).toMatch(/Nâng cấp hộ kinh doanh[^\n]*hệ thống tự đọc thời hạn/);
    expect(s).toMatch(/Bạn không tự nói thời hạn nào khác/);
    expect(hkd.join("\n")).not.toMatch(/3[–-]7|ngày làm việc/);
  });
  it("đổi thông tin tài khoản: đọc hồ sơ rồi tạo ticket CS ngay trong cùng lượt", () => {
    expect(s).toMatch(/- Đổi thông tin tài khoản \(mọi mức, kể cả A\): đọc ngay từng loại hồ sơ[^\n]*create_ticket CS/);
  });
});

describe("luật giọng nói, công bố AI và đồng ý thay chủ", () => {
  const s = staticSystem("");
  const line = (start: string) => s.split("\n").find(l => l.startsWith(start)) ?? "";
  it("C trấn an rồi mới đề nghị làm từ xa sau hỏi đóng + đọc lại; giờ cao điểm không đẩy làm từ xa", () => {
    const c = line("- C, lo giúm:");
    expect(c).toContain("phần này em lo, anh/chị không cần làm gì phức tạp");
    expect(c).not.toMatch(/em làm giúp từ xa cho anh\/chị/);
    expect(c).toMatch(/việc làm được từ xa thì đề nghị làm giúp từ xa sau khi hỏi đóng và đọc lại/);
    const peak = line("- giờ cao điểm:");
    expect(peak).toMatch(/30 giây hoặc hẹn giờ cụ thể/); expect(peak).not.toMatch(/từ xa/); expect(peak).toMatch(/mức A vẫn 1 câu đường tắt \+ đường dẫn/);
    expect(line("- doanh thu cao:")).toMatch(/làm thay từ xa/); // the high-revenue line keeps remote work
  });
  it("câu công bố AI thắng mọi luật 'câu đầu' khác", () => {
    expect(s.split("\n").filter(l => /câu đầu/i.test(l))).toEqual([expect.stringMatching(/^- Câu đầu tiên của MỌI cuộc gọi/)]);
    expect(line("- Câu đầu tiên của MỌI cuộc gọi")).toMatch(/trước mọi câu trấn an, xin lỗi, xin 1 phút hay câu dò/);
    for (const k of ["- C, lo giúm:", "- đang bực hoặc đã gọi nhiều lần:", "- A, báo tin", "- askNext là", "- takeResponsibility là true"]) expect(line(k), k).toContain("sau câu chào công bố");
  });
  it("người nhà/nhân viên không đồng ý thay chủ việc trừ tiền là luật Bắt buộc", () => {
    expect(s.slice(s.indexOf("# Bắt buộc"))).toMatch(/- Người đang nghe máy là người nhà hoặc nhân viên[^\n]*không đồng ý thay chủ việc trừ tiền \(gia hạn SIM\), không đọc số tiền; chờ chủ/);
  });
  it("không nói ra tên lớp phủ hay lý do", () => {
    expect(s).toContain("# Lớp phủ (overlays trong thẻ voice; không bao giờ nói ra tên lớp phủ hay lý do)");
    expect(line("- Nói ra nhóm, nhãn")).toMatch(/"doanh thu của anh\/chị cao"/); expect(line("- Nói ra nhóm, nhãn")).toMatch(/"anh\/chị ít quen công nghệ"/);
  });
  it("ít quen công nghệ không chặn đường dẫn mức A; câu neo hướng dẫn mọi mức; từ cần tránh", () => {
    expect(line("- ít quen công nghệ:")).toMatch(/mức B, C dẫn bằng lời thay vì đường dẫn; mức A vẫn gửi đường dẫn/);
    expect(s).toContain('- Bắt đầu hướng dẫn từng bước (mọi mức): "Mình làm từng bước, có em ở đây."');
    expect(s).toMatch(/Không nói "vuốt", "tab", "cài đặt"[^\n]*"như em đã nói"/);
  });
});

describe("voice eval wording (E1–E14)", () => {
  const s = staticSystem("");
  const line = (start: string) => s.split("\n").find(l => l.startsWith(start)) ?? "";
  const peakB = (now: string) => dynamicSystem(makeMerchant({ industry: "FNB", master: { source: "Minh họa", profile: {}, stores: [{ code: "X", data: { peakHours: "11:00–13:00" } }] } }), "outbound", "nurturing", new Date(now));
  it("câu chào công bố đứng trước tool (câu chờ của hệ thống không được đi trước)", () => {
    expect(line("- Mọi chữ bạn viết ra")).toMatch(/riêng lượt đầu của cuộc gọi: nói câu chào công bố trước rồi mới gọi tool/);
    for (const d of ["outbound", "inbound"] as const) expect(dynamicSystem(makeMerchant(), d, "nurturing")).toContain("Nói câu chào này trước khi gọi bất kỳ tool nào.");
  });
  it("E14: gọi ra trong giờ cao điểm của quán thì câu hỏi đầu là xin ba mươi giây; ngoài giờ thì không", () => {
    expect(peakB("2026-11-28T04:30:00Z")).toContain("xin ba mươi giây hoặc hẹn gọi lại lúc khác");
    expect(peakB("2026-11-28T08:00:00Z")).not.toContain("ba mươi giây");
    const a = (now: string, peak?: string) => dynamicSystem(makeMerchant({ salutation: "chị Thu", segment: makeSegment("A"),
      ...(peak ? { master: { source: "Minh họa" as const, profile: {}, stores: [{ code: "X", data: { peakHours: peak } }] } } : {}) }), "outbound", "sim_expiring", new Date(now));
    expect(a("2026-11-28T08:00:00Z")).toContain('"em xin chị Thu 1 phút được không ạ?"'); // E1
    expect(a("2026-11-28T04:30:00Z", "11:00–13:00")).not.toContain("1 phút được không"); // peak wins
  });
  it("E1–E13: xin 1 phút (A gọi ra), số bước + câu hỏi đóng (B), thứ tự lượt đầu (C), xưng con, mốc thời gian khi đang bực, hỏi khi nào chủ ở quán", () => {
    expect(line("- A, báo tin")).toContain('"em xin anh/chị 1 phút được không ạ?"');
    expect(line("- B, cầm tay chỉ việc")).toMatch(/đúng con số bước[^\n]*câu hỏi đóng kết bằng "chưa ạ\?" hoặc "không ạ\?"/);
    expect(line("- C, lo giúm:")).toMatch(/xin lỗi \(nếu đang bực\) → câu tiền vẫn an toàn → hỏi đèn/);
    expect(line("- Xưng \"em\"")).toMatch(/tự xưng cô, chú, bác[^\n]*xưng "con"/);
    expect(line("- đang bực hoặc đã gọi nhiều lần:")).toMatch(/mốc thời gian cụ thể, không chỉ nói "ngay"/);
    expect(line("- Người đang nghe máy là người nhà")).toMatch(/hỏi khi nào chủ có ở quán/);
  });
});

describe("voice guideline v2: mức giọng, độ tin cậy, câu hỏi thêm, đổi giọng, leo thang", () => {
  const s = staticSystem("");
  const line = (start: string) => s.split("\n").find(l => l.startsWith(start)) ?? "";
  const section = (h: string) => s.slice(s.indexOf(`# ${h}`), s.indexOf("\n# ", s.indexOf(`# ${h}`) + 2));
  const NOW = new Date("2026-11-28T08:00:00Z");
  it("không còn cách gọi v1: B+, B−, tạm tính, provisional, B- an toàn, labelLevel", () => {
    for (const p of [s, dynamicSystem(makeMerchant({ segment: makeSegment("B", { lean: "A", confidence: { level: "Thấp", pct: 51 } }) }), "outbound", "nurturing", NOW)]) {
      expect(p).not.toMatch(/(?<![\p{L}\d-])B[+−]|(?<![\p{L}\d-])B-(?![\d])|tạm tính|provisional|labelLevel/u);
    }
  });
  it("bốn mức giọng: vai, ai thao tác, nhịp, mỗi lượt, kênh kèm, thời lượng; C chỉ khi gọi vào / sự cố / nhân viên hẹn", () => {
    for (const l of VOICE_LEVELS) {
      const v = VOICE[l];
      expect(line(`- ${l}${l === "C" ? " (" : ":"}`), l).toContain(`${v.role} · ai thao tác: ${v.operator} · nhịp: ${v.speech} · mỗi lượt: ${v.perTurn} · kênh kèm: ${v.channel} · thời lượng: ${v.duration}.`);
    }
    expect(line("- C (")).toMatch(/mọi cuộc gọi, kể cả khi MoMo chủ động gọi ra/); // C is called proactively too: the call learns or confirms the label
    expect(line("- C (")).not.toMatch(/chỉ khi merchant gọi vào|không chủ động gọi/);
    expect(line("- B nghiêng A: như B")).toMatch(/gộp 2 bước đơn giản[^\n]*đường dẫn; 2–4 phút/);
    expect(line("- B nghiêng C: như B")).toMatch(/đúng 1 bước mỗi lượt, nhắc lại bước trước[^\n]*kẹt lần thứ hai[^\n]*làm giúp từ xa[^\n]*3–5 phút/);
    expect(line("- C, lo giúm:")).toMatch(/việc tay đó không được thì dừng hướng dẫn; không gửi đường dẫn/);
  });
  it("độ tin cậy → nhịp: Cao không hỏi dò; Trung bình tối đa 1 câu; Thấp bắt đầu ở B, 2 bước đầu quyết định, A vẫn đi từng bước", () => {
    const c = section("Độ tin cậy và câu hỏi thêm");
    expect(c).toMatch(/- Cao: giữ đúng mức voiceLevel, không hỏi dò/);
    expect(c).toMatch(/- Trung bình: [^\n]*tối đa 1 câu ở đầu cuộc gọi/);
    expect(c).toMatch(/- Thấp: bắt đầu ở voiceLevel \(mức B, nhịp B nghiêng C\)[^\n]*tự làm xong 2 bước[^\n]*labelVoiceLevel/);
  });
  it("câu hỏi thêm: chỉ câu trong askNext; không hỏi khi đang bực, đang có khách; H10/K6 chỉ nghe, đếm; không nhắc nhãn, tuổi, 'hệ thống thấy'", () => {
    expect(line("- askNext là")).toMatch(/câu hỏi thêm duy nhất được phép[^\n]*rỗng thì không hỏi thêm gì/);
    expect(line("- askNext là")).toMatch(/đang có khách, đang bực thì bỏ hết câu hỏi thêm/);
    expect(line("- Không hỏi thẳng merchant")).toMatch(/chỉ nghe câu merchant tự nói về việc tự làm và đếm số bước/);
    expect(line("- Câu hỏi không bao giờ nhắc")).toMatch(/nhãn[^\n]*xác suất, tuổi, giới tính[^\n]*"hệ thống thấy"/);
  });
  it("đổi giọng: hạ 1 mức với 1 tín hiệu khó, nâng khi có 2 tín hiệu tự làm; Thấp từ bước đầu, Cao chờ thêm 1 tín hiệu; câu chuyển của guideline", () => {
    const d = section("Đổi giọng giữa cuộc gọi");
    expect(d).toMatch(/Hạ 1 mức ngay khi có 1 tín hiệu khó; nâng 1 mức chỉ khi có 2 tín hiệu tự làm được\. Độ tin cậy Thấp: áp dụng ngay từ bước đầu tiên\. Độ tin cậy Cao: [^\n]*chờ thêm 1 tín hiệu/);
    expect(d).toMatch(/Tín hiệu khó: kẹt cùng một bước 2 lần; im lặng quá 10 giây[^\n]*hỏi lại cùng một câu; gọi sai tên nút; nói "không biết làm"/);
    for (const t of ['"Để em chỉ từng chút một cho dễ nha."', '"Mình làm chậm lại một chút nha."', '"Anh/chị để đó, em làm giúp từ bên này cho anh/chị."', '"Dạ vậy em gửi đường dẫn để anh/chị làm cho nhanh nha."']) expect(d).toContain(t);
    expect(line("- B → làm thay")).toMatch(/"để con làm"[^\n]*theo mục Người nghe máy/); // E7: the merchant's child does it, no acting
  });
  it("leo thang: bộ phận chăm sóc khách hàng (mã TELESALE, Hub ghi CS) khi làm giúp từ xa không xong, cần giấy tờ, 2 lần 'phức tạp quá'/'thôi để sau', gần trần thời lượng; người thật ngay khi xin gặp người, nghi lừa đảo, tiền mất/chưa về", () => {
    expect(s).not.toMatch(/nhân viên tư vấn/); // the merchant never hears "Telesale" or "nhân viên tư vấn"
    expect(line("- Chuyển bộ phận chăm sóc khách hàng")).toMatch(/create_ticket TELESALE[^\n]*làm giúp từ xa mà vẫn không xong[^\n]*giấy tờ[^\n]*lần thứ hai "phức tạp quá" hay "thôi để sau"[^\n]*gần \d+ phút mà chưa xong[^\n]*Hệ thống tự nói ai sẽ gọi lại và trong bao lâu/);
    expect(line("- Giao người ngay")).toMatch(/xin gặp người → handoff_human CS; nghi lừa đảo → create_ticket RISK; mất tiền hoặc tiền chưa về[^\n]*bất kể số tiền → create_ticket CS_PAYMENT/);
  });
  it("thẻ hồ sơ: nhắc lại việc tự làm, nhận trách nhiệm khi có luật cứng, nhãn cửa hàng cho loa/SIM và nhãn MID cho tiền", () => {
    expect(line("- memory trong thẻ voice")).toMatch(/"như lần trước anh\/chị tự gia hạn mạng cho loa"/);
    expect(line("- takeResponsibility là true")).toMatch(/nhận trách nhiệm/);
    expect(line("- byIssue có trong thẻ")).toMatch(/loa, SIM[^\n]*ví, tài khoản, tiền về[^\n]*người nhà, nhân viên không đồng ý thay chủ việc liên quan tiền/);
  });
  it("giữ xác thực hiện tại: verify_caller bằng 4 số cuối căn cước", () => {
    expect(s).toMatch(/xác thực bằng verify_caller \(hỏi 4 số cuối căn cước công dân\)/);
  });
  it("dynamicSystem: thẻ voice mang mức, độ tin cậy và đúng câu hỏi được phép; không mang xác suất", () => {
    const m = makeMerchant({ segment: makeSegment("B", { lean: "A", confidence: { level: "Trung bình", pct: 70 }, askNext: [{ code: "K3", name: "", question: "x" }, { code: "H12", name: "", question: "y" }] }) });
    const d = dynamicSystem(m, "outbound", "nurturing", NOW);
    expect(d).toContain('"voiceLevel":"B nghiêng A"'); expect(d).toContain('"confidence":"Trung bình"');
    expect(d).toContain(`"askNext":["${ASK_QUESTION.K3}"]`); expect(d).not.toContain(ASK_QUESTION.H12!); expect(d).not.toMatch(/"pct"|"probs"|70/);
  });
});
