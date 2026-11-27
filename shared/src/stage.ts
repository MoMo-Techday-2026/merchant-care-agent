import { txnDropped } from "./journey.js";
import type { MerchantProfile, Stage } from "./types.js";

const DAY = 86400000;
const ageDays = (iso: string, now: Date) => (now.getTime() - new Date(iso).getTime()) / DAY;

// Hub lifecycle label derived from our lifecycle + transactions
export function stageOf(m: MerchantProfile, now: Date): Stage {
  const { deliveredAt, mappedAt, firstTxnAt, churnedAt } = m.lifecycle;
  if (!deliveredAt) return "REGISTERED"; // only a form registration without a speaker has no delivery: there is no speaker order in the data
  if (!mappedAt) return "UNMAPPED";
  if (!firstTxnAt) return "MAPPED_NO_TXN";
  if (ageDays(firstTxnAt, now) <= 7) return "ACTIVATED";
  if (churnedAt) return "CHURNED";
  if (!m.transactions.some(t => t.status === "success" && ageDays(t.at, now) <= 30)) return "DORMANT";
  return txnDropped(m, now) ? "AT_RISK" : "ACTIVE";
}
