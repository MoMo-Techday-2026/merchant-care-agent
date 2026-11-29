import type {CareType,Channel} from '../types/domain';
export const careTypes:CareType[]=['A','B','C'];
export const careLabels:Record<CareType,string>={A:'Tự xử lý được',B:'Tự xử lý được nếu được hỗ trợ',C:'Không tự xử lý được'};
export const careDefinitions:Record<CareType,string>={A:'Nhận tin trong ứng dụng có nút tự làm.',B:'AI gọi ngắn và hướng dẫn; bí một lần thì hỗ trợ như nhóm C.',C:'CS gọi hỗ trợ trực tiếp, không yêu cầu merchant tự thao tác; AI không gọi chủ động.'};
export const careColors:Record<CareType,string>={A:'#18734B',B:'#245F9A',C:'#AC411D'};
export const careChannels:Record<CareType,Channel[]>={A:['INAPP'],B:['AI_CALL'],C:['TELESALE']};
/** Model v2: the label in plain words ("B nghiêng A" replaces B+/B−). */
export const groupText=(r:{group:CareType;lean?:'A'|'C'|null})=>r.group==='B'&&r.lean?`B nghiêng ${r.lean}`:r.group;
export const confidenceTone=(level:string)=>level==='Cao'?'green':level==='Trung bình'?'blue':'orange';
/** "Độ tin cậy Cao 92%" */
export const confidenceText=(c:{level:string;pct:number})=>`Độ tin cậy ${c.level} ${c.pct}%`;
/** Planned touch channel: in-app, AI call, or a CS task (group C is never called proactively by the AI). */
export const touchChannel={in_app:['Trong ứng dụng','blue'],ai_call:['AI gọi','purple'],telesale:['CS gọi','green']} as const;
