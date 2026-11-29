import type { IncidentMessage } from '@mca/shared';
import { CharField } from './ui';

export const emptyMessage: IncidentMessage = {approvedMessage:'',soundboxText:'',inapp:{title:'',body:''}};

/** counts: số merchant nhận từng kênh (màn duyệt), hiện ngay trên nhãn để người duyệt biết nội dung nào gửi cho bao nhiêu người. */
export default function IncidentMessageFields({ value, onChange, counts }: { value: IncidentMessage; onChange: (value: IncidentMessage)=>void; counts?: { aiCall: number; inApp: number; speaker: number } }) {
  const n = (k: keyof NonNullable<typeof counts>) => counts ? ` · ${counts[k]} merchant` : '';
  return <div className="stack">
    <CharField label={'Kịch bản AI gọi' + n('aiCall')} max={800} area value={value.approvedMessage} onChange={approvedMessage=>onChange({...value,approvedMessage})}/>
    <CharField label={'Nội dung phát qua loa' + n('speaker')} max={220} area value={value.soundboxText} onChange={soundboxText=>onChange({...value,soundboxText})}/>
    <CharField label={'Tiêu đề trong ứng dụng' + n('inApp')} max={30} value={value.inapp.title} onChange={title=>onChange({...value,inapp:{...value.inapp,title}})}/>
    <CharField label="Nội dung trong ứng dụng" max={120} area value={value.inapp.body} onChange={body=>onChange({...value,inapp:{...value.inapp,body}})}/>
  </div>;
}
