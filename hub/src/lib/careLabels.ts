import type {CareType,Channel} from '../types/domain';
export const careTypes:CareType[]=['A','B','C'];
export const careLabels:Record<CareType,string>={A:'Tự làm được',B:'Cần hướng dẫn',C:'Cần làm giúp'}; // khớp CARE_LABEL (shared/src/orchestrate.ts)
export const careDefinitions:Record<CareType,string>={A:'Nhận tin trong ứng dụng có nút tự làm.',B:'AI gọi ngắn và hướng dẫn; bí một lần thì hỗ trợ như nhóm C.',C:'AI gọi, trấn an và làm giúp từ xa; chưa xong thì chuyển CS hoặc Sale/FO. Không yêu cầu merchant tự thao tác.'};
/** Tab "Mức độ urgent" (Dữ liệu merchant): cùng dữ liệu nhóm A/B/C, mức urgent cũng gọi là A / B / C: A Khẩn, B Hơi khẩn, C Bình thường. */
export const urgencyLabels:Record<CareType,string>={A:'Khẩn',B:'Hơi khẩn',C:'Bình thường'};
/** Màu mức urgent: A đỏ · B cam · C xanh biển (lớp .u-red / .u-orange / .u-blue trong style.css; urgencyColors cho tia sáng ở GroupFlow và biểu đồ theo ngày). */
export const urgencyTone:Record<CareType,'red'|'orange'|'blue'>={A:'red',B:'orange',C:'blue'};
export const urgencyColors:Record<CareType,string>={A:'#F04438',B:'#F79009',C:'#2E90FA'};
export const careColors:Record<CareType,string>={A:'#1E9E57',B:'#E5A800',C:'#D93A42'}; // A xanh lá · B vàng · C đỏ (khớp .g-A/.g-B/.g-C trong style.css)
export const careChannels:Record<CareType,Channel[]>={A:['INAPP'],B:['AI_CALL'],C:['AI_CALL','TELESALE']}; // C: the AI calls first; CS only when that call cannot finish
/** Model v2: the label in plain words ("B nghiêng A" replaces B+/B−). */
export const groupText=(r:{group:CareType;lean?:'A'|'C'|null})=>r.group==='B'&&r.lean?`B nghiêng ${r.lean}`:r.group;
export const confidenceTone=(level:string)=>level==='Cao'?'green':level==='Trung bình'?'blue':'orange';
/** "Độ tin cậy Cao 92%" */
export const confidenceText=(c:{level:string;pct:number})=>`Độ tin cậy ${c.level} ${c.pct}%`;
/** Planned touch channel: in-app (A first) or an AI call (B and C). */
export const touchChannel={in_app:['Trong ứng dụng','blue'],ai_call:['AI gọi','purple']} as const;
