import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { RuleConfig, SettingsView } from '@mca/shared';
import { saveSettings, useActor, useSettings, useUsers } from '../services/api';
import { useRoleStore } from '../stores';
import { can } from '../lib/permissions';
import { roles } from '../lib/labels';
import { date } from '../lib/format';
import { Badge, Button, Card, DataTable, ErrorState, Field, PageTitle, Skeleton, Tabs, useAction } from '../components/ui';

const groups: {title: string; fields: [string,string][]}[] = [
  {title:'Phân nhóm A/B/C (chấm điểm 29 tín hiệu)',fields:[['historyDays','Cửa sổ lịch sử (ngày)'],['lowConfidence','Ngưỡng cần duyệt (0–1)']]},
  {title:'Nhịp chăm sóc & giới hạn gọi',fields:[
    ['callWindow.startHour','Giờ bắt đầu'],['callWindow.endHour','Giờ kết thúc'],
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
    ['slaMinutes.CS','Chăm sóc khách hàng (phút)'],['slaMinutes.RETENTION','Giữ chân (phút)'],['slaMinutes.FO','Sale / FO (phút)'],
    ['slaMinutes.TELESALE','Telesale (phút)'],['slaMinutes.INCIDENT_P1','Incident P1 (phút)'],['urgentSlaMinutes','Ca khẩn: mất tiền / gian lận (phút)'],
  ]},
];

type Values = Record<string, string | boolean>;
function ruleValues(rules: RuleConfig): Values {
  return Object.fromEntries(Object.entries(rules).flatMap(([key,value])=>typeof value==='object'
    ? Object.entries(value).map(([field,number])=>[key+'.'+field,String(number)])
    : [[key,typeof value==='boolean'?value:String(value)]]));
}

function RulesForm({ settings, edit }: { settings: SettingsView; edit: boolean }) {
  const [values,setValues] = useState(()=>ruleValues(settings.rules));
  const [reason,setReason] = useState('');
  const by = useActor();
  const { run, pending } = useAction();
  function submit(e: FormEvent) {
    e.preventDefault();
    const rules = structuredClone(settings.rules) as unknown as Record<string, unknown>;
    for (const [path,value] of Object.entries(values)) {
      const [parent,field] = path.split('.');
      if (field) (rules[parent] as Record<string,number>)[field] = Number(value);
      else rules[parent] = typeof value==='boolean' ? value : Number(value);
    }
    void run(()=>saveSettings(rules as unknown as RuleConfig,reason.trim(),by),'Đã lưu cấu hình',()=>setReason(''));
  }
  return <form className="section-gap stack" onSubmit={submit}>
    {settings.updatedAt && <p className="muted">Cập nhật {date(settings.updatedAt)} · {settings.updatedBy}</p>}
    {groups.map(g=><Card key={g.title} title={g.title}><div className="card-body grid2">
      {g.fields.map(([key,title])=><Field key={key} label={title} hint={key==='maxProactiveCalls30d'?'PRD FR-14 · 2 cuộc / 30 ngày':key==='inAppFollowupMinutes'?'Sau thông báo hướng dẫn, merchant chưa làm xong thì AI gọi nhắc · mặc định 1440 (24 giờ)':undefined}>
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
  const tab = params.get('tab')==='users'?'users':'rules';
  return <>
    <PageTitle title="Cấu hình chung"/>
    <Tabs items={[[ 'rules','Luật chăm sóc'],['users','Người dùng']]} value={tab}/>
    {tab==='rules' ? (isPending ? <Skeleton/> : !data ? <ErrorState onRetry={()=>void refetch()}/> :
      <RulesForm key={JSON.stringify(data)} settings={data} edit={can(role,'settings','edit')}/>) :
      <div className="section-gap"><DataTable data={users?.items??[]} columns={[
        {accessorKey:'name',header:'Tên'},{accessorKey:'email',header:'Email'},{accessorKey:'role',header:'Vai trò',cell:({row})=>roles[row.original.role]},
        {accessorKey:'team',header:'Team'},{accessorKey:'region',header:'Khu vực'},
        {accessorKey:'active',header:'Trạng thái',cell:({row})=><Badge tone={row.original.active?'green':'gray'}>{row.original.active?'Hoạt động':'Tạm ngưng'}</Badge>},
      ]}/></div>}
  </>;
}
