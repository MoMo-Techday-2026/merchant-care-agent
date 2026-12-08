import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "@mca/http";
import { openDb } from "../db.js";
import { registerPublic } from "./public.js";
import { PHONE_DATA_ROUTES } from "./phone.js";

const req = (method: string, path: string) => ({ method, path }) as Parameters<typeof PHONE_DATA_ROUTES>[0];

describe("phiên điện thoại thật: chặn mặc định", () => {
  it("danh sách cho phép chỉ khớp mã cuộc gọi dạng UUID, không khớp route có tên", () => {
    expect(PHONE_DATA_ROUTES(req("GET", "/calls/4a9d5b93-8a06-403b-a99e-95437b18eee8"))).toBe(true);
    for (const p of ["/calls/active", "/calls", "/calls/C-0001", "/calls/4a9d5b93-8a06-403b-a99e-95437b18eee8/review", "/merchants", "/phone/ring", "/phone/reset"]) expect(PHONE_DATA_ROUTES(req("GET", p)), p).toBe(false);
    expect(PHONE_DATA_ROUTES(req("POST", "/calls/4a9d5b93-8a06-403b-a99e-95437b18eee8"))).toBe(false);
  });
  it("kể cả khi guard lỡ cho qua, các route cuộc gọi khác vẫn trả 403 cho phiên điện thoại; xem theo id chỉ cho cuộc gọi của anh Tân", async () => {
    const db = openDb(":memory:");
    try {
      const app = createApp({ accessCode: "c", dailyCap: 100, perMinute: 100, mount: "/api/v1", phone: { session: () => "ok", allow: () => true }, routes: r => registerPublic(r, db) });
      const P = { "x-phone-session": "t" };
      await request(app).get("/api/v1/calls/active").set(P).expect(403, { error: "phone_scope" });
      await request(app).get("/api/v1/calls?limit=5").set(P).expect(403, { error: "phone_scope" });
      const other = (await request(app).get("/api/v1/calls?limit=1").set({ "x-access-code": "c" }).expect(200)).body.items[0].id as string;
      await request(app).get(`/api/v1/calls/${other}`).set(P).expect(403, { error: "phone_scope" });
      const { callId } = db.repos.rings.ringOutbound("M-H00005");
      expect((await request(app).get(`/api/v1/calls/${callId}`).set(P).expect(200)).body).toMatchObject({ merchantId: "M-H00005", ring: "ringing" });
    } finally { db.close(); }
  });
});
