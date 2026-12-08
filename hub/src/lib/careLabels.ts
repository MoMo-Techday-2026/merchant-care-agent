import type {CareType,Channel} from '../types/domain';
export const careTypes:CareType[]=['A','B','C'];
/** Nhãn khả năng tự xử lý (how to care): the old A/B/C grouping, renamed so it never reads as the urgency group (lib/urgency.ts). Field names stay `group`. */
export const CAPABILITY='Khả năng tự xử lý';
export const careLabels:Record<CareType,string>={A:'Tự làm được',B:'Cần hướng dẫn',C:'Cần làm giúp'};
export const careDefinitions:Record<CareType,string>={A:'Nhận tin trong ứng dụng có nút tự làm.',B:'AI gọi ngắn và hướng dẫn; bí một lần thì làm giúp như Cần làm giúp.',C:'AI gọi, trấn an và làm giúp từ xa; chưa xong thì chuyển CS hoặc Sale/FO. Không yêu cầu merchant tự thao tác.'};
/** Mức khẩn colours: A đỏ · B cam · C xanh biển (.u-red / .u-orange / .u-blue in style.css; urgencyColors for GroupFlow and the daily chart). Names: URGENCY_GROUP (lib/urgency.ts). */
export const urgencyTone:Record<CareType,'red'|'orange'|'blue'>={A:'red',B:'orange',C:'blue'};
export const urgencyColors:Record<CareType,string>={A:'#F04438',B:'#F79009',C:'#2E90FA'};
export const careChannels:Record<CareType,Channel[]>={A:['INAPP'],B:['AI_CALL'],C:['AI_CALL','TELESALE']}; // C: the AI calls first; CS only when that call cannot finish
/** The label in words, never the letter (A/B/C letters name the urgency group only): "Cần hướng dẫn, nghiêng tự làm được". */
export const groupText=(r:{group:CareType;lean?:'A'|'C'|null})=>r.group==='B'&&r.lean?`${careLabels.B}, nghiêng ${careLabels[r.lean].toLowerCase()}`:careLabels[r.group];
export const confidenceTone=(level:string)=>level==='Cao'?'green':level==='Trung bình'?'blue':'orange';
/** "Độ tin cậy Cao 92%" */
export const confidenceText=(c:{level:string;pct:number})=>`Độ tin cậy ${c.level} ${c.pct}%`;
/** Planned touch channel: in-app (A first) or an AI call (B and C). */
export const touchChannel={in_app:['Trong ứng dụng','blue'],ai_call:['AI gọi','purple']} as const;
