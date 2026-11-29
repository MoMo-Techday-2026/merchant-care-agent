import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { useSearchParams } from 'react-router-dom';
import type { RuleConfig, SettingsView } from '@mca/shared';
import { saveSettings, useActor, useSettings, useUsers } from '../services/api';
import { useRoleStore } from '../stores';
import { can } from '../lib/permissions';
import { roles } from '../lib/labels';
import { date, plain } from '../lib/format';
import { Badge, Button, Card, DataTable, ErrorState, Field, PageTitle, Skeleton, Tabs, useAction } from '../components/ui';
import NotiSettings from '../components/NotiSettings';

const groups: {title: string; fields: [string,string][]}[] = [
  {title:'Phân nhóm A/B/C (chấm điểm 27 tín hiệu)',fields:[['historyDays','Cửa sổ lịch sử (ngày)'],['lowConfidence','Ngưỡng cần duyệt (0–1)']]},
  {title:'Nhịp chăm sóc & giới hạn gọi',fields:[
    ['callWindow.startHour','Giờ bắt đầu'],['callWindow.endHour','Giờ kết thúc gọi sự cố, thiết bị'],['callWindow.careEndHour','Giờ kết thúc gọi hỏi thăm, gợi ý tính năng'],
    ['maxProactiveCalls30d','Số cuộc chủ động / 30 ngày'],['maxCallMinutes','Thời lượng tối đa (phút)'],
    ['cadenceDays.positive','Nhịp tích cực (ngày)'],['cadenceDays.neutral','Nhịp trung tính (ngày)'],['cadenceDays.negative','Nhịp tiêu cực (ngày)'],
    ['inAppFollowupMinutes','Thời gian chờ trước khi gọi nhắc nhóm A (phút)'],['negativeRetryDays','Chờ sau phản hồi tiêu cực (ngày)'],['recoveryPauseDays','Tạm dừng hỏi thăm sau sự cố (ngày)'],['sentiment.windowDays','Cửa sổ cảm xúc (ngày)'],['sentiment.latest','Số lượt cảm xúc gần nhất'],
  ]},
  {title:'Kích hoạt, sự cố & bất thường',fields:[
    ['lifecycle.mapReminderDays','Nhắc kết nối loa sau (ngày)'],['lifecycle.firstTxnCheckDays','Kiểm tra GD đầu sau (ngày)'],['lifecycle.firstTxnFollowupDays','Hỏi thăm sau GD đầu (ngày)'],
    ['recoveryWindowHours.min','Chăm sóc sau sự cố từ (giờ)'],['recoveryWindowHours.max','Chăm sóc sau sự cố đến (giờ)'],
    ['anomaly.simExpiringDays','SIM sắp hết hạn (ngày)'],['anomaly.txnDropPct','Ngưỡng tụt giao dịch (%)'],['anomaly.batteryLowPct','Ngưỡng pin yếu (%)'],
  ]},
  {title:'Chuyển người & SLA',fields:[
    ['amountHandoffThreshold','Ngưỡng chuyển CS thanh toán (đ)'],['slaMinutes.CS_PAYMENT','CS thanh toán (phút)'],['slaMinutes.RISK','Rủi ro (phút)'],
    ['slaMinutes.CS','CS chung (phút)'],['slaMinutes.RETENTION','Giữ chân (phút)'],['slaMinutes.FO','Sale / FO (phút)'],
    ['slaMinutes.TELESALE','CS (phút)'],['slaMinutes.INCIDENT_P1','Sự cố P1 (phút)'],['urgentSlaMinutes','Ca khẩn: mất tiền / gian lận (phút)'],
  ]},
];

type Values = Record<string, string | boolean>;
function ruleValues(rules: RuleConfig): Values {
  return Object.fromEntries(Object.entries(rules).flatMap(([key,value])=>typeof value==='object'
    ? Object.entries(value).map(([field,number])=>[key+'.'+field,String(number)])
    : [[key,typeof value==='boolean'?value:String(value)]]));
}

/** Name the field the server would reject (400 only says "bad request"). */
const fieldTitle = (key: string) => groups.flatMap(g => g.fields).find(f => f[0] === key)?.[1] ?? key;
function invalid(v: Values): string | undefined {
  const n = (k: string) => Number(v[k]);
  if (n('callWindow.startHour') >= n('callWindow.careEndHour')) return `${fieldTitle('callWindow.startHour')} phải nhỏ hơn ${fieldTitle('callWindow.careEndHour').toLowerCase()}.`;
  if (n('callWindow.careEndHour') > n('callWindow.endHour')) return `${fieldTitle('callWindow.careEndHour')} không được muộn hơn ${fieldTitle('callWindow.endHour').toLowerCase()}.`;
  if (n('lowConfidence') < 0 || n('lowConfidence') > 1) return `${fieldTitle('lowConfidence')} phải nằm trong khoảng từ 0 đến 1.`;
  if (n('recoveryWindowHours.min') > n('recoveryWindowHours.max')) return `${fieldTitle('recoveryWindowHours.min')} không được lớn hơn ${fieldTitle('recoveryWindowHours.max').toLowerCase()}.`;
  return undefined;
}

function RulesForm({ settings, edit }: { settings: SettingsView; edit: boolean }) {
  const [values,setValues] = useState(()=>ruleValues(settings.rules));
  const [reason,setReason] = useState('');
  const by = useActor();
  const { run, pending } = useAction();
  function submit(e: FormEvent) {
    e.preventDefault();
    const bad = invalid(values);
    if (bad) { toast.error(bad); return; }
    const rules = structuredClone(settings.rules) as unknown as Record<string, unknown>;
    for (const [path,value] of Object.entries(values)) {
      const [parent,field] = path.split('.');
      if (field) (rules[parent] as Record<string,number>)[field] = Number(value);
      else rules[parent] = typeof value==='boolean' ? value : Number(value);
    }
    void run(()=>saveSettings(rules as unknown as RuleConfig,reason.trim(),by),'Đã lưu cấu hình',()=>setReason(''));
  }
  return <form className="section-gap stack" onSubmit={submit}>
    {settings.updatedAt && <p className="muted">Cập nhật {date(settings.updatedAt)}{settings.updatedBy && settings.updatedBy !== 'seed' ? ' · ' + plain(settings.updatedBy) : ''}</p>}
    {groups.map(g=><Card key={g.title} title={g.title}><div className="card-body grid2">
      {g.fields.map(([key,title])=><Field key={key} label={title} hint={key==='maxProactiveCalls30d'?'Tối đa 2 cuộc / 30 ngày':key==='inAppFollowupMinutes'?'Sau thông báo hướng dẫn, merchant chưa làm xong thì AI gọi nhắc · mặc định 1440 (24 giờ)':undefined}>
        {typeof values[key]==='boolean' ? <input type="checkbox" disabled={!edit || pending} checked={values[key] as boolean} onChange={e=>setValues({...values,[key]:e.target.checked})}/> :
          <input type="number" required min="0" max={key==='maxProactiveCalls30d'?2:undefined} step="any" disabled={!edit || pending} value={values[key] as string} onChange={e=>setValues({...values,[key]:e.target.value})}/>}
      </Field>)}
    </div></Card>)}
    {edit && <Card><div className="card-body stack">
      <Field label="Lý do thay đổi"><textarea required minLength={3} maxLength={300} value={reason} onChange={e=>setReason(e.target.value)}/></Field>
      <Button type="submit" variant="primary" disabled={pending || reason.trim().length<3}>Lưu cấu hình</Button>
    </div></Card>}
  </form>;
}

export default function SettingsPage() {
  const { data, isPending, refetch } = useSettings();
  const { data: users } = useUsers();
  const [params] = useSearchParams();
  const role = useRoleStore(s=>s.role);
  const tab = params.get('tab')==='users'?'users':params.get('tab')==='noti'?'noti':'rules';
  return <>
    <PageTitle title="Cấu hình chung"/>
    <Tabs items={[[ 'rules','Luật chăm sóc'],['noti','Tin nhắn chăm sóc'],['users','Người dùng']]} value={tab}/>
    {tab==='noti' ? <NotiSettings/> : tab==='rules' ? (isPending ? <Skeleton/> : !data ? <ErrorState onRetry={()=>void refetch()}/> :
      <RulesForm key={JSON.stringify(data)} settings={data} edit={can(role,'settings','edit')}/>) :
      <div className="section-gap"><DataTable data={users?.items??[]} columns={[
        {accessorKey:'name',header:'Tên'},{accessorKey:'email',header:'Email'},{accessorKey:'role',header:'Vai trò',cell:({row})=>roles[row.original.role]},
        {accessorKey:'team',header:'Nhóm'},{accessorKey:'region',header:'Khu vực'},
        {accessorKey:'active',header:'Trạng thái',cell:({row})=><Badge tone={row.original.active?'green':'gray'}>{row.original.active?'Hoạt động':'Tạm ngưng'}</Badge>},
      ]}/></div>}
  </>;
}
