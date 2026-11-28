import { expect, it } from "vitest";
import { SPOKEN as server } from "../../../shared/src/spoken";
import { SPOKEN, spokenText } from "./spoken";

it("giọng đọc trình duyệt dùng đúng bảng đổi viết tắt của máy chủ", () => {
  const plain = (t: [RegExp, string][]) => t.map(([re, say]) => [re.source, re.flags, say]);
  expect(plain(SPOKEN)).toEqual(plain(server));
  expect(spokenText("chị đọc giúp em 4 số cuối CCCD ạ")).toBe("chị đọc giúp em 4 số cuối căn cước công dân ạ");
});
