import type { DatabaseSync } from "node:sqlite";
import type { SpeakerConfigView, SpeakerMessage, SpeakerMessageInput } from "@mca/shared";
import { HttpErr, row, run, type Ctx } from "./ctx.js";
import type { AuditRepo } from "./audit.js";

/** Kênh tiếp cận › Thông báo › Loa thông báo: which approved sentence the speaker reads for each kind of message, and the play order when several wait at once.
 * Stored as settings row 'speaker' = { order: key[], selected: { <key>: index } }; a missing or unreadable row = default order, first sentence of each. */
export const SPEAKER_SETTINGS_KEY = "speaker";

interface SpeakerDef { key: string; kind: string; title: string; when: string; options: string[]; locked?: boolean }
/** Default play order (top = plays first). Sentences are short (≤ 120 characters) and read aloud as written; {…} is filled per merchant at send time. */
export const SPEAKER_MESSAGES: SpeakerDef[] = [
  { key: "payment", kind: "Giao dịch", title: "Báo nhận tiền", when: "Mỗi giao dịch thanh toán thành công", locked: true,
    options: ["MoMo đã nhận {số tiền} đồng", "Đã nhận {số tiền} đồng qua MoMo", "Thanh toán thành công {số tiền} đồng"] },
  { key: "incident", kind: "Sự cố", title: "Thông báo sự cố", when: "Khi người phụ trách duyệt nội dung sự cố",
    options: ["MoMo thông báo: hệ thống đang gặp sự cố. Tiền khách chuyển vẫn vào ví đầy đủ.",
      "MoMo thông báo: loa có thể báo tiền chậm. Anh chị xem giao dịch trong ứng dụng MoMo.",
      "MoMo xin lỗi vì sự cố. Tiền vẫn vào ví đầy đủ, MoMo sẽ báo khi hệ thống ổn định."] },
  { key: "recovery", kind: "Sự cố", title: "Sự cố đã xử lý xong", when: "Khi sự cố được xử lý xong",
    options: ["MoMo thông báo: sự cố đã được khắc phục, loa báo tiền bình thường.", "Hệ thống MoMo đã hoạt động lại bình thường. Cảm ơn anh chị đã kiên nhẫn."] },
  { key: "sim_expiring", kind: "Thiết bị", title: "Gói mạng loa sắp hết hạn", when: "Còn vài ngày trước khi gói mạng của loa hết hạn",
    options: ["Gói mạng của loa còn {số ngày} ngày. Anh chị gia hạn trong ứng dụng MoMo nhé.",
      "Mạng của loa sắp hết hạn. Vui lòng gia hạn trong ứng dụng MoMo.",
      "MoMo nhắc: gia hạn gói mạng cho loa để không bị gián đoạn báo tiền."] },
  { key: "battery_low", kind: "Thiết bị", title: "Pin loa yếu", when: "Pin loa xuống dưới ngưỡng cảnh báo",
    options: ["Pin loa yếu, anh chị vui lòng sạc loa.", "Pin loa còn {pin} phần trăm, vui lòng cắm sạc.", "MoMo nhắc: sạc loa để không lỡ báo tiền."] },
  { key: "reconnected", kind: "Thiết bị", title: "Loa có mạng lại", when: "Loa kết nối lại sau khi mất mạng",
    options: ["Loa đã kết nối lại, sẵn sàng báo tiền.", "Loa MoMo đã có mạng trở lại."] },
  { key: "welcome", kind: "Kích hoạt", title: "Chào mừng loa mới", when: "Lần đầu loa được bật và gắn vào cửa hàng",
    options: ["Loa MoMo đã sẵn sàng báo tiền. Chúc cửa hàng buôn may bán đắt.", "Chào mừng anh chị đến với loa báo tiền MoMo."] },
  { key: "nurturing", kind: "Chăm sóc định kỳ", title: "Hỏi thăm định kỳ", when: "Theo nhịp chăm sóc định kỳ",
    options: ["MoMo gửi lời hỏi thăm, chúc anh chị buôn may bán đắt.", "Cảm ơn anh chị đã đồng hành cùng MoMo. Cần hỗ trợ, gọi 1900 5454 41."] },
];
const DEF = new Map(SPEAKER_MESSAGES.map(d => [d.key, d]));

interface StoredSpeaker { order: string[]; selected: Record<string, number>; updatedAt: string | null; updatedBy: string | null }

export function readSpeaker(db: DatabaseSync): StoredSpeaker {
  const s = row<{ value: string; updatedAt: string; updatedBy: string }>(db, "SELECT value, updated_at AS updatedAt, updated_by AS updatedBy FROM settings WHERE key = ?", SPEAKER_SETTINGS_KEY);
  if (!s) return { order: [], selected: {}, updatedAt: null, updatedBy: null };
  try { const v = JSON.parse(s.value) as Partial<StoredSpeaker>; return { order: v.order ?? [], selected: v.selected ?? {}, updatedAt: s.updatedAt, updatedBy: s.updatedBy }; }
  catch { return { order: [], selected: {}, updatedAt: s.updatedAt, updatedBy: s.updatedBy }; }
}

/** Stored order first (unknown keys dropped), then any message added since in default order; locked messages always on top. */
function view(s: StoredSpeaker): SpeakerConfigView {
  const keys = [...s.order.filter(k => DEF.has(k)), ...SPEAKER_MESSAGES.map(d => d.key).filter(k => !s.order.includes(k))];
  const defs = keys.map(k => DEF.get(k)!), ordered = [...defs.filter(d => d.locked), ...defs.filter(d => !d.locked)];
  const messages: SpeakerMessage[] = ordered.map(d => {
    const i = s.selected[d.key];
    return { key: d.key, kind: d.kind, title: d.title, when: d.when, options: d.options, selected: Number.isInteger(i) && i! >= 0 && i! < d.options.length ? i! : 0, locked: !!d.locked };
  });
  return { messages, updatedAt: s.updatedAt, updatedBy: s.updatedBy };
}

export function speakerRepo({ db, now, tx }: Ctx, audit: AuditRepo) {
  return {
    config: (): SpeakerConfigView => view(readSpeaker(db)),
    /** Admin picks a sentence per message and the play order. Every message exactly once, locked ones first, index in range; else 400. Audit keeps before/after. */
    put(list: SpeakerMessageInput[], by: string, reason: string): SpeakerConfigView {
      const keys = list.map(m => m.key);
      if (keys.length !== SPEAKER_MESSAGES.length || new Set(keys).size !== keys.length || keys.some(k => !DEF.has(k))) throw new HttpErr(400, "bad_messages");
      if (list.some(m => !Number.isInteger(m.selected) || m.selected < 0 || m.selected >= DEF.get(m.key)!.options.length)) throw new HttpErr(400, "bad_option");
      const locked = SPEAKER_MESSAGES.filter(d => d.locked).length;
      if (list.some((m, i) => !!DEF.get(m.key)!.locked !== i < locked)) throw new HttpErr(400, "locked_first");
      // Câu báo nhận tiền cố định: không đổi được câu đã chọn
      const current = view(readSpeaker(db)).messages;
      if (list.some(m => DEF.get(m.key)!.locked && m.selected !== current.find(c => c.key === m.key)?.selected)) throw new HttpErr(400, "locked_message");
      tx(() => {
        const before = readSpeaker(db), next = { order: keys, selected: Object.fromEntries(list.map(m => [m.key, m.selected])) };
        run(db, "INSERT INTO settings(key, value, updated_at, updated_by) VALUES(?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
          SPEAKER_SETTINGS_KEY, JSON.stringify(next), now().toISOString(), by);
        audit.add({ actor: by, entity: "settings", entityId: SPEAKER_SETTINGS_KEY, action: "settings_update",
          before: JSON.stringify({ order: before.order, selected: before.selected }), after: JSON.stringify(next), reason });
      });
      return view(readSpeaker(db));
    },
  };
}
export type SpeakerRepo = ReturnType<typeof speakerRepo>;
