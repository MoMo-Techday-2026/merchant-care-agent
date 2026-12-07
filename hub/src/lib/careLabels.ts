import type {CareType,Channel} from '../types/domain';
export const careTypes:CareType[]=['A','B','C'];
export const careLabels:Record<CareType,string>={A:'Tự xử lý được',B:'Tự xử lý được nếu được hỗ trợ',C:'Không tự xử lý được'};
export const careDefinitions:Record<CareType,string>={A:'Nhận tin trong ứng dụng có nút tự làm.',B:'AI gọi ngắn và hướng dẫn; bí một lần thì hỗ trợ như nhóm C.',C:'AI gọi, trấn an và làm giúp từ xa; chưa xong thì chuyển CS hoặc Sale/FO. Không yêu cầu merchant tự thao tác.'};
export const careColors:Record<CareType,string>={A:'#1E9E57',B:'#E5A800',C:'#D93A42'}; // A xanh lá · B vàng · C đỏ (khớp .g-A/.g-B/.g-C trong style.css)
export const careChannels:Record<CareType,Channel[]>={A:['INAPP'],B:['AI_CALL'],C:['AI_CALL','TELESALE']}; // C: the AI calls first; CS only when that call cannot finish
/** Model v2: the label in plain words ("B nghiêng A" replaces B+/B−). */
export const groupText=(r:{group:CareType;lean?:'A'|'C'|null})=>r.group==='B'&&r.lean?`B nghiêng ${r.lean}`:r.group;
export const confidenceTone=(level:string)=>level==='Cao'?'green':level==='Trung bình'?'blue':'orange';
/** "Độ tin cậy Cao 92%" */
export const confidenceText=(c:{level:string;pct:number})=>`Độ tin cậy ${c.level} ${c.pct}%`;
/** Planned touch channel: in-app (A first) or an AI call (B and C). */
export const touchChannel={in_app:['Trong ứng dụng','blue'],ai_call:['AI gọi','purple']} as const;
