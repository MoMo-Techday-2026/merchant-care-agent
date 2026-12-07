// Duyệt nhóm: nothing is preselected, so every decision is the person's own pick (only those picks calibrate the review threshold).
import type {Group} from '@mca/shared';

export interface ReviewChoice{ready:boolean;button:string;noteLabel:string;placeholder:string;fallbackReason?:string}
export function reviewChoice(pick:Group|null,ai:Group|undefined):ReviewChoice{
 if(!pick)return {ready:false,button:'Chọn nhóm để chốt',noteLabel:'Ghi chú',placeholder:'Chọn một nhóm ở trên trước'};
 if(pick===ai)return {ready:true,button:`Đồng ý nhóm ${pick}`,noteLabel:'Ghi chú (không bắt buộc)',placeholder:'Đồng ý nhóm AI đề xuất',fallbackReason:'Đồng ý nhóm AI đề xuất'};
 return {ready:true,button:`Chốt nhóm ${pick}`,noteLabel:'Lý do chọn khác AI (bắt buộc)',placeholder:'Ví dụ: chủ quán đã quen dùng app, tự gắn loa được'};
}
export const AUDIT_TIP='Hồ sơ trên ngưỡng được chọn ngẫu nhiên để đo độ chính xác của nhóm AI.';
export const KEEP_NOTE='Đồng ý với AI: merchant rời hàng chờ, nhóm vẫn tự cập nhật khi dữ liệu đổi. Chọn nhóm khác: nhóm được giữ cố định đến khi "Đổi nhóm" → "Theo luật tự động".';
