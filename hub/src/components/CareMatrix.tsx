import { Fragment, type CSSProperties, type ReactNode } from 'react';
import { AlertTriangle, ArrowRight, Sprout } from 'lucide-react';
import type { HandoffRow, MerchantRow } from '@mca/shared';
import { minutes, now } from '../lib/format';
import { TERMS } from '../lib/terms';

export type CareTierKey = 'incident' | 'care';
export type CareStepKey = 'in_app' | 'ai_call' | 'cs' | 'fo';
/** 2 hàng của ma trận: ca sự cố (merchant đang bị một sự cố mở ảnh hưởng) ở trên, còn lại là chăm sóc nuôi dưỡng. */
export const CARE_TIERS = [{ key: 'incident', label: TERMS.incidentCase, Icon: AlertTriangle }, { key: 'care', label: TERMS.nurtureCase, Icon: Sprout }] as const;
export type CareTier = typeof CARE_TIERS[number];
export interface CareStep { key: CareStepKey; name: string; unit: string; hint: string; n: Record<CareTierKey, number> }
/** Số merchant theo bước × hàng, để so trước / sau (vd duyệt một sự cố). */
export type CareCounts = Record<CareStepKey, Record<CareTierKey, number>>;

const NEW_DAYS = 7, DAY = 86_400_000;
/** Merchant nhận loa trong 7 ngày luôn có mặt ở Điều phối, kể cả khi chưa có bước chăm sóc nào. */
export const isNewMerchant = (m: MerchantRow) => !!m.onboardedAt && now().getTime() - Date.parse(m.onboardedAt) <= NEW_DAYS * DAY;
export const isIncidentCase = (m: MerchantRow) => !!m.openIncidentId;

/** Thang 4 bước của Điều phối chăm sóc (Thông báo → AI Call Center → CS/Telesale → Sale/FO), mỗi bước tách ca sự cố / nuôi dưỡng.
 * Thông báo, AI gọi: merchant có bước kế tiếp ở kênh đó. CS, Sale/FO: merchant có ca đang chờ người (CS = mọi đội ở văn phòng, Sale/FO = đội tận điểm bán).
 * `inRange` lọc theo ngày chăm sóc (merchant) và ngày tạo ca (handoff); bỏ trống là lấy tất cả. */
export function careMatrix(all: MerchantRow[], handoffs: HandoffRow[], followupMinutes?: number,
  inRange: { care: (m: MerchantRow) => boolean; handoff: (h: HandoffRow) => boolean } = { care: () => true, handoff: () => true }) {
  const pool = all.filter(m => (m.touch || m.needsReview || m.orchestration || isNewMerchant(m)) && inRange.care(m));
  const waiting = { cs: new Map<string, HandoffRow>(), fo: new Map<string, HandoffRow>() };
  for (const h of handoffs) if (!h.doneAt && inRange.handoff(h)) { const w = waiting[h.to === 'FO' ? 'fo' : 'cs'], o = w.get(h.merchantId); if (!o || h.slaDueAt < o.slaDueAt) w.set(h.merchantId, h); }
  const byId = new Map(all.map(m => [m.id, m]));
  const split = (ms: (MerchantRow | undefined)[]) => { const incident = ms.filter(m => m && isIncidentCase(m)).length; return { incident, care: ms.length - incident }; };
  const steps: CareStep[] = [
    { key: 'in_app', name: TERMS.noti, n: split(pool.filter(m => m.touch?.channel === 'in_app')), unit: 'merchant sắp nhận', hint: followupMinutes !== undefined ? `Chưa làm sau ${minutes(followupMinutes)} thì AI gọi nhắc` : 'Merchant tự làm theo hướng dẫn' },
    { key: 'ai_call', name: TERMS.aiCall, n: split(pool.filter(m => m.touch?.channel === 'ai_call')), unit: 'merchant sắp được gọi', hint: 'Gọi hướng dẫn, làm giúp nếu merchant kẹt' },
    { key: 'cs', name: TERMS.telesale, n: split([...waiting.cs.keys()].map(id => byId.get(id))), unit: 'merchant chờ xử lý', hint: 'Các đội CS nhận ca AI chưa xử lý xong' },
    { key: 'fo', name: TERMS.field, n: split([...waiting.fo.keys()].map(id => byId.get(id))), unit: 'merchant chờ xử lý', hint: 'Việc cần đến tận điểm bán' },
  ];
  return { pool, waiting, steps };
}

export const countsOf = (steps: CareStep[]) => Object.fromEntries(steps.map(s => [s.key, { ...s.n }])) as CareCounts;

/** Ma trận 4 bước × 2 hàng (ô bước hồng ở trên). Ô số do nơi dùng vẽ: nút lọc bảng ở Điều phối, ô số kèm thay đổi ở popup sau khi duyệt sự cố.
 * `corner`: ô góc trên trái, phía trên nhãn hàng (popup đặt logo Argus ở đây; trang Điều phối để trống). */
export default function CareMatrixView({ steps, cell, className = '', corner }: { steps: CareStep[]; cell: (s: CareStep, t: CareTier) => ReactNode; className?: string; corner?: ReactNode }) {
  return <div className={`care-matrix ${className}`} role="group" aria-label="Thứ tự leo thang">
    <div className="care-matrix-row head">
      <span className="care-matrix-corner">{corner}</span>
      {/* --i: thứ tự bước, để các ô bước + mũi tên sáng lần lượt thành chuỗi (CSS flow-chain-*) */}
      {steps.map((s, i) => <Fragment key={s.key}>{i > 0 && <ArrowRight className="ladder-arrow" size={16} aria-hidden style={{ '--i': i } as CSSProperties}/>}
        <span className="care-matrix-step" style={{ '--i': i } as CSSProperties}><span className="ladder-name">{s.name}</span><span className="ladder-unit">{s.unit}</span><small>{s.hint}</small></span>
      </Fragment>)}
    </div>
    {CARE_TIERS.map(t => <div key={t.key} className={`care-matrix-row ${t.key}`}>
      <span className="care-matrix-label"><t.Icon size={15}/>{t.label}</span>
      {steps.map((s, i) => <Fragment key={s.key}>{i > 0 && <span aria-hidden/>}{cell(s, t)}</Fragment>)}
    </div>)}
  </div>;
}
