import type { IncidentMessage } from '@mca/shared';
import { Bell, Volume2 } from 'lucide-react';
import { num } from '../lib/format';
import { CharField, ArgusIcon } from './ui';

export const emptyMessage: IncidentMessage = {approvedMessage:'',soundboxText:'',inapp:{title:'',body:''}};
/** Giới hạn ký tự từng kênh: bằng INCIDENT_TEXT_LIMIT của máy chủ (Hub chỉ import kiểu từ @mca/shared; noti.test.ts kiểm hai bên khớp). Loa đọc một câu ngắn. */
export const MESSAGE_LIMIT = { title: 30, body: 300, speaker: 120, call: 800 };
export const messageTooLong = (m: IncidentMessage) => m.inapp.title.length > MESSAGE_LIMIT.title || m.inapp.body.length > MESSAGE_LIMIT.body
  || m.soundboxText.length > MESSAGE_LIMIT.speaker || m.approvedMessage.length > MESSAGE_LIMIT.call;

/** Thứ tự theo bậc chăm sóc: Thông báo (trong ứng dụng, loa đọc) rồi mới đến AI gọi.
 * counts: số merchant nhận từng kênh theo kế hoạch do luật tính ở máy chủ; aiCall = số merchant luật đề xuất cho AI gọi. */
export default function IncidentMessageFields({ value, onChange, counts }: { value: IncidentMessage; onChange: (value: IncidentMessage)=>void; counts?: { aiCall: number; inApp: number; speaker: number } }) {
  const body = value.inapp.body.trim(), same = !!body && value.soundboxText.trim() === body;
  return <div className="msg-fields">
    <section className="msg-block">
      <header><Bell size={16}/><strong>Thông báo trong ứng dụng</strong>{counts && <small>{num(counts.inApp)} merchant</small>}</header>
      <CharField label="Tiêu đề" max={MESSAGE_LIMIT.title} placeholder="Ví dụ: MoMo đang hỗ trợ bạn" value={value.inapp.title} onChange={title=>onChange({...value,inapp:{...value.inapp,title}})}/>
      <CharField label="Nội dung" max={MESSAGE_LIMIT.body} area rows={2} value={value.inapp.body} onChange={b=>onChange({...value,inapp:{...value.inapp,body:b}})}/>
    </section>
    <section className="msg-block">
      <header><Volume2 size={16}/><strong>Loa đọc</strong>{counts && <small>{num(counts.speaker)} loa</small>}
        <button type="button" className="link tiny" disabled={!body || same} onClick={()=>onChange({...value,soundboxText:body})}>{same ? 'Đang dùng nội dung thông báo' : 'Dùng nội dung thông báo'}</button></header>
      <CharField label="Nội dung" max={MESSAGE_LIMIT.speaker} area rows={2} hint="Một câu ngắn như thông báo trong ứng dụng, loa đọc một lần." value={value.soundboxText} onChange={soundboxText=>onChange({...value,soundboxText})}/>
    </section>
    <section className="msg-block">
      <header><ArgusIcon size={16}/><strong>AI gọi báo</strong>{counts && <small>đề xuất gọi {num(counts.aiCall)} merchant</small>}</header>
      <CharField label="Kịch bản" max={MESSAGE_LIMIT.call} area rows={3} value={value.approvedMessage} onChange={approvedMessage=>onChange({...value,approvedMessage})}/>
    </section>
  </div>;
}
