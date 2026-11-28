import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { spokenText } from "./spoken.js";

describe("quyết định 2: bot không nói từ viết tắt", () => {
  it.each([
    ["chị đọc giúp em 4 số cuối CCCD ạ", "chị đọc giúp em 4 số cuối căn cước công dân ạ"],
    ["MoMo không bao giờ hỏi mã OTP, chị đừng đọc mã OTP cho ai nha.", "MoMo không bao giờ hỏi mã xác thực, chị đừng đọc mã xác thực cho ai nha."],
    ["Gia hạn SIM gói 12 tháng 50.000đ", "Gia hạn sim gói 12 tháng 50.000 đồng"],
    ["khách quét mã QR mà loa không báo", "khách quét mã thanh toán mà loa không báo"],
    ["giấy phép ĐKKD, HKD, STK, SĐT", "giấy phép đăng ký kinh doanh, hộ kinh doanh, số tài khoản, số điện thoại"],
    ["Loa đang online, khu vực TP.HCM", "Loa đang có mạng, khu vực Thành phố Hồ Chí Minh"],
    ["khoản 35k hồi trưa", "khoản 35 nghìn hồi trưa"],
  ])("%s", (t, said) => { expect(spokenText(t)).toBe(said); });
  it("không đụng chữ thường và tên riêng", () => {
    for (const t of ["Dạ em là Mai, trợ lý tổng đài tự động của MoMo.", "Ai đang cầm máy vậy ạ?", "Cơm Tấm Cô Ba", "pin của loa đang yếu", "loa đuôi Y6W"]) expect(spokenText(t)).toBe(t);
  });
  it("kho phát lại: không còn CCCD, không còn SIM 19 ngày (ngưỡng 7 ngày)", () => {
    const raw = readFileSync(new URL("../../services/data/seed/transcripts.json", import.meta.url), "utf8");
    expect(raw).not.toMatch(/CCCD|19 ngày|mười chín ngày/);
    // every agent line, once read aloud, has no capitalised abbreviation left except the speaker model code
    const items = JSON.parse(raw) as { lines: { role: string; text: string }[] }[];
    const left = items.flatMap(t => t.lines.filter(l => l.role === "agent").flatMap(l => spokenText(l.text).match(/(?<![\p{L}\d])[A-ZĐ][A-Z0-9Đ]+(?![\p{L}\d])/gu) ?? []));
    expect([...new Set(left)].filter(w => w !== "Y6W")).toEqual([]);
  });
});
