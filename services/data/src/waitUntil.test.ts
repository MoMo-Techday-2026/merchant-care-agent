import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import type { NewMerchantBody } from "@mca/shared";

// Vercel (orchestrator-report risk 7): the post-201 orchestrator work is handed to @vercel/functions' waitUntil, so the instance is not frozen before finish() writes.
const calls: Promise<unknown>[] = [];
vi.mock("@vercel/functions", () => ({ waitUntil: (p: Promise<unknown>) => { calls.push(p); } }));

const BODY: NewMerchantBody = { storeName: "Bánh Cuốn Cô Liên", industry: "Ăn uống", businessType: "Hộ kinh doanh", segment: "MicroSME", ownerName: "Ngô Thị Liên", phone: "0911222333",
  province: "TP. Hồ Chí Minh", district: "Quận 5", ward: "Phường 2", street: "Trần Hưng Đạo", houseNumber: "88", addressType: "Địa chỉ cố định", operator: "Chủ cửa hàng",
  purchaseChannel: "Tự mua in-app", registeredBy: "Tự đăng ký", serial: "MM26-NEW-0099", model: "Y6W", acceptedTerms: true };

describe("api/index.ts: waitUntil", () => {
  it("POST /api/v1/merchants → 201 ngay, waitUntil nhận đúng một promise; promise xong thì điều phối đã ghi xong", async () => {
    vi.stubEnv("ACCESS_CODE", "judge"); vi.stubEnv("INTERNAL_TOKEN", "tok"); vi.stubEnv("KB_MODE", "mock");
    const { createHandler } = await import("../../../api/index.js");
    const fail = async () => { throw new Error("llm down"); }; // the agent errors → the rule fallback still runs inside the waited promise
    const app = await createHandler({ llm: { streamTurn: fail, parse: fail, text: fail } as never, dbPath: ":memory:" });
    const H = { "x-access-code": "judge" };
    const { id } = (await request(app).post("/api/v1/merchants").set(H).send(BODY).expect(201)).body;
    expect(calls).toHaveLength(1);
    await calls[0];
    const row = (await request(app).get("/api/v1/merchants").set(H)).body.items.find((r: { id: string }) => r.id === id);
    expect(row.orchestration.status).toBe("fallback");
    vi.unstubAllEnvs();
  }, 30_000); // seeds a full DB and starts both apps
});
