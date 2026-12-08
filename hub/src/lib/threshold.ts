// Ngưỡng duyệt khả năng tự xử lý: chữ và số hiển thị, tính từ ThresholdView của data service (không tự tính lại luật).
import type {ThresholdBand,ThresholdProposalView,ThresholdView} from '@mca/shared';
import {date,personName} from './format';

/** Same guards as THRESHOLD_CALIBRATION in shared/src/calibrate.ts (the hub may only import types from @mca/shared; threshold.test.ts checks they match). */
export const RULE={minLabels:30,lowerLowPct:80,raiseTargetPct:90,windowDays:90} as const;
/** Integer percent cut, without float noise (0.7 → 70). */
export const cutOf=(v:number)=>Math.ceil(v*100-1e-9);
/** Stored 0–1, shown in percent like the confidence it is compared with: 0.65 → "65%". */
export const fmtThreshold=(v:number)=>`${cutOf(v)}%`;
const pctOf=(x:number|null)=>`${Math.round((x??0)*100)}%`;
const verb=(p:{direction:'lower'|'raise'})=>p.direction==='lower'?'hạ':'nâng';
const arrow=(p:{from:number;to:number})=>`${fmtThreshold(p.from)} → ${fmtThreshold(p.to)}`;
/** "09/12 14:05" (giờ Việt Nam). */
export const when=(d:string)=>{const [t='',day='']=date(d).split(' ');return `${day.slice(0,5)} ${t}`;};

export const bandLabel=(b:{from:number;to:number})=>b.from===0?`Dưới ${b.to+1}%`:b.to>=100?`Từ ${b.from}%`:`${b.from}–${b.to}%`;
export const countCell=(b:ThresholdBand)=>!b.n?'—':b.seeded?`${b.n} (${b.seeded} minh họa)`:String(b.n);
export const keptCell=(b:ThresholdBand)=>!b.n?'—':`${b.kept} (${pctOf(b.rate)})`;
export const lowCell=(b:ThresholdBand)=>b.low===null?'—':pctOf(b.low);
export const sameBand=(a:{from:number;to:number},b?:{from:number;to:number}|null)=>!!b&&a.from===b.from&&a.to===b.to;

export const proposalTitle=(p:ThresholdProposalView)=>`Hệ thống đề xuất: ${verb(p)} ngưỡng ${arrow(p)}`;
export const impactLine=(i:NonNullable<ThresholdView['impact']>)=>`Hàng chờ duyệt khả năng tự xử lý: ${i.now} → ${i.after} merchant`;
/** What the change costs: merchants that skip (or return to) the review, and for a lowering the expected misses from the deciding band's change rate. */
export function costLine(p:ThresholdProposalView,i:NonNullable<ThresholdView['impact']>):string{
 if(!i.moved)return 'Hàng chờ hiện tại không đổi; ngưỡng mới áp dụng cho merchant đăng ký sau hoặc có độ tin cậy thay đổi.';
 if(p.direction==='raise')return `Quay lại bước duyệt: ${i.moved} merchant.`;
 const head=`Không còn qua bước duyệt: ${i.moved} merchant`;
 if(i.changePct===null)return head+'.';
 const miss=i.moved*i.changePct/100,why=`ở dải ${p.deciding.from}–${p.deciding.to}%, Ops đổi nhãn AI ở ${i.changePct}% số lượt duyệt`;
 return miss<1?`${head}; dự kiến gần như không có merchant nào bị xếp sai nhãn (${why}).`:`${head}; khoảng ${Math.round(miss)} merchant có thể bị xếp sai nhãn (${why}).`;
}
/** No pending proposal: say why, so an empty block never looks broken. */
export function noPendingLine(v:ThresholdView):string{
 const c=v.calibration,last=v.history[0];
 if(c.code==='lower'||c.code==='raise'){
  if(last?.status==='reverted')return 'Vừa hoàn tác; hệ thống chỉ đề xuất lại sau lần Ops chốt nhãn tiếp theo.';
  if(last?.status==='rejected'&&cutOf(last.from)===c.cut&&c.proposed!==null&&cutOf(last.to)===cutOf(c.proposed))return 'Đề xuất gần nhất đã bị từ chối; hệ thống chỉ đề xuất lại khi số lượt duyệt ở dải quyết định thay đổi.';
  return 'Hệ thống sẽ đề xuất sau lần Ops chốt nhãn tiếp theo.';
 }
 return `Chưa có đề xuất mới. ${c.reason}`;
}
/** One line for the review banner while a proposal waits for an Admin. */
export function queueHint(v:ThresholdView):string|null{
 const p=v.pending,i=v.impact;if(!p||!i)return null;
 return p.direction==='lower'?`Hệ thống đề xuất hạ ngưỡng xuống ${fmtThreshold(p.to)}: hàng chờ còn ${i.after} merchant nếu Admin duyệt.`
  :`Hệ thống đề xuất nâng ngưỡng lên ${fmtThreshold(p.to)}: hàng chờ thành ${i.after} merchant nếu Admin duyệt.`;
}
/** What a proposal says (70|65); a newer row with the same values (new deciding numbers) is not news. */
export const proposalKey=(p:{from:number;to:number}|null|undefined)=>p?`${cutOf(p.from)}|${cutOf(p.to)}`:null;
/** Toast when a proposal with new values appears; `prevKey` undefined = first load (never toasts), null = loaded with nothing pending. */
export const newProposalToast=(prevKey:string|null|undefined,v:ThresholdView)=>v.pending&&prevKey!==undefined&&proposalKey(v.pending)!==prevKey?`Hệ thống có đề xuất mới: ${verb(v.pending)} ngưỡng duyệt khả năng tự xử lý ${arrow(v.pending)}`:null;
export const bellLine=(p:ThresholdProposalView)=>`Đề xuất đổi ngưỡng duyệt khả năng tự xử lý ${arrow(p)}`;

export const statusLabel:Record<ThresholdProposalView['status'],string>={pending:'Chờ duyệt',approved:'Đã duyệt',rejected:'Đã từ chối',reverted:'Đã hoàn tác',superseded:'Đã thay thế'};
export const statusTone:Record<ThresholdProposalView['status'],string>={pending:'orange',approved:'green',rejected:'red',reverted:'gray',superseded:'gray'};
/** "70% → 65% · Vũ Thanh Hà · 09/12 14:06" after the status badge; a reverted row says what the undo did and who did it. */
export function historyParts(p:ThresholdProposalView):string{
 const [by,at]=p.status==='reverted'?[p.revertedBy,p.revertedAt]:[p.decidedBy,p.decidedAt];
 return [p.status==='reverted'?`về ${fmtThreshold(p.from)} (đề xuất ${arrow(p)})`:arrow(p),by&&personName(by),at&&when(at)].filter(Boolean).join(' · ');
}
/** Under a reverted row: who approved it before the undo. */
export const approvedLine=(p:ThresholdProposalView)=>p.decidedAt?`Đã duyệt${p.decidedBy?` bởi ${personName(p.decidedBy)}`:''} lúc ${when(p.decidedAt)}`:null;
export const historyLine=(p:ThresholdProposalView)=>`${statusLabel[p.status]} · ${historyParts(p)}`;
/** Footnote under the band table: what is counted and the rule, in plain words. */
export function footnote(v:ThresholdView):string[]{
 const c=v.calibration,lines=[`Chỉ tính lượt Ops tự chọn nhãn trong hàng chờ${c.audit?`, gồm ${c.audit} lượt kiểm ngẫu nhiên`:''}. Hạ ngưỡng khi dải ngay dưới ngưỡng có từ ${RULE.minLabels} lượt và cận dưới 95% từ ${RULE.lowerLowPct}%; nâng khi dải ngay trên ngưỡng có từ ${RULE.minLabels} lượt và Ops giữ nhãn AI dưới ${RULE.raiseTargetPct}%.`];
 if(c.reference)lines.push(`${c.reference} lượt đổi nhãn ngoài hàng chờ chỉ để tham khảo, không tính.`);
 if(c.stale)lines.push(`${c.stale} lượt cũ thuộc mô hình chấm nhãn trước nên không tính.`);
 return lines;
}
export const auditLine=(v:ThresholdView)=>v.audit.ratePct>0
 ?`Mỗi ngày hệ thống chọn ngẫu nhiên ${v.audit.ratePct}% merchant trên ngưỡng (hôm nay ${v.audit.today} merchant) để Ops kiểm, đo độ chính xác của nhãn AI.`
 :'Kiểm ngẫu nhiên đang tắt: hệ thống không chọn thêm merchant trên ngưỡng để Ops kiểm.';
