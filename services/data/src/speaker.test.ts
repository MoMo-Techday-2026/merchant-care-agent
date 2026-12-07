import { describe, it, expect } from "vitest";
import request from "supertest";
import { demoNow, type SpeakerConfigView } from "@mca/shared";
import { createDataApp } from "./app.js";
import { openDb } from "./db.js";
import { SPEAKER_MESSAGES } from "./repos/speakerConfig.js";

// Kênh tiếp cận › Thông báo › Loa thông báo: sentence per message + play order, Admin only, audited.
const H = { "x-access-code": "x" };
const mk = () => {
  const db = openDb(":memory:", () => demoNow());
  return { db, app: createDataApp({ db, accessCode: "x", internalToken: "t", dailyCap: 10_000, perMinute: 10_000 }) };
};
const body = (v: SpeakerConfigView) => v.messages.map(m => ({ key: m.key, selected: m.selected }));

describe("Loa thông báo", () => {
  it("mặc định: báo tiền đứng đầu, câu đầu tiên mỗi loại", async () => {
    const { app } = mk();
    const v = (await request(app).get("/api/v1/noti/speaker").set(H).expect(200)).body as SpeakerConfigView;
    expect(v.messages.map(m => m.key)).toEqual(SPEAKER_MESSAGES.map(d => d.key));
    expect(v.messages[0]).toMatchObject({ key: "payment", locked: true, selected: 0 });
    expect(v.messages.every(m => m.options.every(o => o.length <= 120))).toBe(true);
  });

  it("Admin đổi câu và thứ tự; lưu, ghi nhật ký; báo tiền luôn đứng đầu", async () => {
    const { app, db } = mk();
    const v = (await request(app).get("/api/v1/noti/speaker").set(H)).body as SpeakerConfigView;
    const [pay, ...rest] = body(v), next = [pay!, ...rest.reverse()].map(m => m.key === "battery_low" ? { ...m, selected: 1 } : m);
    const saved = (await request(app).put("/api/v1/noti/speaker").set(H).send({ messages: next, reason: "Ưu tiên thiết bị", by: "ADMIN" }).expect(200)).body as SpeakerConfigView;
    expect(saved.messages.map(m => m.key)).toEqual(next.map(m => m.key));
    expect(saved.messages.find(m => m.key === "battery_low")!.selected).toBe(1);
    expect(saved.updatedBy).toBe("ADMIN");
    expect(((await request(app).get("/api/v1/noti/speaker").set(H)).body as SpeakerConfigView).messages.map(m => m.key)).toEqual(next.map(m => m.key));
    expect(db.raw.prepare("SELECT count(*) AS n FROM audit WHERE entity_id = 'speaker'").get()).toMatchObject({ n: 1 });

    const put = (messages: object[], by = "ADMIN") => request(app).put("/api/v1/noti/speaker").set(H).send({ messages, reason: "Thử", by });
    await put([...rest, pay!]).expect(400); // báo tiền không được xuống dưới
    await put(next.map(m => m.key === "welcome" ? { ...m, selected: 9 } : m)).expect(400); // câu không có
    await put(next.map((m, i) => i === 1 ? { ...m, key: "unknown" } : m)).expect(400);
    await put(next, "OPS_TEAM").expect(403); // Ops chỉ xem
    const bad = (await put(next.map(m => m.key === "payment" ? { ...m, selected: 1 } : m)).expect(400)).body; // câu báo nhận tiền cố định
    expect(bad.error).toBe("locked_message");
    await request(app).put("/api/v1/noti/speaker").set(H).send({ messages: next, by: "ADMIN" }).expect(400); // cần lý do
  });
});
