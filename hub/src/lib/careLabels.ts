import type {CareType,Channel} from '../types/domain';
export const careTypes:CareType[]=['A','B','C'];
export const careLabels:Record<CareType,string>={A:'Tự xử lý được',B:'Tự xử lý được nếu được hỗ trợ',C:'Không tự xử lý được'};
export const careDefinitions:Record<CareType,string>={A:'Nhận tin trong ứng dụng có nút tự làm.',B:'AI gọi ngắn và hướng dẫn; bí một lần thì hỗ trợ như nhóm C.',C:'AI chỉ hỏi và hẹn người; không yêu cầu merchant tự thao tác.'};
export const careColors:Record<CareType,string>={A:'#18734B',B:'#245F9A',C:'#AC411D'};
export const careChannels:Record<CareType,Channel[]>={A:['INAPP'],B:['AI_CALL'],C:['AI_CALL']};
