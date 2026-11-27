export type KbTier = "inline" | "search";

/** Sheet slug (the "slug: …" line in each sheet header) → tier. Unknown slugs throw at build time so a new sheet never slips in. */
export const KB_TIERS: Readonly<Record<string, KbTier | "exclude">> = {
  "loa-soundbox-ho-tro-ky-thuat-loa": "inline", "loa-soundbox-tu-van-mua-loa": "inline", "loa-soundbox-chuong-trinh-gioi-thieu-loa": "inline",
  "kiem-tra-giao-dich": "inline", "ma-qr": "inline", "lien-he-nguoi-ho-tro": "inline",
  "thong-tin-tai-khoan": "search", "doanh-thu": "search", "chuong-trinh-khuyen-mai-uu-dai": "search", "meo-kinh-doanh": "search", "thue": "search", "suc-khoe-cua-hang": "search",
  // Credit products are regulated advice in an outbound call; the other three are one-row fallback stubs.
  "vay": "exclude", "vi-tra-sau": "exclude", "tang-truong-cua-hang": "exclude", "thanh-toan-chi-tieu": "exclude", "thong-ke-phan-tich-khach-hang": "exclude",
};

/** The voice agent is "Mai", never the in-app chatbot "Moni" (guideline §2). Also drops "(Câu chữ/tone theo system prompt…)" authoring notes. */
export function sanitizeKb(text: string): string {
  return text.replace(/\bMoni\b/g, "MoMo").replace(/ *\(Câu chữ[^)]*\)/g, "").replace(/ {2,}/g, " ");
}
