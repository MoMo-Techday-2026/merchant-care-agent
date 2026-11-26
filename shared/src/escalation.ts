import { CONFIG, type RuleConfig } from "./config.js";
import type { Handoff } from "./types.js";

export function normalizeVi(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/\s+/g, " ").trim();
}

const RULES: { to: Handoff["to"]; reason: string; re: RegExp }[] = [
  { to: "RISK", reason: "Nghi gian lận", re: /\b(lua dao|dan de (ma )?qr|qr (bi )?dan de|ma qr la|bi hack|gian lan)\b/ },
  { to: "RETENTION", reason: "Merchant muốn rời", re: /\b(khong (muon )?dung (loa|momo)( momo)? nua|huy (loa|dich vu)|tra (lai )?loa|bo momo|chuyen sang (dung )?loa (cua )?ngan hang)\b/ },
  { to: "CS", reason: "Khiếu nại", re: /\b(khieu nai|kien (momo|cong ty)|bao cong an|len bao|boc phot)\b/ },
  { to: "CS", reason: "Merchant xin gặp người", re: /\b(gap (nhan vien|nguoi that|nguoi ho tro|tong dai)|noi chuyen voi (nguoi that|nhan vien)|tong dai vien|ai do goi lai|chuyen (cho |sang )?(nguoi|nhan vien|tong dai))\b/ },
];

export function checkEscalation(i: { text: string; misunderstandCount: number; amount?: number }, cfg: RuleConfig = CONFIG): Handoff | null {
  const t = normalizeVi(i.text);
  for (const r of RULES) if (r.re.test(t)) return { to: r.to, reason: r.reason };
  if (i.misunderstandCount >= 2) return { to: "CS", reason: "Agent không hiểu 2 lần liên tiếp" };
  if (i.amount !== undefined && i.amount > cfg.amountHandoffThreshold) return { to: "CS_PAYMENT", reason: "Số tiền vượt ngưỡng" };
  return null;
}
