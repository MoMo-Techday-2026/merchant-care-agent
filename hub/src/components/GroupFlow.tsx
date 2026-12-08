import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Group } from '@mca/shared';
import { Modal } from './ui';

const GROUPS = ['A', 'B', 'C'] as const;
/** Màu đích của tia sáng chạy trên dây, theo màu nhóm của box. */
const TINT: Record<Group, string> = { A: '#17B26A', B: '#F2B705', C: '#F04438' };
interface Geo { w: number; h: number; sx: number; sy: number; ends: number[] }

/** Hình minh hoạ một merchant (vòng tròn), vẽ bằng SVG để không phụ thuộc ảnh ngoài. */
function UserArt({ id }: { id: string }) {
  return <svg viewBox="0 0 64 64" width="60" height="60" aria-hidden focusable="false">
    <defs>
      <radialGradient id={`${id}-bg`} cx="35%" cy="25%" r="85%"><stop offset="0" stopColor="#FFF2F8"/><stop offset="1" stopColor="#F6B3D5"/></radialGradient>
      <linearGradient id={`${id}-shirt`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#E8459C"/><stop offset="1" stopColor="#B8196F"/></linearGradient>
      <clipPath id={`${id}-clip`}><circle cx="32" cy="32" r="32"/></clipPath>
    </defs>
    <g clipPath={`url(#${id}-clip)`}>
      <rect width="64" height="64" fill={`url(#${id}-bg)`}/>
      <path d="M27.5 35h9v10h-9z" fill="#E9B394"/>
      <path d="M8 66c0-14 10.5-22 24-22s24 8 24 22z" fill={`url(#${id}-shirt)`}/>
      <path d="M26.5 44.5l5.5 5.5 5.5-5.5" fill="none" stroke="#fff" strokeOpacity=".85" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
      <circle cx="32" cy="27" r="11.5" fill="#F6CDB0"/>
      <path d="M20.3 28C19.4 18.5 24.8 13 32 13s12.6 5.4 11.7 14c-2.5-4.4-7.1-6.6-12.7-6.4-4.6.2-8.6 2.8-10.7 7.4z" fill="#3D2B45"/>
      <circle cx="27.8" cy="28.6" r="1.35" fill="#3D2B45"/><circle cx="36.2" cy="28.6" r="1.35" fill="#3D2B45"/>
      <ellipse cx="25.6" cy="32" rx="2.2" ry="1.3" fill="#F28DB2" opacity=".55"/><ellipse cx="38.4" cy="32" rx="2.2" ry="1.3" fill="#F28DB2" opacity=".55"/>
      <path d="M29.3 32.8q2.7 2.1 5.4 0" fill="none" stroke="#B5546B" strokeWidth="1.4" strokeLinecap="round"/>
    </g>
  </svg>;
}

/** Dữ liệu merchant: avatar một merchant phía trên 3 box A/B/C, nối xuống từng box bằng dây kiểu Liquid glass, tia sáng chạy từ avatar
 * xuống 3 box (AI đang phân merchant vào nhóm), box sáng viền khi tia tới. Vị trí dây đo từ chính các box (`.group-legend-boxes > li`)
 * nên luôn cắm đúng giữa box khi đổi kích thước. Đang lọc một nhóm thì dây tới 2 nhóm còn lại mờ đi, không chạy tia. Màn hẹp (box xếp dọc) thì ẩn phần đầu.
 * `tints`: màu đích của tia sáng tới từng box (tab Mức độ urgent: A đỏ · B cam · C xanh biển).
 * Bấm avatar: popup "Nguồn dữ liệu đầu vào" (sơ đồ các nguồn đổ về Lakehouse, Iris đọc và ghi kết quả chăm sóc ngược về). */
export default function GroupFlow({ value = '', tints, children }: { value?: Group | ''; tints?: Record<Group, string>; children: ReactNode }) {
  const wrap = useRef<HTMLDivElement>(null), head = useRef<HTMLDivElement>(null), avatar = useRef<HTMLButtonElement>(null), [sources, setSources] = useState(false);
  const [geo, setGeo] = useState<Geo | null>(null), id = 'gf' + useId().replace(/[^a-zA-Z0-9]/g, '');
  useLayoutEffect(() => {
    const el = wrap.current; if (!el) return;
    const measure = () => {
      const h = head.current, a = avatar.current; if (!h || !a) return;
      const hb = h.getBoundingClientRect(), ab = a.getBoundingClientRect();
      if (!hb.width || !hb.height) { setGeo(null); return; } // phần đầu đang ẩn (màn hẹp)
      const ends = [...el.querySelectorAll<HTMLElement>('.group-legend-boxes > li')].map(li => { const b = li.getBoundingClientRect(); return b.left + b.width / 2 - hb.left; });
      setGeo({ w: hb.width, h: hb.height, sx: ab.left + ab.width / 2 - hb.left, sy: ab.top + ab.height / 2 - hb.top, ends });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure); ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // đường cong chữ S: đi xuống từ tâm avatar, toả ngang, rồi cắm thẳng xuống giữa box
  const path = (g: Geo, ex: number) => { const k = (g.h - g.sy) * 0.62; return `M${g.sx} ${g.sy}C${g.sx} ${g.sy + k} ${ex} ${g.h - k} ${ex} ${g.h}`; };
  return <div className="group-flow" ref={wrap}>
    <div className="group-flow-head" ref={head}>
      {geo && geo.ends.length === GROUPS.length && <svg className="group-flow-lines" width={geo.w} height={geo.h} viewBox={`0 0 ${geo.w} ${geo.h}`} aria-hidden focusable="false">
        <defs>
          {GROUPS.map((g, i) => <linearGradient key={g} id={`${id}-${g}`} gradientUnits="userSpaceOnUse" x1={geo.sx} y1={geo.sy} x2={geo.ends[i]} y2={geo.h}>
            <stop offset="0" stopColor="#FF4FA3"/><stop offset="1" stopColor={tints?.[g] ?? TINT[g]}/></linearGradient>)}
          {/* userSpaceOnUse: dây giữa thẳng đứng có khung bao rộng 0, vùng lọc theo khung bao sẽ làm mất quầng sáng */}
          <filter id={`${id}-glow`} filterUnits="userSpaceOnUse" x="0" y="0" width={geo.w} height={geo.h}><feGaussianBlur stdDeviation="3"/></filter>
        </defs>
        {GROUPS.map((g, i) => { const d = path(geo, geo.ends[i]);
          return <g key={g} className={`group-flow-line g-${g} ${value && value !== g ? 'off' : ''}`}>
            <path className="tube-edge" d={d}/><path className="tube" d={d}/><path className="tube-sheen" d={d}/>
            <path className="pulse-glow" d={d} pathLength={100} stroke={`url(#${id}-${g})`} filter={`url(#${id}-glow)`}/>
            <path className="pulse" d={d} pathLength={100} stroke={`url(#${id}-${g})`}/>
            <circle className="socket" cx={geo.ends[i]} cy={geo.h} r="4"/>
          </g>; })}
      </svg>}
      <button type="button" className="group-flow-avatar" ref={avatar} onClick={() => setSources(true)} aria-label="Xem nguồn dữ liệu đầu vào" title="Nguồn dữ liệu đầu vào"><UserArt id={id}/></button>
    </div>
    {children}
    <Modal open={sources} wide onClose={() => setSources(false)} title="Nguồn dữ liệu đầu vào">
      <img className="data-sources-img" src="/assets/data-sources.png" width={1344} height={1222} decoding="async"
        alt="Sơ đồ nguồn dữ liệu: CS, Telesale, FO, Sale, M4B, User MoMo và mô hình churn 30 ngày nạp D+1 (batch đêm) vào Lakehouse MoMo; bảng incident và ticket sự cố CS nạp real-time. Trong Lakehouse: Raw, Chuẩn hoá, lớp Phục vụ cho Iris đọc (merchant_360, churn_score, abc_label, incident_live, contact_guard), và lớp Ghi ngược sau chăm sóc. Iris đọc hồ sơ, nhãn, churn; chọn kênh, giao việc cho kênh chăm sóc (AI call center, Telesale, Sale, FO, noti in-app, noti loa), nhận kết quả và ghi ngược về Lakehouse."/>
    </Modal>
  </div>;
}
