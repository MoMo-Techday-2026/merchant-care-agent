import type {Database} from './db';
import type * as D from '../types/domain';
import {ANCHOR,daysAgo} from '../lib/format';
import {bandOf,levelOf,segmentOf} from '../lib/scoring';
import {decide} from '../lib/orchestrator';
import {label} from '../lib/labels';

type Case=[name:string,stage:D.LifecycleStage,trust:number,risk:number,industry:D.Industry,province:string,flags:D.MerchantFlag[]];
const cases:Case[]=[
 ['Cơm Tấm Cô Ba','UNMAPPED',48,56,'FNB','TP.HCM',[]],
 ['Tạp Hóa Minh Anh','ACTIVE',82,14,'GROCERY','TP.HCM',[]],
 ['Trà Sữa Mây','AT_RISK',35,81,'FNB','TP.HCM',['CHURN_INTENT','OPEN_COMPLAINT']],
 ['Bún Bò Huế O Hà','ACTIVE',63,32,'FNB','Đà Nẵng',[]],
 ['Tiệm Nail Lily','CHURNED',24,91,'BEAUTY','TP.HCM',['HOLDOUT']],
 ['Siêu Thị Mini Hưng Phát','AT_RISK',84,61,'GROCERY','Hà Nội',['HIGH_VALUE']],
 ['Cà Phê An Nhiên','ORDERED',55,15,'FNB','TP.HCM',[]],
 ['Phở Gia Truyền','UNMAPPED',52,32,'FNB','Hà Nội',[]],
 ['Bánh Mì Thanh Trúc','MAPPED_NO_TXN',58,42,'FNB','TP.HCM',[]],
 ['Cửa Hàng Hải Yến','ACTIVATED',67,22,'RETAIL','Đà Nẵng',[]],
 ['Shop An Phúc','ACTIVE',74,18,'RETAIL','Hà Nội',['HOLDOUT']],
 ['Giặt Ủi Bình An','ACTIVE',68,24,'SERVICE','TP.HCM',['DO_NOT_CALL']],
 ['Tạp Hóa Ngọc Mai','AT_RISK',76,62,'GROCERY','Hà Nội',['HIGH_VALUE']],
 ['Salon Tóc Khánh Linh','ACTIVE',85,16,'BEAUTY','TP.HCM',[]],
 ['Tiệm Sửa Xe Minh Tâm','DORMANT',44,59,'SERVICE','Đà Nẵng',[]],
 ['Cà Phê Mộc','ACTIVE',78,20,'FNB','TP.HCM',[]],
 ['Nhà Hàng Hương Quê','ACTIVE',79,35,'FNB','Hà Nội',['HIGH_VALUE']],
 ['Shop Quần Áo Hương Giang','CHURNED',30,84,'RETAIL','TP.HCM',[]],
 ['Cửa Hàng Bảo Ngọc','ACTIVE',75,18,'GROCERY','TP.HCM',['HOLDOUT']],
 ['Bánh Ngọt Mây Hồng','ACTIVE',72,20,'FNB','Đà Nẵng',['HOLDOUT']],
 ['Điện Thoại Hoàng Gia','ACTIVE',66,28,'RETAIL','Hà Nội',['HOLDOUT']],
 ['Siêu Thị Mini Phương Nam','ACTIVE',77,21,'GROCERY','TP.HCM',['HOLDOUT']],
 ['Tiệm May Thanh Hà','ACTIVE',71,23,'SERVICE','Hà Nội',['HOLDOUT']],
 ['Cà Phê Mây Ngàn','ACTIVE',73,17,'FNB','Đà Nẵng',['HOLDOUT']],
 ['Hoa Tươi An Nhiên','CHURNED',28,88,'RETAIL','TP.HCM',['HOLDOUT']],
 ['Tạp Hóa Hạnh Phúc','ACTIVE',83,19,'GROCERY','Hà Nội',[]],
 ['Siêu Thị Mini Gia Hân','AT_RISK',77,68,'GROCERY','TP.HCM',['HIGH_VALUE']],
 ['Bếp Nhà Thu Hà','ACTIVE',73,31,'FNB','Đà Nẵng',[]],
 ['Tiệm Giặt Xanh','ACTIVE',65,26,'SERVICE','TP.HCM',[]],
];
const mid=(n:number)=>`M-${String(n).padStart(6,'0')}`;
const atHours=(n:number)=>new Date(ANCHOR.getTime()+n*3600000).toISOString();
const connected=(c:D.CallRecord)=>!['NO_ANSWER','BUSY','WRONG_NUMBER'].includes(c.outcome);

// A curated case book, rather than a randomly sampled merchant population.
export function refineSeed(d:Database,transcript:(m:D.Merchant,p:D.PlaybookCode,rich?:boolean)=>D.TranscriptLine[]) {
 d.merchants.forEach((m,i)=>{
  const [name,stage,trust,risk,industry,province,flags]=cases[i];
  m.storeName=name;m.stage=stage;m.industry=industry;m.province=province;m.flags=[...flags];
  if(i>=6){m.area=province==='TP.HCM'?'Bình Thạnh':province==='Hà Nội'?'Cầu Giấy':'Hải Châu';m.address=`${18+i*3} Đường số ${i%9+1}, ${m.area}, ${province}`;m.salutation='anh/chị';}
  m.ownerName=['Nguyễn Thị Ba','Trần Minh Anh','Lê Thị Mây','Phạm Thị Hà','Nguyễn Thị Ly','Trần Quốc Hưng'][i]||`Chủ ${name}`;
  m.ownerUserId='U-14';m.contactPreference.doNotCall=flags.includes('DO_NOT_CALL');m.contactPreference.preferredChannel=flags.includes('DO_NOT_CALL')?'INAPP':'AI_CALL';
  m.trust.score=trust;m.trust.band=bandOf(trust);if(i>=6)m.trust.breakdown={careCoverage:trust,sentiment:trust,incidentExperience:trust,usageHealth:trust};m.trust.history=Array.from({length:7},(_,j)=>({date:daysAgo(30-j*5),score:Math.max(0,Math.min(100,trust-5+j))}));
  m.churnRisk.score=risk;m.churnRisk.level=levelOf(risk);m.segment=segmentOf(trust,risk);
  m.milestones={orderedAt:daysAgo(150),deliveredAt:daysAgo(146),mappedAt:daysAgo(144),firstTxnAt:daysAgo(143),activeAt:daysAgo(129)};
  if(stage==='ORDERED')m.milestones={orderedAt:daysAgo(1)};
  if(stage==='UNMAPPED')m.milestones={orderedAt:daysAgo(i===0?7:5),deliveredAt:daysAgo(i===0?4:2)};
  if(stage==='MAPPED_NO_TXN')m.milestones={orderedAt:daysAgo(14),deliveredAt:daysAgo(12),mappedAt:daysAgo(9)};
  if(stage==='ACTIVATED')m.milestones={orderedAt:daysAgo(6),deliveredAt:daysAgo(4),mappedAt:daysAgo(2),firstTxnAt:daysAgo(1)};
  if(stage==='CHURNED')m.milestones.churnedAt=daysAgo(i===4?8:57);
  m.stats.txn7d=['CHURNED','DORMANT','ORDERED','UNMAPPED','MAPPED_NO_TXN'].includes(stage)?0:20+i*3;m.stats.txnAvg28d=40+i*3;m.stats.lastTxnAt=m.stats.txn7d?daysAgo(1):m.milestones.churnedAt;m.nextBestActionId=undefined;
 });
 d.devices.forEach(v=>{const m=d.merchants.find(m=>m.id===v.merchantId)!;v.order.orderedAt=m.milestones.orderedAt;v.order.deliveredAt=m.milestones.deliveredAt;v.online=!!m.milestones.mappedAt&&!['CHURNED','DORMANT'].includes(m.stage)&&![3,17,27].some(n=>m.id===mid(n));});
 // Keep the six authored personas, plus explicit lifecycle, DNC, rescue and holdout cases.
 const study=d.incidents[4];study.id='INC-2026-0911-01';study.title='Chậm thông báo giao dịch theo khu vực';study.system='SOUNDBOX_NOTIFY';study.status='CLOSED';study.scope={provinces:['TP.HCM','Hà Nội','Đà Nẵng']};study.templateId=d.incidentTemplates.find(t=>t.system==='SOUNDBOX_NOTIFY')?.id;study.startedAt=daysAgo(75);study.resolvedAt=daysAgo(74);study.closedAt=daysAgo(73);
 const zero=[6,12,15,16,17,18,27,28,29],one=[3,4,13],many=[2,14,26],holdout=[5,11,19,20,21,22,23,24,25];
 const historical:D.Touchpoint[]=[];study.merchantOutcomes=[];
 for(const [ids,count] of [[zero,0],[one,1],[many,2],[holdout,0]] as [number[],number][]){ids.forEach((id,i)=>{const m=d.merchants[id-1],care=id===2?3:count,held=m.flags.includes('HOLDOUT'),notified=care>0?true:i%3===0,before=70+i%9,loss=notified?2+i%2:10,after=before-loss;
  study.merchantOutcomes!.push({merchantId:m.id,holdout:held,careCountBefore:care,notifiedBefore:notified,trustBefore:before,trustAfter:after,churnedAt:m.milestones.churnedAt,trustRecovery:[{day:-7,score:before},{day:-1,score:before},{day:0,score:after},{day:3,score:Math.min(before,after+(care?2:1))},{day:7,score:Math.min(before,after+(care?3:2))},{day:14,score:Math.min(before,after+(care?4:3))},{day:30,score:Math.min(before,after+5)}]});
  for(let j=0;j<care;j++)historical.push({id:`TP-HIST-${m.id}-${j}`,merchantId:m.id,channel:'AI_CALL',type:'CHECK_IN',proactive:true,actor:{kind:'AI',name:'MoMo Care AI'},startedAt:daysAgo(82+j*12),outcome:'COMPLETED',satisfaction:4,summary:'Hỏi thăm trải nghiệm trước sự cố'});
 });}
 study.affectedMerchantIds=study.merchantOutcomes.map(o=>o.merchantId);
 const old=d.incidents[3];old.affectedMerchantIds=[mid(2),mid(5)];old.startedAt=daysAgo(28);old.resolvedAt=daysAgo(27);old.closedAt=daysAgo(26);
 d.incidents[0].affectedMerchantIds=d.merchants.filter(m=>m.province==='TP.HCM'&&!['ORDERED','CHURNED'].includes(m.stage)).map(m=>m.id);
 d.incidents[1].affectedMerchantIds=d.merchants.filter(m=>!['ORDERED','CHURNED'].includes(m.stage)&&d.devices.some(v=>v.merchantId===m.id&&v.model==='Y6W')).map(m=>m.id);
 d.incidents[2].affectedMerchantIds=d.merchants.filter(m=>m.province==='Hà Nội'&&!['ORDERED','CHURNED'].includes(m.stage)).map(m=>m.id);
 d.incidents.forEach(inc=>{const n=inc.affectedMerchantIds.length,pending=inc.status==='PENDING_APPROVAL',closed=inc.status==='CLOSED';inc.progress={notify:{called:pending?0:Math.ceil(n*(closed?1:.8)),connected:pending?0:Math.round(n*(closed?.9:.65)),acknowledged:pending?0:Math.round(n*.6),soundboxPlayed:pending?0:n,inappSent:pending?0:n,inappOpened:pending?0:Math.round(n*.65)},followUp:{scheduled:closed?n:0,done:closed?Math.round(n*.9):0,avgSatisfaction:closed?4.2:undefined}};inc.timeline=[{at:inc.startedAt,label:'Monitoring phát hiện sự cố'},{at:closed?inc.resolvedAt!:inc.startedAt,label:pending?'Chờ PIC duyệt nội dung call-out':closed?'Đã khắc phục và hỏi thăm':'Bắt đầu thông báo merchant'}];});
 const telIds=[3,4,6,13,15,16,17,26,27];
 d.calls.forEach((c,i)=>{
  if(i>=78)c.merchantId=mid(telIds[i-78]);
  if(c.merchantId===mid(7))c.merchantId=mid(8);if(c.merchantId===mid(12))c.merchantId=mid(16);
  const m=d.merchants.find(m=>m.id===c.merchantId)!,held=m.flags.includes('HOLDOUT'),ok=i<78?i%8!==0:(i-78)%4!==0,rich=ok&&!held&&(m.id===mid(3)||m.id===mid(13)||m.id===mid(18));
  c.channel=i<78?'AI_CALL':'TELESALE';c.playbook=held?'INCIDENT_NOTICE':m.stage==='UNMAPPED'?'ONB_UNMAPPED':m.stage==='MAPPED_NO_TXN'?'ONB_NO_TXN':m.stage==='ACTIVATED'?'ONB_FIRST_TXN':'CHECKIN';
  c.startedAt=daysAgo(m.stage==='CHURNED'?(m.id===mid(5)?28:65):Math.min(1+i%24,Math.max(.25,(ANCHOR.getTime()-new Date(m.milestones.deliveredAt||m.milestones.orderedAt).getTime())/86400000-.25)));c.outcome=ok?'COMPLETED':i%2?'BUSY':'NO_ANSWER';c.durationSec=ok?190+i%80:0;c.captured=ok?{satisfaction:rich?2:3+i%3,deviceStable:!rich,preferredWindow:'14:00–16:00'}:{};c.churnSignals=rich?['COMPETITOR_MENTION','DEVICE_UNRELIABLE']:[];
  c.transcript=ok?transcript(m,c.playbook,rich):[];c.summary=ok?(rich?'Merchant phản ánh kết nối chưa ổn định và cần nhân viên hỗ trợ.':'Đã ghi nhận trải nghiệm của cửa hàng.'):'Chưa kết nối; chưa ghi nhận đánh giá.';c.riskBefore=rich?38:m.churnRisk.score;c.riskAfter=rich?81:m.churnRisk.score;c.actionRequestIds=[];c.nextDecisionId=undefined;
  c.agentContextSnapshot={merchant:m,devices:d.devices.filter(v=>v.merchantId===m.id),recentIncidents:[],recentTouches:[],openComplaints:rich?['Loa mất kết nối']:[]};
  c.sentimentTimeline=ok?[{t:0,v:.3},{t:112,v:rich?-.8:.6},{t:178,v:rich?.1:.5}]:[];
 });
 const may=d.calls.find(c=>c.id==='CALL-88213')!;may.riskAfter=81;may.summary='Chị Mây phản ánh loa mất kết nối buổi tối và đang dùng thử loa bên khác. Chuyển Telesale ưu tiên P1.';
 const ha=d.calls.find(c=>c.id==='CALL-88214')!;ha.outcome='COMPLETED';ha.captured={satisfaction:4,deviceStable:true};ha.churnSignals=[];ha.transcript=[{t:3,speaker:'AI',text:'Dạ em chào chị Hà, loa bên mình sử dụng ổn không chị?'},{t:29,speaker:'MERCHANT',text:'SIM loa chị còn hạn tới bao giờ em?'},{t:36,speaker:'AI',text:'Dạ SIM mình hết hạn ngày 15/12/2026, gói Data 12 tháng ạ.'},{t:85,speaker:'MERCHANT',text:'Vậy gia hạn cho chị luôn nhé.',tags:['ACTION']},{t:103,speaker:'AI',text:'Dạ em xác nhận gia hạn 12 tháng, phí 120.000 đồng. Chị đồng ý chứ ạ?',tags:['ACTION']},{t:124,speaker:'MERCHANT',text:'Đúng rồi em, chị đồng ý gia hạn 120.000 đồng.',tags:['CONFIRMATION']},{t:145,speaker:'AI',text:'Dạ em đã gia hạn và gửi kết quả trên ứng dụng cho chị.'}];
 d.actions.forEach(a=>{let c=d.calls.find(c=>c.id===a.callId&&c.merchantId===a.merchantId&&connected(c));if(!c)c=d.calls.find(c=>c.merchantId===a.merchantId&&connected(c));a.callId=c?.id;a.source=c?'AI_CALL':'MANUAL';if(c){c.actionRequestIds.push(a.id);if(a.id!=='AR-1031'){const confirmation=c.transcript.find(t=>t.tags?.includes('CONFIRMATION'));a.confirmation=confirmation?{t:confirmation.t,quote:confirmation.text}:undefined;}}else a.confirmation={t:0,quote:'Merchant đã xác nhận yêu cầu hỗ trợ.'};a.params.serial=d.devices.find(v=>v.merchantId===a.merchantId)!.serial;});
 const failed=d.actions.find(a=>a.id==='AR-1108')!;failed.status='FAILED';failed.completedAt=undefined;failed.resultNotice=undefined;failed.executionLog=[{at:daysAgo(0),step:'Xác minh xác nhận merchant',ok:true},{at:daysAgo(0),step:'Dịch vụ thực thi chưa phản hồi',ok:false,detail:'Chờ thử lại hoặc chuyển nhân viên hỗ trợ'}];
 const unconfirmed=d.actions.find(a=>a.id==='AR-1105')!;unconfirmed.status='DETECTED';unconfirmed.confirmation=undefined;unconfirmed.completedAt=undefined;unconfirmed.resultNotice=undefined;unconfirmed.executionLog=[];
 for(const a of d.actions){if(!a.callId||['AR-1023','AR-1031'].includes(a.id))continue;const c=d.calls.find(c=>c.id===a.callId)!;const quote=`Tôi đồng ý ${label(a.type).toLowerCase()} cho loa này.`;c.transcript=[...c.transcript.slice(0,4),{t:125,speaker:'AI',text:`Em xác nhận yêu cầu ${label(a.type).toLowerCase()} cho loa số đuôi ${a.params.serial.slice(-3)}. Anh/chị đồng ý thực hiện chứ ạ?`,tags:['ACTION']},{t:151,speaker:'MERCHANT',text:quote,tags:['CONFIRMATION']},{t:178,speaker:'AI',text:a.status==='FAILED'?'Yêu cầu chưa có kết quả. Em sẽ chuyển nhân viên hỗ trợ kiểm tra ạ.':'Em đã ghi nhận kết quả và gửi thông báo trên ứng dụng ạ.'}];a.confirmation={t:151,quote};c.summary=`Merchant yêu cầu ${label(a.type).toLowerCase()} và đã xác nhận rõ nội dung thực hiện.`;}
 const escalations=[may,...[6,13,15,27,9].map(id=>d.calls.find(c=>c.channel==='AI_CALL'&&c.merchantId===mid(id)&&connected(c))!)];
 const ts:D.HumanTask[]=escalations.map((c,i)=>{c.outcome='ESCALATED';return{id:`TASK-${1000+i}`,merchantId:c.merchantId,queue:'TELESALE',priority:i<3?'P1':'P2',reasonRuleId:'R4',reasons:i===0?['Churn Risk 81%','Nhắc đến đối thủ','Loa mất kết nối buổi tối']:['Merchant cần nhân viên hỗ trợ theo ngữ cảnh'],createdAt:daysAgo(i>=4?2:0),slaDueAt:atHours(1+i*.5),status:i<2?'NEW':i===2?'IN_PROGRESS':i===3?'CALLBACK_SCHEDULED':'DONE',assigneeId:'U-4',sourceCallId:c.id,aiSummary:c.summary,talkingPoints:['Xác nhận vấn đề','Kiểm tra kết nối','Thống nhất bước xử lý tiếp theo'],result:i>=4?{reached:i===4?'NO_ANSWER':'YES',issues:['Kiểm tra loa'],resolved:i===5,satisfaction:i===5?4:undefined,churnSignals:[],nextStep:i===4?'TO_FIELD':'CLOSE'}:undefined};});
 const field:D.HumanTask[]=[27,17,15,16,28].map((id,i)=>({id:`TASK-${1034+i}`,merchantId:mid(id),queue:'FIELD',priority:i===0?'P1':'P2',reasonRuleId:'R6',reasons:['Kiểm tra thiết bị và hỗ trợ tại cửa hàng'],createdAt:daysAgo(i>=2?2:0),slaDueAt:atHours(4+i*2),status:i===0?'NEW':i===1?'IN_PROGRESS':'DONE',assigneeId:'U-14',aiSummary:'Cần hỗ trợ trực tiếp tại điểm bán.',visit:{address:d.merchants[id-1].address,windowFrom:'14:00',windowTo:'16:00',checklist:['Kiểm tra loa','Kiểm tra kết nối','Hướng dẫn sử dụng'].map((label,j)=>({key:`c-${j}`,label,done:i>=2&&i!==3}))},result:i>=2?{reached:i===3?'NO_ANSWER':'YES',issues:['Kiểm tra kết nối'],resolved:i!==3,satisfaction:i===3?undefined:4,churnSignals:[],nextStep:'CLOSE'}:undefined}));
 d.tasks.splice(0,d.tasks.length,...ts,...field);
 d.calls.forEach(c=>{if(c.transcript.length)c.durationSec=Math.max(c.durationSec,...c.transcript.map(t=>t.t+5));});
 const recent:D.Touchpoint[]=d.calls.map(c=>({id:`TP-CALL-${c.id}`,merchantId:c.merchantId,channel:c.channel,type:c.playbook==='INCIDENT_NOTICE'?'INCIDENT_NOTICE':'INBOUND',proactive:false,actor:{kind:c.channel==='AI_CALL'?'AI':'HUMAN',name:c.channel==='AI_CALL'?'MoMo Care AI':'PHẠM MINH TIẾN'},startedAt:c.startedAt,durationSec:c.durationSec,outcome:c.outcome,satisfaction:c.captured.satisfaction as 1|2|3|4|5|undefined,summary:c.summary,callId:c.id}));
 const eligible=d.merchants.filter(m=>!m.flags.includes('HOLDOUT')&&m.stage!=='CHURNED');
 for(const period of [0,1])eligible.filter(m=>!period||new Date(m.milestones.orderedAt).getTime()<ANCHOR.getTime()-60*86400000).slice(0,period?8:11).forEach((m,i)=>{const age=(ANCHOR.getTime()-new Date(m.milestones.orderedAt).getTime())/86400000;recent.push({id:`TP-CARE-${period}-${m.id}`,merchantId:m.id,channel:'INAPP',type:'CHECK_IN',proactive:true,actor:{kind:'SYSTEM',name:'MoMo Care'},startedAt:daysAgo(period?32+i:Math.min(2+i,Math.max(.5,age-.5))),outcome:'OPENED',summary:'Hỏi thăm trải nghiệm theo nhu cầu cửa hàng'});});
 recent.push({id:'TP-persona-1',merchantId:mid(1),channel:'AI_CALL',type:'ONBOARDING',proactive:true,actor:{kind:'AI',name:'MoMo Care AI'},startedAt:daysAgo(2),outcome:'NO_ANSWER',summary:'Onboarding chưa map loa · Không nghe máy'});
 field.filter(t=>t.status==='DONE').forEach((t,i)=>recent.push({id:`TP-VISIT-${t.id}`,merchantId:t.merchantId,channel:'FIELD',type:'VISIT',proactive:true,actor:{kind:'HUMAN',name:'NGUYỄN CHÍ PHONG'},startedAt:daysAgo(2+i),outcome:t.result?.reached==='YES'?'VISITED':'NOT_MET',satisfaction:t.result?.satisfaction,summary:t.result?.reached==='YES'?'Đã kiểm tra loa tại điểm':'Chưa gặp người phụ trách tại điểm'}));
 d.incidents.filter(i=>['AUTO_NOTIFYING','NOTIFYING'].includes(i.status)).forEach(inc=>inc.affectedMerchantIds.forEach((id,i)=>{for(const channel of ['SOUNDBOX','INAPP'] as const)recent.push({id:`TP-NOTICE-${inc.id}-${id}-${channel}`,merchantId:id,incidentId:inc.id,channel,type:'INCIDENT_NOTICE',proactive:false,actor:{kind:'SYSTEM',name:'MoMo Care'},startedAt:inc.startedAt,outcome:channel==='SOUNDBOX'?'PLAYED':i%3?'OPENED':'SENT',summary:'Thông báo và hướng dẫn xử lý incident'});}));
 d.touchpoints.splice(0,d.touchpoints.length,...historical,...recent);
 d.merchants.forEach(m=>{const ts=d.touchpoints.filter(t=>t.merchantId===m.id).sort((a,b)=>b.startedAt.localeCompare(a.startedAt));m.stats.lastTouchAt=ts[0]?.startedAt;m.stats.lastTouchChannel=ts[0]?.channel;m.stats.proactiveTouches90d=ts.filter(t=>t.proactive&&new Date(t.startedAt).getTime()>=ANCHOR.getTime()-90*86400000).length;m.stats.proactiveCallsLast7d=ts.filter(t=>t.proactive&&['AI_CALL','TELESALE'].includes(t.channel)&&new Date(t.startedAt).getTime()>=ANCHOR.getTime()-7*86400000).length;m.stats.incidents30d=d.incidents.filter(i=>i.affectedMerchantIds.includes(m.id)&&new Date(i.startedAt).getTime()>ANCHOR.getTime()-30*86400000).length;});
 d.decisions.splice(0,d.decisions.length,...d.merchants.map((m,i)=>{const trigger:D.TriggerType=m.stage==='UNMAPPED'?'DELIVERED_UNMAPPED':m.stage==='MAPPED_NO_TXN'?'MAPPED_NO_TXN':m.stage==='ACTIVATED'?'FIRST_TXN':'CHECKIN_DUE';const review=[6,13,27].some(id=>m.id===mid(id));const decision=decide(m,trigger,d.rules,d.settings,ANCHOR,{confidence:review?.55:.88,hardwareIssue:m.id===mid(17)});decision.id=`DEC-${String(i+1).padStart(4,'0')}`;decision.createdAt=daysAgo(0);if(['ORDERED','CHURNED'].includes(m.stage)){decision.status='CANCELLED';decision.reasons=[m.stage==='ORDERED'?'Chờ giao loa trước khi chăm sóc':'Merchant đã ngừng sử dụng'];}if(!['CANCELLED','COMPLETED'].includes(decision.status))m.nextBestActionId=decision.id;return decision;}));
 d.playbooks.forEach(pb=>{const calls=d.calls.filter(c=>c.channel==='AI_CALL'&&c.playbook===pb.code),ok=calls.filter(connected),ratings=ok.flatMap(c=>typeof c.captured.satisfaction==='number'?[c.captured.satisfaction]:[]);pb.statsToday={called:calls.length,connected:ok.length,goalMet:calls.filter(c=>c.outcome==='COMPLETED').length,avgDurationSec:ok.length?ok.reduce((s,c)=>s+c.durationSec,0)/ok.length:0,avgSatisfaction:ratings.length?ratings.reduce((a,b)=>a+b,0)/ratings.length:0,escalationRate:calls.length?calls.filter(c=>c.outcome==='ESCALATED').length/calls.length*100:0};});
 const sends=d.incidents.filter(i=>['AUTO_NOTIFYING','NOTIFYING'].includes(i.status)).reduce((n,i)=>n+i.progress.notify.inappSent,0);
 d.sendLogs[0]={id:'LOG-1',at:daysAgo(0),channel:'INAPP',name:'Thông báo sự cố',count:sends,delivered:sends,opened:d.incidents.filter(i=>['AUTO_NOTIFYING','NOTIFYING'].includes(i.status)).reduce((n,i)=>n+i.progress.notify.inappOpened,0)};
}
