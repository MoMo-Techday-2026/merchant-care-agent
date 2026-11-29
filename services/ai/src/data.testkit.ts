// Test/eval only (skipped by the architecture test): runs the real data app in process and talks to it through httpPort.
import { createDataApp } from "../../data/src/app.js";
import { openDb, type Db } from "../../data/src/db.js";
import { httpPort, type DataPort } from "./dataPort.js";

export async function startData(now: () => Date): Promise<{ port: DataPort; db: Db; url: string; close(): void }> {
  const db = openDb(":memory:", now);
  const server = createDataApp({ db, accessCode: "x", internalToken: "t" }).listen(0);
  await new Promise<void>(r => server.once("listening", () => r()));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { port: httpPort(url, "t"), db, url, close: () => { server.close(); db.close(); } };
}
