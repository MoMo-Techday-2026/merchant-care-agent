import { careLabels } from './careLabels';
import type { CareType } from '../types/domain';
// Sync browser and server clocks so countdowns agree with server-side SLA checks.
let skew=0;
export const syncClock=(serverNow:string)=>{const at=Date.parse(serverNow);if(Number.isFinite(at))skew=at-Date.now();};
export const now=()=>new Date(Date.now()+skew);
export const num=(n:number)=>new Intl.NumberFormat('vi-VN',{maximumFractionDigits:2}).format(n);
export const pct=(n:number)=>`${num(n)}%`;
export const date=(d?:string|null)=>d?new Intl.DateTimeFormat('vi-VN',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(d)):'—';
export const shortDate=(d:string)=>new Intl.DateTimeFormat('vi-VN',{day:'2-digit',month:'2-digit',timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(d));
/** Vietnam clock time "HH:mm:ss" (when a call line was said). */
export const time=(d:string)=>new Intl.DateTimeFormat('vi-VN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(d));
export const day=(d:string)=>new Intl.DateTimeFormat('vi-VN',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(d));
/** Score with its sign and a Vietnamese decimal comma: +0,12 / −0,60. */
export const signed=(n:number)=>new Intl.NumberFormat('vi-VN',{minimumFractionDigits:2,maximumFractionDigits:2,signDisplay:'exceptZero'}).format(n);
/** Search key without accents or case, so "co ba" finds "Cô Ba" and "dong" finds "Đông". */
export const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/g,'d').toLowerCase();
/** Tên người dễ đọc: "LÂM GIA HÂN" → "Lâm Gia Hân" (dữ liệu nhân sự lưu chữ in hoa). */
export const personName=(s:string)=>s.toLocaleLowerCase('vi').replace(/(^|\s)(\p{L})/gu,(_,sp:string,c:string)=>sp+c.toLocaleUpperCase('vi'));
/** Chữ viết tắt được giữ in hoa khi bỏ cụm in hoa toàn bộ. */
const ACRONYM=/^(?:AI|CS|FO|SIM|ID|SLA|QR|OTP|M4B|TP|HCM|HN|KYC|POS|API|CSV|SMS|ZNS|VIP|ATM|NFC|GPS|VN|ABC|DNC|PIC|UTF|MB|\p{Lu}\p{N}*)$/u;
/** Web không hiển thị cụm chữ in hoa toàn bộ: "BÀ BA BÁN BÁNH" → "Bà Ba Bán Bánh".
 *  Chỉ đổi cụm từ 2 chữ in hoa liền nhau trở lên; chữ viết tắt (AI, CS, SIM, M4B, nhóm A…) giữ nguyên. */
export const noShout=(s:string)=>s.replace(/(?<![\p{L}\p{N}])\p{Lu}[\p{Lu}\p{M}\p{N}]*(?:[ \t]+\p{Lu}[\p{Lu}\p{M}\p{N}]*)+(?![\p{L}\p{N}])/gu,run=>{
  const parts=run.split(/([ \t]+)/);
  if(parts.every(w=>!w.trim()||ACRONYM.test(w)))return run;
  return parts.map(w=>!w.trim()||ACRONYM.test(w)?w:w.charAt(0)+w.slice(1).toLocaleLowerCase('vi')).join('');
});
/** Số ngày theo lịch Việt Nam (UTC+7), không theo 24 giờ: 23:00 hôm qua là "1 ngày trước", khớp bộ lọc "Hôm nay". */
export const relative=(d?:string|null)=>{if(!d)return'Chưa chăm sóc';const day=(t:number)=>Math.floor((t+7*3600000)/86400000);const n=day(now().getTime())-day(new Date(d).getTime());return n<=0?'Hôm nay':`${n} ngày trước`;};
export const minutes=(n:number)=>n<60?`${n} phút`:n%60?`${Math.floor(n/60)} giờ ${n%60} phút`:`${n/60} giờ`;
export const duration=(n:number)=>`${Math.floor(n/60).toString().padStart(2,'0')}:${Math.floor(n%60).toString().padStart(2,'0')}`;
/** Stored text may still carry internal names; show business wording only. */
export const plain=(t?:string|null)=>{if(!t)return t??'';const s=t.replace(/^(Enrich|Agent):\s*/,'Qua cuộc gọi AI: ').replace(/Agent Voice/g,'AI gọi').replace(/\bagent\b/gi,'AI').replace(/Dữ liệu seed:\s*/,'').replace(/\s*\(seed\)/,'').replace(/\s*·\s*seed\b/,'').replace(/hoá/g,'hóa').replace(/huỷ/gi,m=>m[0]==='H'?'Hủy':'hủy').replace(/in-app/gi,'trong ứng dụng').replace(/\bRisk\b/g,'Rủi ro').replace(/(\d)\s*(?:đồng|đ)(?![\p{L}])/gu,'$1đ').replace(/\brenew_sim\b/g,'gia hạn SIM').replace(/\breset\b/gi,m=>m[0]==='R'?'Khởi động lại':'khởi động lại').replace(/\boffline\b/gi,'mất kết nối').replace(/\bonline\b/gi,'kết nối').replace(/\bTranscript\b/g,'Lời thoại').replace(/\bdo-not-call\b/gi,'không gọi').replace(/\bMonitoring\b/g,'Hệ thống giám sát').replace(/\bcall-out\b/gi,'cuộc gọi thông báo').replace(/^system$/i,'Hệ thống giám sát').replace(/\bCCCD\b/g,'căn cước').replace(/\bPIC\b/g,'người phụ trách').replace(/\b[Ii]ncidents?\b/g,m=>m[0]==='I'?'Sự cố':'sự cố');const u=noShout(s);return u.charAt(0).toUpperCase()+u.slice(1);};
/** Audit before/after: no raw true/false; a stored capability letter (A/B/C, "auto B") shows in words; a note that was cut off ends with an ellipsis. */
export const auditValue=(kind:string,v?:string|null)=>{if(v===null||v===undefined||v==='')return'—';const g=kind.startsWith('group_')&&/^(auto )?([ABC])$/.exec(v);if(g)return (g[1]?'Theo luật: ':'')+careLabels[g[2] as CareType];const dnc=kind.startsWith('dnc');if(v==='true'||v==='1')return dnc?'Không gọi':'Bật';if(v==='false'||v==='0')return dnc?'Được gọi':'Tắt';const t=plain(v);return t.length>=60&&!/[.!?…)"”]$/.test(t)?t+'…':t;};
