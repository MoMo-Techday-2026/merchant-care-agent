import { expect, it } from "vitest";
import { navs } from "./nav";

it("Dữ liệu merchant nằm trong nhóm Cấu hình (trước Sự cố, Cấu hình chung), không còn ở Tổng quan", () => {
  const group = (g: string) => navs.filter(n => n.group === g).map(n => n.title);
  expect(group("Cấu hình")).toEqual(["Dữ liệu merchant", "Sự cố", "Cấu hình chung"]);
  expect(group("Tổng quan")).not.toContain("Dữ liệu merchant");
});

it("Kênh tiếp cận đọc theo thứ tự leo thang; Thông báo dùng quyền comms (Ops, Admin)", async () => {
  const { can, moduleOf } = await import("./permissions");
  expect(navs.filter(n => n.group === "Kênh tiếp cận").map(n => n.title)).toEqual(["Thông báo", "AI Call Center", "CS", "Sale / FO"]);
  expect(moduleOf("/noti")).toBe("comms");
  expect([can("OPS_TEAM", "comms"), can("ADMIN", "comms"), can("TELESALE", "comms"), can("FIELD_SALE", "comms")]).toEqual([true, true, false, false]);
});
