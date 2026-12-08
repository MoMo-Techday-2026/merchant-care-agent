// Duyệt nhóm: nothing is preselected, so every decision is the person's own pick (only those picks calibrate the review threshold).
import type {Group} from '@mca/shared';
import {careLabels} from './careLabels';

export interface ReviewChoice{ready:boolean;button:string;noteLabel:string;placeholder:string;fallbackReason?:string}
export function reviewChoice(pick:Group|null,ai:Group|undefined):ReviewChoice{
 if(!pick)return {ready:false,button:'Chọn một mục để chốt',noteLabel:'Ghi chú',placeholder:'Chọn khả năng tự xử lý ở trên trước'};
 if(pick===ai)return {ready:true,button:`Đồng ý: ${careLabels[pick]}`,noteLabel:'Ghi chú (không bắt buộc)',placeholder:'Đồng ý với AI',fallbackReason:'Đồng ý với AI'};
 return {ready:true,button:`Chốt: ${careLabels[pick]}`,noteLabel:'Lý do chọn khác AI (bắt buộc)',placeholder:'Ví dụ: chủ quán đã quen dùng app, tự gắn loa được'};
}
export const AUDIT_TIP='Hồ sơ trên ngưỡng được chọn ngẫu nhiên để đo độ chính xác của nhãn AI.';
export const KEEP_NOTE='Đồng ý với AI: merchant rời hàng chờ, khả năng tự xử lý vẫn tự cập nhật khi dữ liệu đổi. Chọn khác AI: giữ cố định đến khi "Đổi khả năng tự xử lý" → "Theo luật tự động".';
