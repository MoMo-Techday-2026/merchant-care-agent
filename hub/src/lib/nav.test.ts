import { expect, it } from "vitest";
import { navs } from "./nav";

it("Dữ liệu merchant nằm trong nhóm Cấu hình (trước Sự cố, Cấu hình chung), không còn ở Tổng quan", () => {
  const group = (g: string) => navs.filter(n => n.group === g && !n.parent).map(n => n.title);
  expect(group("Cấu hình")).toEqual(["Dữ liệu merchant", "Sự cố", "Cấu hình chung"]);
  expect(group("Tổng quan")).not.toContain("Dữ liệu merchant");
});

it("Kênh tiếp cận: AI Call Center đứng đầu, nhóm này nằm trên cùng menu; Thông báo dùng quyền comms (Ops, Admin)", async () => {
  const { can, moduleOf } = await import("./permissions");
  expect(navs.filter(n => n.group === "Kênh tiếp cận").map(n => n.title)).toEqual(["AI Call Center*", "Thông báo", "CS", "Sale / FO"]);
  const { navGroups } = await import("./nav");
  expect(navGroups).toEqual(["Kênh tiếp cận", "Tổng quan", "Cấu hình"]);
  expect(moduleOf("/noti")).toBe("comms");
  expect([can("OPS_TEAM", "comms"), can("ADMIN", "comms"), can("TELESALE", "comms"), can("FIELD_SALE", "comms")]).toEqual([true, true, false, false]);
});

it("Trang đăng nhập: thẻ vai trò theo thứ tự CS → Ops team → Sale/FO → Admin, chú thích quyền lấy từ bảng quyền", async () => {
  const { pagesFor } = await import("./nav");
  const { loginRoles, roles } = await import("./labels");
  expect(loginRoles.map(r => roles[r])).toEqual(["CS", "Ops team", "Sale / FO", "Admin"]);
  for (const r of loginRoles) expect(pagesFor(r).edit.length + pagesFor(r).view.length, r).toBeGreaterThan(0);
  expect(pagesFor("TELESALE").edit).toContain("CS");
  expect(pagesFor("FIELD_SALE").edit).toEqual(["Sale / FO"]);
  expect(pagesFor("ADMIN").edit).toContain("Cấu hình chung");
  expect([...pagesFor("TELESALE").edit, ...pagesFor("TELESALE").view]).not.toContain("Thống kê");
  // một trang không nằm ở cả hai danh sách
  for (const r of loginRoles) expect(pagesFor(r).edit.filter(t => pagesFor(r).view.includes(t)), r).toEqual([]);
});

it("Insight là tab trong Thống kê, Điều phối chăm sóc là tab trong Cấu hình chung: không có mục riêng trên menu", async () => {
  const { sidebarNavs, childPaths } = await import("./nav");
  const group = (g: string) => sidebarNavs.filter(n => n.group === g).map(n => n.title);
  expect(group("Tổng quan")).toEqual(["Thống kê"]);
  expect(group("Cấu hình")).toEqual(["Dữ liệu merchant", "Sự cố", "Cấu hình chung"]);
  expect(childPaths("dashboard")).toEqual(["/insights"]);
  expect(childPaths("settings")).toEqual(["/orchestrator"]);
});
