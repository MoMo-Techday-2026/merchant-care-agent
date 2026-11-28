import { expect, it } from "vitest";
import { navs } from "./nav";

it("Dữ liệu merchant nằm trong nhóm Cấu hình (trước Incidents, Cấu hình chung), không còn ở Tổng quan", () => {
  const group = (g: string) => navs.filter(n => n.group === g).map(n => n.title);
  expect(group("Cấu hình")).toEqual(["Dữ liệu merchant", "Incidents", "Cấu hình chung"]);
  expect(group("Tổng quan")).not.toContain("Dữ liệu merchant");
});
