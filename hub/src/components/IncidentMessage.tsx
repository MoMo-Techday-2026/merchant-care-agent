import type { IncidentMessage } from '@mca/shared';
import { CharField } from './ui';

export const emptyMessage: IncidentMessage = {approvedMessage:'',soundboxText:'',inapp:{title:'',body:''}};

export default function IncidentMessageFields({ value, onChange }: { value: IncidentMessage; onChange: (value: IncidentMessage)=>void }) {
  return <div className="stack">
    <CharField label="Kịch bản AI gọi" max={800} area value={value.approvedMessage} onChange={approvedMessage=>onChange({...value,approvedMessage})}/>
    <CharField label="Nội dung phát qua loa" max={220} area value={value.soundboxText} onChange={soundboxText=>onChange({...value,soundboxText})}/>
    <CharField label="Tiêu đề trong ứng dụng" max={30} value={value.inapp.title} onChange={title=>onChange({...value,inapp:{...value.inapp,title}})}/>
    <CharField label="Nội dung trong ứng dụng" max={120} area value={value.inapp.body} onChange={body=>onChange({...value,inapp:{...value.inapp,body}})}/>
  </div>;
}
