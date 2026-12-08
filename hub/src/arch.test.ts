import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? sources(path) : /\.tsx?$/.test(path) && !/\.(test|testkit)\.ts$/.test(path) ? [path] : [];
  });
}

it("Hub chỉ dùng kiểu dữ liệu dùng chung và HTTP", () => {
  for (const path of sources("hub/src")) {
    const code = readFileSync(path, "utf8");
    expect(code, path).not.toMatch(/(?:import|export)\s+(?!type\b)[^;]*?from\s*["']@mca\/shared|import\s*\(\s*["']@mca\/shared/);
    expect(code, path).not.toMatch(/mocks\/|lib\/(care|journey|orchestrator|scoring|handoff|conversation|analytics)['"]/);
  }
  expect(readFileSync("hub/src/services/api.ts", "utf8")).not.toMatch(/\bdb\.|faker|assessCare|segment\(|planTouch/);
});

it("AI service truy cập dữ liệu qua DataPort", () => {
  for (const path of sources("services/ai/src")) {
    expect(readFileSync(path, "utf8"), path).not.toMatch(/node:sqlite|services\/data|openDb/);
  }
});

it("URL cập nhật đồng bộ: ô tìm kiếm lấy giá trị từ URL không mất chữ, không nhảy con trỏ, gõ dấu tiếng Việt được", () => {
  // Mặc định BrowserRouter đổi URL trong startTransition; input có value={params.get('q')} bị React đặt lại giá trị cũ sau mỗi phím
  // (gõ nhanh "che anh tan" còn "hn", gõ Telex "Tân" thành "TTaTâTânTân").
  expect(readFileSync("hub/src/main.tsx", "utf8")).toMatch(/<BrowserRouter useTransitions=\{false\}>/);
});
