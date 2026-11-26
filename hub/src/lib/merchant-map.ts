import {transactionsFor,type Database} from '../mocks/db';
import type {Merchant,AppEvent} from '../types/domain';
import {now,num,date} from './format';
import {label} from './labels';
import {privateProfile} from './care';
import {appObservations,inMapWindow,transactionObservations} from './merchant-activity';

export interface MapRecord {
 id:string;label:string;detail:string;at?:string;state:'ok'|'error'|'info';source:string;callId?:string;
 branch?:string;relatedIds?:string[];metric?:string;
 amount?:number;transactionCount?:number;recordType?:'TOTAL'|'DAY'|'PERIOD'|'BUCKET'|'PAYMENT'|'REMAINDER'|'SNAPSHOT';
}
export interface MapGroup {id:string;label:string;records:MapRecord[];count:number}
const errorLabels={LOGIN_FAIL:'Lỗi đăng nhập',FACE_FAIL:'Xác thực khuôn mặt',WITHDRAW_FAIL:'Lỗi rút tiền',DEVICE_OFFLINE:'Loa offline',MISSED_SOUND:'GD không báo loa'};
const capturedLabels:Record<string,string>={satisfaction:'Mức hài lòng',deviceStable:'Độ ổn định thiết bị',preferredWindow:'Khung giờ mong muốn',preferredChannel:'Kênh mong muốn',cadenceDays:'Nhịp chăm sóc'};
const ticketLabel=(s:string)=>({NEW:'Mới',IN_PROGRESS:'Đang xử lý',RESOLVED:'Đã giải quyết',REOPENED:'Mở lại'})[s]||s;
function selfHandled(event:AppEvent,calls:{at:string}[]){return event.result==='SUCCESS'&&(['SELF_RESET','MONI','CHANGE_ACCOUNT'].includes(event.kind||'')||event.kind==='FAQ'&&!calls.some(c=>new Date(c.at).getTime()>=new Date(event.at).getTime()&&new Date(c.at).getTime()-new Date(event.at).getTime()<=86400000));}

/** All map observations are read-only projections; scored events and the ledger are never mutated. */
export function merchantGroups(m:Merchant,db:Database,role:string,days:number,at:Date):MapGroup[]{
 const recent=(stamp?:string)=>inMapWindow(stamp,days,at),data=m.careData,profile=privateProfile(m,role),events=(data?.events||[]).filter(e=>recent(e.at)),tickets=(data?.tickets||[]).filter(t=>recent(t.updatedAt)),calls=(data?.supportCalls||[]).filter(c=>recent(c.at));
 const ownDevices=db.devices.filter(d=>d.merchantId===m.id),requests=db.actions.filter(a=>a.merchantId===m.id&&recent(a.createdAt)),incidents=db.incidents.filter(i=>i.affectedMerchantIds.includes(m.id)&&recent(i.startedAt)),ownCalls=db.calls.filter(c=>c.merchantId===m.id&&recent(c.startedAt)),touches=db.touchpoints.filter(t=>t.merchantId===m.id&&recent(t.startedAt));
 const groups:MapGroup[]=[
  {id:'profile',label:'Hồ sơ & cửa hàng',count:0,records:[
   {id:`PROFILE-${m.id}`,label:m.ownerName,detail:`Xưng hô: ${m.salutation} · Năm sinh: ${profile.birthYear} · SĐT: ${profile.phone} · Địa chỉ: ${profile.address} · Ngày mở tài khoản: ${m.accountOpenedAt?.slice(0,10)} · Ngành: ${label(m.industry)} · Sale: ${db.users.find(u=>u.id===m.ownerUserId)?.name||'Chưa gán'}`,state:'info',source:'Hồ sơ',branch:'Chủ cửa hàng',recordType:'SNAPSHOT'},
   {id:`STORE-${m.id}`,label:m.storeName,detail:`${label(m.industry)} · ${m.area}, ${m.province} · Mã merchant ${m.id}. Thông tin cửa hàng hiện tại.`,state:'info',source:'Hồ sơ',branch:'Cửa hàng & khu vực',recordType:'SNAPSHOT'},
   {id:`HEALTH-${m.id}`,label:`Trust ${m.trust.score} · Risk ${m.churnRisk.score}%`,detail:`${label(m.stage)} · ${label(m.segment)}. Hai điểm phản ánh mức khẩn cấp, độc lập với kiểu chăm sóc.`,state:m.churnRisk.score>=75?'error':'info',source:'Hồ sơ',branch:'Sức khỏe merchant',recordType:'SNAPSHOT',metric:`${m.trust.score} / ${m.churnRisk.score}%`},
   {id:`PREFERENCE-${m.id}`,label:m.contactPreference.doNotCall?'Không nhận gọi chủ động':'Sở thích liên hệ',detail:`Kênh: ${label(m.contactPreference.preferredChannel)||'Chưa ghi nhận'} · Khung giờ ${m.contactPreference.preferredWindow?.from||'chưa đặt'}–${m.contactPreference.preferredWindow?.to||'chưa đặt'} · Nhịp ${m.contactPreference.cadenceDays||30} ngày.`,state:'info',source:'Hồ sơ',branch:'Sở thích & phân công',recordType:'SNAPSHOT'},
   ...Object.entries(m.milestones).filter(([,stamp])=>recent(stamp)).map(([key,stamp])=>({id:`MILESTONE-${m.id}-${key}`,label:({orderedAt:'Đặt mua loa',deliveredAt:'Nhận loa',mappedAt:'Hoàn tất map loa',firstTxnAt:'Giao dịch đầu tiên',activeAt:'Bắt đầu hoạt động',churnedAt:'Ghi nhận ngừng sử dụng'} as Record<string,string>)[key]||key,detail:`Mốc vòng đời ghi nhận trong hồ sơ ${m.id}.`,at:stamp,state:'info' as const,source:'Vòng đời',branch:'Mốc vòng đời'}))
  ]},
  {id:'devices',label:'Thiết bị & SIM',count:0,records:ownDevices.flatMap(d=>[
   {id:d.id,label:d.serial,detail:`${d.model} · ${d.connection} · ${d.online?'Online':'Offline'} · Cửa hàng ${d.storeId} · Heartbeat gần nhất ${date(d.lastHeartbeatAt)}.`,state:d.online?'ok' as const:'error' as const,source:'Thiết bị',branch:'Loa & kết nối',recordType:'SNAPSHOT' as const},
   {id:`FIRMWARE-${d.id}`,label:`Firmware ${d.firmware}`,detail:`Phiên bản đang ghi nhận của loa ${d.serial}, model ${d.model}.`,state:'info' as const,source:'Thiết bị',branch:'Firmware & cấu hình',recordType:'SNAPSHOT' as const,relatedIds:[d.id]},
   {id:`WARRANTY-${d.id}`,label:'Thông tin bảo hành',detail:`Kích hoạt ${date(d.warranty.activatedAt)} · Kết thúc ${date(d.warranty.endsAt)} · ${d.warranty.claims} yêu cầu bảo hành.`,state:'info' as const,source:'Thiết bị',branch:'Bảo hành & đơn hàng',recordType:'SNAPSHOT' as const,relatedIds:[d.id]},
   ...(d.sim?[{id:`SIM-${d.id}`,label:`SIM ${d.sim.provider}`,detail:`Gói ${d.sim.plan} · Hết hạn ${date(d.sim.expiresAt)} · Dung lượng ${num(d.sim.dataRemainingMB)} MB.`,state:'info' as const,source:'Thiết bị',branch:'SIM & gói data',recordType:'SNAPSHOT' as const,relatedIds:[d.id]}]:[]),
   ...(recent(d.lastHeartbeatAt)?[{id:`HEARTBEAT-${d.id}`,label:d.online?'Heartbeat thành công':'Heartbeat gần nhất',detail:`${d.serial} · ${d.online?'Đang kết nối':'Hiện thiết bị offline'}. Mốc heartbeat có trong hồ sơ thiết bị.`,at:d.lastHeartbeatAt,state:d.online?'ok' as const:'error' as const,source:'Event thiết bị',branch:'Sự kiện kết nối',relatedIds:[d.id]}]:[]),
   ...(recent(d.order.orderedAt)?[{id:`DEVICE-ORDER-${d.id}`,label:d.order.orderId,detail:`Đơn mua loa qua ${label(d.order.channel)} · ${d.order.paymentMethod} · ${d.order.deliveredAt?'Đã giao':'Chưa giao'}.`,at:d.order.orderedAt,state:'info' as const,source:'Vòng đời',branch:'Bảo hành & đơn hàng',relatedIds:[d.id]}]:[]),
  ])},
  {id:'transactions',label:'Giao dịch',count:0,records:transactionObservations(m,transactionsFor(m),days,at)},
  {id:'app',label:'Hành vi in-app',count:0,records:appObservations(events,days,at)},
  {id:'self',label:'Tự xử lý',count:0,records:events.filter(e=>selfHandled(e,data?.supportCalls||[])).flatMap(e=>[
   {id:`SELF-EVIDENCE-${e.id}`,label:e.action,detail:`${e.screen} · Lần tự xử lý thành công đã được ghi nhận trong sự kiện ${e.id}. Không tính các quan sát chi tiết thành lần thành công mới.`,at:e.at,state:'ok' as const,source:'Tự xử lý',branch:e.kind==='SELF_RESET'?'Tự reset loa':e.kind==='MONI'?'Hướng dẫn qua Moni':e.kind==='CHANGE_ACCOUNT'?'Đổi tài khoản nhận tiền':'Tự tra cứu FAQ',relatedIds:[e.id]},
   ...(e.issueId?[{id:`SELF-ISSUE-${e.id}`,label:`Kết quả ${e.issueId}`,detail:`Vấn đề ${e.issueId} được merchant tự xử lý. Bằng chứng ${e.id}: ${e.action}.`,at:e.at,state:'ok' as const,source:'Kết quả xử lý',branch:'Vấn đề tự giải quyết',relatedIds:[`SELF-EVIDENCE-${e.id}`,e.id]}]:[])
  ])},
  {id:'support',label:'CS & Ticket',count:0,records:[
   ...tickets.map(t=>({id:t.id,label:t.id,detail:`${t.type} · ${ticketLabel(t.status)} · Mở lại ${t.reopenCount} lần · SLA ${t.slaHours}h${t.resolvedAt?` · Xong sau ${Math.round((new Date(t.resolvedAt).getTime()-new Date(t.createdAt).getTime())/3600000)}h`:''}`,at:t.updatedAt,state:t.status==='RESOLVED'?'ok' as const:'error' as const,source:'Ticket',branch:'Ticket hỗ trợ',metric:ticketLabel(t.status),relatedIds:[t.errorId,t.incidentId].filter((v):v is string=>!!v)})),
   ...calls.map(c=>({id:`SUPPORT-${c.id}`,label:c.id,detail:`${c.reason} · ${c.resolved?'Đã giải quyết':'Chưa giải quyết'} · ${c.ticketId||''}`,at:c.at,state:c.resolved?'ok' as const:'error' as const,source:'CS',branch:'Cuộc gọi vào CS',relatedIds:c.ticketId?[c.ticketId]:[]})),
   ...tickets.flatMap(t=>[
    ...(recent(t.createdAt)?[{id:`${t.id}:CREATED`,label:`Tạo ${t.id}`,detail:`Ghi nhận ${t.type}; hạn xử lý ban đầu ${t.slaHours} giờ.`,at:t.createdAt,state:'info' as const,source:'Event hỗ trợ',branch:'Vòng đời ticket',relatedIds:[t.id]}]:[]),
    ...(recent(t.resolvedAt)?[{id:`${t.id}:RESOLVED`,label:`Hoàn tất ${t.id}`,detail:`Ticket được ghi nhận đã giải quyết; đối chiếu được với trạng thái và thời gian xử lý.`,at:t.resolvedAt,state:'ok' as const,source:'Event hỗ trợ',branch:'Vòng đời ticket',relatedIds:[t.id]}]:[]),
    ...(t.reopenCount?[{id:`${t.id}:REOPEN-COUNT`,label:`Mở lại ${t.reopenCount} lần`,detail:`Bộ đếm mở lại của ${t.id} tại lần cập nhật cuối. Không suy diễn thời gian từng lần mở lại khi nguồn chưa có.`,at:t.updatedAt,state:'info' as const,source:'Event hỗ trợ',branch:'Vòng đời ticket',metric:`${t.reopenCount} lần`,relatedIds:[t.id]}]:[]),
   ]),
  ]},
  {id:'errors',label:'Lỗi & Incident',count:0,records:[
   ...(data?.errors||[]).filter(e=>recent(e.at)).map(e=>({id:e.id,label:errorLabels[e.kind],detail:`${e.resolved?'Đã khắc phục':'Chưa khắc phục'} · ${e.ticketId||''} · ${e.incidentId||''}`,at:e.at,state:e.resolved?'ok' as const:'error' as const,source:'Lỗi',branch:errorLabels[e.kind],relatedIds:[e.ticketId,e.incidentId].filter((v):v is string=>!!v)})),
   ...incidents.map(i=>({id:i.id,label:i.id,detail:`${i.title} · ${i.severity} · ${label(i.status)}. Liên kết cùng merchant là bối cảnh, chưa khẳng định quan hệ nhân quả.`,at:i.startedAt,state:['CLOSED','RESOLVED','FOLLOWING_UP'].includes(i.status)?'ok' as const:'error' as const,source:'Incident',branch:'Incident ảnh hưởng',metric:i.severity})),
   ...incidents.flatMap(i=>i.timeline.map((e,index)=>({id:`${i.id}:TIMELINE-${index}`,label:e.label,detail:`Mốc trong lịch sử incident ${i.id}.`,at:e.at,state:'info' as const,source:'Event incident',branch:'Tiến trình incident',relatedIds:[i.id]})).filter(e=>recent(e.at))),
  ]},
  {id:'care',label:'Chăm sóc chủ động & Insight cuộc gọi',count:0,records:[
   ...touches.map(t=>({id:t.id,label:t.callId||label(t.channel),detail:`${t.summary||'Tương tác chăm sóc'} · ${label(t.outcome||'COMPLETED')} · ${t.proactive?'Chủ động':t.type==='INBOUND'?'Merchant liên hệ':'Thông báo hệ thống'}.`,at:t.startedAt,state:['FAILED','ESCALATED'].includes(t.outcome||'')?'error' as const:'info' as const,source:'Chăm sóc',branch:t.incidentId?'Thông báo incident':`Tương tác ${label(t.channel)}`,callId:t.callId,relatedIds:[t.callId,t.incidentId,t.decisionId].filter((v):v is string=>!!v)})),
   ...ownCalls.map(c=>({id:c.id,label:c.id,detail:`${label(c.channel)} · ${label(c.outcome)} · ${c.durationSec}s. ${c.summary}`,at:c.startedAt,state:c.churnSignals.length?'error' as const:'info' as const,source:'Cuộc gọi chăm sóc',branch:'Hội thoại chăm sóc',callId:c.id,relatedIds:[...c.actionRequestIds,...(c.nextDecisionId?[c.nextDecisionId]:[])]})),
   ...ownCalls.flatMap(c=>[
    ...Object.entries(c.captured).map(([key,value])=>({id:`${c.id}:CAPTURE-${key}`,label:capturedLabels[key]||'Thông tin từ cuộc gọi',detail:`${capturedLabels[key]||key}: ${typeof value==='boolean'?value?'Có':'Không':Array.isArray(value)?value.map(label).join(', '):String(value)} · ${c.id}. Dữ liệu trích xuất của cuộc gọi này.`,at:c.startedAt,state:'info' as const,source:'Insight cuộc gọi',branch:'Thông tin đã thu thập',callId:c.id,relatedIds:[c.id]})),
    ...c.transcript.filter(t=>t.tags?.length).slice(0,3).map((t,index)=>({id:`${c.id}:QUOTE-${t.t}-${index}`,label:t.tags?.includes('CHURN_SIGNAL')?'Tín hiệu rời bỏ':t.tags?.includes('CONFIRMATION')?'Merchant xác nhận':'Nhu cầu thực thi',detail:`“${t.text}” · ${t.t}s trong ${c.id}.`,at:c.startedAt,state:t.tags?.includes('CHURN_SIGNAL')?'error' as const:'info' as const,source:'Insight cuộc gọi',branch:'Câu nói & tín hiệu',callId:c.id,relatedIds:[c.id]})),
   ]),
   ...db.tasks.filter(t=>t.merchantId===m.id&&recent(t.createdAt)).map(t=>({id:t.id,label:`${label(t.queue)} · ${t.priority}`,detail:`${t.reasons.join(' · ')} · ${label(t.status)} · SLA ${date(t.slaDueAt)}.`,at:t.createdAt,state:t.status==='DONE'?'ok' as const:'info' as const,source:'Event điều phối',branch:'Bàn giao & công việc',relatedIds:[t.sourceCallId,t.decisionId].filter((v):v is string=>!!v)})),
   ...(data?.history||[]).filter(h=>recent(h.at)).map((h,index)=>({id:`CARE-CHANGE-${m.id}-${h.at}-${h.from}-${h.to}`,label:`${h.from} → ${h.to}`,detail:h.reason,at:h.at,state:'info' as const,source:'Event điều phối',branch:'Chuyển kiểu chăm sóc'})),
   ...(data?.outcomes||[]).filter(o=>recent(o.at)).map(o=>({id:o.id,label:o.resolvedFirst?'Giải quyết tại kênh đầu':'Cần chuyển kênh hỗ trợ',detail:`${o.type} · ${label(o.channel)} · ${o.escalated?'Đã chuyển kênh':'Không chuyển kênh'}${o.selfResolved?' · Merchant tự xử lý qua app':''}. Kết quả đã có trong bộ case.`,at:o.at,state:o.resolvedFirst?'ok' as const:'info' as const,source:'Kết quả xử lý',branch:'Hiệu quả theo lần xử lý'})),
  ]},
 ];
 const deviceGroup=groups.find(g=>g.id==='devices')!;
 for(const a of requests){deviceGroup.records.push({id:a.id,label:label(a.type),detail:`${a.id} · ${label(a.status)} · ${a.risk==='HIGH'?'Rủi ro cao':a.risk==='MEDIUM'?'Rủi ro trung bình':'Rủi ro thấp'}. Chỉ ghi nhận yêu cầu có trong bộ case.`,at:a.createdAt,state:a.status==='FAILED'?'error':a.status==='NOTIFIED'||a.status==='SUCCEEDED'?'ok':'info',source:'Yêu cầu thực thi',branch:'Lệnh & yêu cầu thiết bị',relatedIds:a.callId?[a.callId]:[]});
  a.executionLog.forEach((log,index)=>{if(!recent(log.at))return;deviceGroup.records.push({id:`${a.id}:EXEC-${index}`,label:log.step,detail:`${log.detail||'Bước thực thi được lưu trong yêu cầu'} · ${a.id} · ${log.ok?'Thành công':'Thất bại'}.`,at:log.at,state:log.ok?'ok':'error',source:'Event thực thi',branch:'Nhật ký thực thi',relatedIds:[a.id]});});
 }
 // Join observations by actual shared time/source identities, rather than inventing causal edges.
 const appGroup=groups.find(g=>g.id==='app')!;
 for(const event of events){const record=appGroup.records.find(r=>r.id===event.id);if(!record)continue;
  if(event.result==='FAILED')record.relatedIds!.push(...(data?.errors||[]).filter(e=>e.at===event.at).map(e=>e.id));
  if(event.screen==='Cài đặt loa'&&ownDevices[0])record.relatedIds!.push(ownDevices[0].id);
  if(['Lịch sử GD','Rút tiền'].includes(event.screen))record.relatedIds!.push(`DAY-${m.id}-${event.at.slice(0,10).replaceAll('-','')}`);
 }
 const ids=new Set(groups.flatMap(g=>g.records.map(r=>r.id)));
 for(const group of groups){
  group.records=group.records.filter(r=>r.recordType==='SNAPSHOT'||!r.at||recent(r.at));
  for(const record of group.records){record.relatedIds=(record.relatedIds||[]).filter(id=>id!==record.id&&ids.has(id));if(role!=='ADMIN'){if(m.phoneFull)record.detail=record.detail.replaceAll(m.phoneFull,m.phoneMasked);record.detail=record.detail.replaceAll(m.address,profile.address);}}
  group.count=group.records.length;group.records.sort((a,b)=>(b.at||'').localeCompare(a.at||''));
 }
 return groups;
}
export function merchantTimeline(m:Merchant,db:Database):MapRecord[]{const at=now();return merchantGroups(m,db,'OPS_TEAM',90,at).flatMap(g=>g.records).filter(r=>inMapWindow(r.at,90,at)&&r.recordType!=='SNAPSHOT'&&r.recordType!=='TOTAL'&&r.recordType!=='PERIOD'&&r.recordType!=='DAY'&&r.recordType!=='BUCKET'&&r.recordType!=='REMAINDER').sort((a,b)=>(b.at||'').localeCompare(a.at||''));}
