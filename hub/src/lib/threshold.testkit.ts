// ThresholdView fixtures for hub tests: the numbers of a fresh seeded DB after one Ops label (65–69%: 49/51, cận dưới 87%; hàng chờ 7 → 5).
import type {Calibration,ThresholdBand,ThresholdProposalView,ThresholdView} from '@mca/shared';

const band=(from:number,to:number,n:number,kept:number,low:number|null,seeded:number,audit=0):ThresholdBand=>({from,to,n,kept,rate:n?kept/n:null,low,seeded,audit});
export const BANDS:ThresholdBand[]=[band(0,54,18,12,.437,18),band(55,59,14,10,.454,14),band(60,64,33,28,.691,33),band(65,69,51,49,.868,50),
 band(70,74,31,30,.838,31,31),band(75,79,18,18,.824,18,18),band(80,84,6,6,.61,6,6),band(85,100,4,4,.51,4,4)];
/** Same table with only real Ops labels (nothing illustrative). */
export const OPS_BANDS:ThresholdBand[]=BANDS.map(b=>({...b,seeded:0}));
export const RATIONALE='Trong 90 ngày gần đây, ở độ tin cậy 65–69% Ops giữ nguyên nhãn AI 49/51 lượt duyệt (96%, cận dưới 95% là 87%, từ 80% trở lên). Hạ ngưỡng từ 70% xuống 65% thì merchant có độ tin cậy 65–69% không cần Ops duyệt khả năng tự xử lý nữa; merchant dưới 65% vẫn do Ops duyệt.';
export const calibration=(o:Partial<Calibration>={}):Calibration=>({current:.7,cut:70,proposed:.65,direction:'lower',code:'lower',
 reason:'Ở độ tin cậy 65–69%, Ops giữ nhãn AI 49/51 lượt duyệt; cận dưới 95% là 87%, đạt mức 80% để hạ ngưỡng.',
 bands:BANDS,below:BANDS[3]!,above:BANDS[4]!,deciding:BANDS[3]!,counted:175,audit:59,seeded:174,reference:6,stale:0,sources:['ops','seed'],...o});
export const proposal=(o:Partial<ThresholdProposalView>={}):ThresholdProposalView=>({id:1,status:'pending',from:.7,to:.65,direction:'lower',
 deciding:{from:65,to:69,n:51,kept:49,ratePct:96,lowPct:87},rationale:RATIONALE,rationaleBy:'agent',agentStatus:'done',illustrative:true,
 createdAt:'2026-12-09T07:05:00Z',decidedAt:null,decidedBy:null,note:null,revertedAt:null,revertedBy:null,...o});
export const view=(o:Partial<ThresholdView>={}):ThresholdView=>({current:.7,updatedAt:'2026-12-09T03:00:00Z',calibration:calibration(),illustrative:true,
 pending:proposal(),impact:{now:7,after:5,moved:2,changePct:4},history:[],revertableId:null,audit:{ratePct:5,today:3},...o});
/** After Duyệt: 65% applied, nothing pending, the approval can be undone. */
export const approved=():ThresholdView=>view({current:.65,pending:null,impact:null,revertableId:1,
 calibration:calibration({current:.65,cut:65,proposed:null,direction:null,code:'keep',deciding:null,below:BANDS[2]!,above:BANDS[3]!,
  reason:'Ngưỡng 65% đang phù hợp: ở 60–64% cận dưới 95% là 69%, chưa đạt 80% để hạ; ở 65–69% Ops giữ nhãn AI 96%, không cần nâng.'}),
 history:[proposal({status:'approved',decidedAt:'2026-12-09T07:06:00Z',decidedBy:'VŨ THANH HÀ'})]});
