import { Fragment, useMemo, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { useSearchParams } from 'react-router-dom';
import type { RuleConfig, SettingsView } from '@mca/shared';
import { saveSettings, useActor, useSettings, useUsers } from '../services/api';
import { useRoleStore } from '../stores';
import { can } from '../lib/permissions';
import { roles } from '../lib/labels';
import { date, noShout, personName } from '../lib/format';
import { Badge, Card, DataTable, ErrorState, Field, PageTitle, Skeleton, useAction } from '../components/ui';
import { SettingsTabs } from '../components/SectionTabs';
import NotiSettings from '../components/NotiSettings';
import SaveBar from '../components/SaveBar';
import ThresholdCard from '../components/ThresholdCard';
import Groundtruth from '../components/Groundtruth';

const groups: {title: string; fields: [string,string][]}[] = [
  {title:'Phân nhóm A/B/C (chấm điểm 27 tín hiệu)',fields:[['historyDays','Cửa sổ lịch sử (ngày)'],['lowConfidence','Ngưỡng duyệt nhóm (%)'],['auditRatePct','Tỉ lệ kiểm ngẫu nhiên (%)']]},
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
/** Stored 0–1, edited in percent like the confidence it is compared with (0.65 ↔ 65). */
const PERCENT = new Set(['lowConfidence']);
function ruleValues(rules: RuleConfig): Values {
  return Object.fromEntries(Object.entries(rules).flatMap(([key,value])=>typeof value==='object'
    ? Object.entries(value).map(([field,number])=>[key+'.'+field,String(number)])
    : [[key,typeof value==='boolean'?value:String(PERCENT.has(key)?+(value*100).toFixed(4):value)]]));
}

/** "Cửa sổ lịch sử (ngày)" → nhãn "Cửa sổ lịch sử" + đơn vị "ngày" hiện trong ô nhập. */
const unitOf = (title: string): [string, string] => { const m = title.match(/^(.*?)\s*\(([^)]+)\)$/); return m ? [m[1]!, m[2]!] : [title, '']; };
const UNIT: Record<string, string> = { 'callWindow.startHour': 'giờ', 'callWindow.endHour': 'giờ', 'callWindow.careEndHour': 'giờ', maxProactiveCalls30d: 'cuộc', 'sentiment.latest': 'lượt' };
const HINT: Record<string, string> = {
  maxProactiveCalls30d: 'Tối đa 2 cuộc / 30 ngày',
  inAppFollowupMinutes: 'Sau thông báo hướng dẫn, merchant chưa làm xong thì AI gọi nhắc · mặc định 1440 (24 giờ)',
  lowConfidence: 'Merchant có độ tin cậy dưới mức này cần Ops duyệt nhóm',
  auditRatePct: 'Phần trăm merchant trên ngưỡng được chọn ngẫu nhiên mỗi ngày để Ops kiểm nhóm, từ 0 đến 20 (0 là tắt). Mỗi ngày chọn tối đa 20 merchant.',
};

/** Name the field the server would reject (400 only says "bad request"). */
const fieldTitle = (key: string) => groups.flatMap(g => g.fields).find(f => f[0] === key)?.[1] ?? key;
function invalid(v: Values): string | undefined {
  const n = (k: string) => Number(v[k]);
  if (n('callWindow.startHour') >= n('callWindow.careEndHour')) return `${fieldTitle('callWindow.startHour')} phải nhỏ hơn ${fieldTitle('callWindow.careEndHour').toLowerCase()}.`;
  if (n('callWindow.careEndHour') > n('callWindow.endHour')) return `${fieldTitle('callWindow.careEndHour')} không được muộn hơn ${fieldTitle('callWindow.endHour').toLowerCase()}.`;
  if (n('lowConfidence') < 0 || n('lowConfidence') > 100) return `${unitOf(fieldTitle('lowConfidence'))[0]} phải nằm trong khoảng từ 0% đến 100%.`;
  if (!Number.isInteger(n('auditRatePct')) || n('auditRatePct') < 0 || n('auditRatePct') > 20) return `${unitOf(fieldTitle('auditRatePct'))[0]} phải là số nguyên từ 0 đến 20.`;
  if (n('recoveryWindowHours.min') > n('recoveryWindowHours.max')) return `${fieldTitle('recoveryWindowHours.min')} không được lớn hơn ${fieldTitle('recoveryWindowHours.max').toLowerCase()}.`;
  return undefined;
}

function RulesForm({ settings, edit }: { settings: SettingsView; edit: boolean }) {
  const initial = useMemo(()=>ruleValues(settings.rules),[settings]);
  const [values,setValues] = useState(initial);
  const changed = Object.keys(values).filter(k=>String(values[k])!==String(initial[k]));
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
      else rules[parent] = typeof value==='boolean' ? value : PERCENT.has(parent) ? Number(value)/100 : Number(value);
    }
    void run(()=>saveSettings(rules as unknown as RuleConfig,reason.trim(),by,settings.updatedAt),'Đã lưu cấu hình',()=>setReason(''));
  }
  return <form className="section-gap stack" onSubmit={submit}>
    {settings.updatedAt && <p className="muted">Cập nhật {date(settings.updatedAt)}{settings.updatedBy && settings.updatedBy !== 'seed' ? ' · ' + personName(settings.updatedBy) : ''}</p>}
    {groups.map(g=><Fragment key={g.title}><Card title={g.title}><div className="card-body rule-grid">
      {g.fields.map(([key,title])=>{const [name,u]=unitOf(title),unit=u||UNIT[key];return <Field key={key} label={name} hint={HINT[key]}>
        {typeof values[key]==='boolean' ? <input type="checkbox" disabled={!edit || pending} checked={values[key] as boolean} onChange={e=>setValues({...values,[key]:e.target.checked})}/> :
          <div className={`unit-input ${changed.includes(key)?'changed':''}`}><input type="number" required min="0" max={key==='maxProactiveCalls30d'?2:key==='auditRatePct'?20:PERCENT.has(key)?100:undefined} step={key==='auditRatePct'?1:'any'} disabled={!edit || pending} value={values[key] as string} onChange={e=>setValues({...values,[key]:e.target.value})}/>{unit&&<span>{unit}</span>}</div>}
      </Field>;})}
    </div></Card>{g===groups[0] && <ThresholdCard dirty={changed.length>0}/>}</Fragment>)}
    {edit && <SaveBar count={changed.length} reason={reason} onReason={setReason} onReset={()=>{setValues(initial);setReason('');}} pending={pending} disabled={!!invalid(values)} error={invalid(values)}/>}
  </form>;
}

export default function SettingsPage() {
  const { data, isPending, refetch } = useSettings();
  const { data: users } = useUsers();
  const [params] = useSearchParams();
  const role = useRoleStore(s=>s.role);
  const tab = params.get('tab')==='users'?'users':params.get('tab')==='noti'?'noti':params.get('tab')==='groundtruth'?'groundtruth':'rules';
  return <>
    <PageTitle title="Cấu hình chung"/>
    <SettingsTabs value={tab}/>
    {tab==='noti' ? <NotiSettings/> : tab==='groundtruth' ? <Groundtruth/> : tab==='rules' ? (isPending ? <Skeleton/> : !data ? <ErrorState onRetry={()=>void refetch()}/> :
      <RulesForm key={JSON.stringify(data)} settings={data} edit={can(role,'settings','edit')}/>) :
      <div className="section-gap"><DataTable data={users?.items??[]} columns={[
        {accessorKey:'name',header:'Tên',cell:({row})=>noShout(row.original.name)},{accessorKey:'email',header:'Email'},{accessorKey:'role',header:'Vai trò',cell:({row})=>roles[row.original.role]},
        {accessorKey:'team',header:'Nhóm'},{accessorKey:'region',header:'Khu vực'},
        {accessorKey:'active',header:'Trạng thái',cell:({row})=><Badge tone={row.original.active?'green':'gray'}>{row.original.active?'Hoạt động':'Tạm ngưng'}</Badge>},
      ]}/></div>}
  </>;
}
