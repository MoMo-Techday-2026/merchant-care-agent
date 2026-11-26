import {assessCare} from './care';
import {nextCareAt} from './journey';
import type {Merchant,Decision,RoutingRule,Settings,TriggerType,Channel,PlaybookCode,CareAssessment} from '../types/domain';
export interface Context {channelOverride?:Channel;care?:CareAssessment;careTypeOverride?:'A'|'B'|'C';unresolvedAfterCall?:boolean;failedAttempts?:number;consecutiveGoalFailures?:number;hardwareIssue?:boolean;humanRequested?:boolean;negativeSentiment?:boolean;moneyComplaint?:boolean;calls30d?:number;lastCareAt?:string;lastAttemptAt?:string;confidence?:number;capacity?:Partial<Record<Channel,number>>;incidentSeverity?:string}
const incident=(t:TriggerType)=>['INCIDENT_STARTED','INCIDENT_RESOLVED'].includes(t);
export const defaultRules:RoutingRule[]=[
 {id:'R1',name:'Tôn trọng yêu cầu không gọi',priority:1,enabled:true,conditions:{logic:'AND',items:[{field:'flags',op:'has',value:'DO_NOT_CALL'}]},then:{channels:['INAPP','SOUNDBOX']}},
 {id:'R2',name:'Bảo vệ nhóm đối chứng',priority:2,enabled:true,conditions:{logic:'AND',items:[{field:'flags',op:'has',value:'HOLDOUT'},{field:'isIncident',op:'eq',value:false}]},then:{channels:[],noAction:true}},
 {id:'R3',name:'Thông báo incident đa kênh',priority:3,enabled:true,conditions:{logic:'AND',items:[{field:'trigger',op:'eq',value:'INCIDENT_STARTED'}]},then:{channels:['AI_CALL','SOUNDBOX','INAPP'],playbook:'INCIDENT_NOTICE'}},
 {id:'R4',name:'Chuyển người khi có khiếu nại / ý định rời',priority:4,enabled:true,conditions:{logic:'OR',items:[{field:'flags',op:'has',value:'CHURN_INTENT'},{field:'flags',op:'has',value:'OPEN_COMPLAINT'}]},then:{channels:['TELESALE'],priority:'P1',slaHours:4}},
 {id:'R5',name:'Chuyển người với case nhạy cảm',priority:5,enabled:true,conditions:{logic:'OR',items:[{field:'humanRequested',op:'eq',value:true},{field:'negativeSentiment',op:'eq',value:true},{field:'moneyComplaint',op:'eq',value:true}]},then:{channels:['TELESALE'],priority:'P1',slaHours:4}},
 {id:'R6',name:'Hỗ trợ tại điểm bán',priority:6,enabled:true,conditions:{logic:'OR',items:[{field:'hardwareIssue',op:'eq',value:true},{field:'highValueUnreachable',op:'eq',value:true}]},then:{channels:['FIELD'],priority:'P2',slaHours:24}},
 {id:'R7',name:'Onboarding chưa đạt mục tiêu hai lần',priority:7,enabled:true,conditions:{logic:'AND',items:[{field:'onboardingGoalFailed',op:'eq',value:true}]},then:{channels:['TELESALE'],priority:'P2',slaHours:24}},
 {id:'R8',name:'A · Hướng dẫn tự xử lý',priority:8,enabled:true,conditions:{logic:'AND',items:[{field:'careType',op:'eq',value:'A'}]},then:{channels:['INAPP']}},
 {id:'R9',name:'B · Hỗ trợ nhẹ qua AI',priority:9,enabled:true,conditions:{logic:'AND',items:[{field:'careType',op:'eq',value:'B'}]},then:{channels:['AI_CALL']}},
 {id:'R10',name:'C · AI hỏi ngắn và hẹn người',priority:10,enabled:true,conditions:{logic:'AND',items:[{field:'careType',op:'eq',value:'C'}]},then:{channels:['AI_CALL']}}
];
export function evaluateRule(m:Merchant,t:TriggerType,r:RoutingRule,ctx:Context={}) {const values:Record<string,unknown>={careType:ctx.careTypeOverride||ctx.care?.type||assessCare(m,new Date(),undefined,m.flags.includes('INCIDENT_AFFECTED')).type,stage:m.stage,flags:m.flags,trustScore:m.trust.score,churnRisk:m.churnRisk.score,segment:m.segment,trigger:t,isIncident:incident(t),isHighValue:m.flags.includes('HIGH_VALUE'),industry:m.industry,highValueRescue:m.segment==='RESCUE'&&m.flags.includes('HIGH_VALUE'),highValueUnreachable:(ctx.failedAttempts||0)>=3&&m.flags.includes('HIGH_VALUE'),onboardingGoalFailed:['DELIVERED_UNMAPPED','MAPPED_NO_TXN','FIRST_TXN'].includes(t)&&(ctx.consecutiveGoalFailures||0)>=2,...ctx};const tests=r.conditions.items.map(c=>{const v=values[c.field];switch(c.op){case'eq':return v===c.value;case'neq':return v!==c.value;case'gte':return Number(v)>=Number(c.value);case'lte':return Number(v)<=Number(c.value);case'has':return Array.isArray(v)&&v.includes(c.value);case'in':return Array.isArray(c.value)&&c.value.includes(v);default:return false;}});return r.enabled&&(r.conditions.logic==='AND'?tests.every(Boolean):tests.some(Boolean));}
export function decide(m:Merchant,t:TriggerType,rules:RoutingRule[],settings:Settings,at:Date,ctx:Context={}):Decision {
 const care=ctx.care||assessCare(m,at,settings.careRouting,m.flags.includes('INCIDENT_AFFECTED'));ctx={...ctx,care};
 const rule=[...rules].sort((a,b)=>a.priority-b.priority).find(r=>evaluateRule(m,t,r,ctx));
 const playbook:PlaybookCode=t==='DELIVERED_UNMAPPED'?'ONB_UNMAPPED':t==='MAPPED_NO_TXN'?'ONB_NO_TXN':t==='FIRST_TXN'?'ONB_FIRST_TXN':t==='INCIDENT_STARTED'?'INCIDENT_NOTICE':t==='INCIDENT_RESOLVED'?'POST_INCIDENT':t==='ORDER_DELIVERED'?'WELCOME':['SIM_EXPIRING','BATTERY_LOW','TXN_DROP','DEVICE_OFFLINE'].includes(t)?'ANOMALY':'CHECKIN';
 const d:Decision={id:`DEC-${m.id.slice(2)}-${at.getTime()}`,merchantId:m.id,trigger:t,createdAt:at.toISOString(),channel:rule?.then.channels[0]||'INAPP',extraChannels:rule?.then.channels.slice(1),playbook:rule?.then.playbook||playbook,scheduledAt:at.toISOString(),assignee:{kind:rule?.then.channels[0]==='AI_CALL'?'AI':'USER'},priority:rule?.then.priority,matchedRuleId:rule?.id||'NONE',reasons:[rule?.name||'Không có luật phù hợp'],careSnapshot:care,careRuleId:({A:'R8',B:'R9',C:'R10'})[ctx.careTypeOverride||care.type],confidence:Math.min(ctx.confidence??0.88,care.confidence),status:!rule||rule.then.noAction?'CANCELLED':'PLANNED',guardrailsApplied:[]};
 if(ctx.channelOverride&&ctx.channelOverride!==d.channel){d.channel=ctx.channelOverride;d.extraChannels=[];d.assignee={kind:d.channel==='AI_CALL'?'AI':'USER'};}
 if(rule?.id==='R9'&&(ctx.humanRequested||ctx.unresolvedAfterCall)){d.channel='TELESALE';d.priority='P2';d.reasons.push('Chưa giải quyết sau 1 cuộc gọi; chuyển người hỗ trợ');}
 if(rule?.id==='R10')d.reasons.push('AI hỏi ngắn, đọc thông tin giúp; chỉ chuyển người khi có ca cần xử lý');
 const signal=rule?.id==='R1'?'Merchant yêu cầu không nhận cuộc gọi chủ động':rule?.id==='R2'?'Thuộc nhóm Holdout; không chăm sóc chủ động':rule?.id==='R3'?'Incident ảnh hưởng merchant; cần thông báo đa kênh':ctx.unresolvedAfterCall?'Chưa giải quyết sau 1 cuộc gọi; chuyển người hỗ trợ':ctx.humanRequested?'Merchant yêu cầu gặp nhân viên':ctx.hardwareIssue?'Lỗi thiết bị cần xử lý tại điểm bán':m.stage==='UNMAPPED'?'Đã giao loa, chưa map':m.stage==='MAPPED_NO_TXN'?'Đã map, chưa có giao dịch':m.flags.includes('CHURN_INTENT')?'Đang thử loa bên khác; có ý định rời bỏ':care.repeatedIssue?'Ticket mở lại nhiều lần, vấn đề chưa xong':care.type==='A'?`${care.selfSuccess} lần tự xử lý thành công`:care.type==='B'?`${care.csCalls} cuộc CS; ${care.resolvedTickets} ticket đã giải quyết`:`Mở app ${care.appDays} ngày / 30N; cần người hỗ trợ`;
 d.reasons=[signal,...care.reasons.slice(0,2)];if(care.repeatedIssue)d.reasons.push('Lỗi lặp — chuyển Product/Ops');if(care.insufficient)d.reasons.push('Chưa đủ dữ liệu · Mặc định B');
 if(t==='CHECKIN_DUE'&&ctx.lastCareAt)d.scheduledAt=nextCareAt(m,ctx.lastCareAt,at,settings).toISOString();
 const block=(reason:string)=>{d.status='CANCELLED';d.guardrailsApplied.push(reason);d.reasons.push(reason);};
 if(m.flags.includes('HOLDOUT')&&!incident(t))block('HOLDOUT — không chăm sóc chủ động');
 if(m.contactPreference.doNotCall||m.flags.includes('DO_NOT_CALL')){d.channel='INAPP';d.extraChannels=['SOUNDBOX'];d.guardrailsApplied.push('DO_NOT_CALL');}
 if(d.channel==='AI_CALL'||d.channel==='TELESALE'){
  if(!incident(t)&&(m.stats.proactiveCallsLast7d>=settings.guardrails.maxProactiveCalls7d||(ctx.calls30d??m.stats.proactiveCallsLast7d)>=settings.guardrails.maxProactiveCalls30d))block('FREQUENCY_CAP');
  if((ctx.failedAttempts||0)>=settings.guardrails.maxRetry)block('MAX_RETRY');
  let scheduled=new Date(d.scheduledAt).getTime();
  if(ctx.lastAttemptAt)scheduled=Math.max(scheduled,new Date(ctx.lastAttemptAt).getTime()+settings.guardrails.retryGapHours*3600000);
  if(scheduled>at.getTime())d.guardrailsApplied.push('RETRY_GAP');
  // All scheduling uses Vietnam time, independent of the browser timezone.
  const hm=(v:string)=>{const [h,mn]=v.split(':').map(Number);return h*60+mn;};
  const within=(minute:number,from:string,to:string)=>hm(from)<hm(to)?minute>=hm(from)&&minute<hm(to):minute>=hm(from)||minute<hm(to);
  const q=settings.guardrails.quietHours,pref=m.contactPreference.preferredWindow;
  const minuteAt=(stamp:number)=>{const l=new Date(stamp+7*3600000);return l.getUTCHours()*60+l.getUTCMinutes();};
  const startMinute=minuteAt(scheduled);
  if(within(startMinute,q.from,q.to))d.guardrailsApplied.push('QUIET_HOURS_SHIFTED');
  const peaks=settings.guardrails.peakHoursByIndustry[m.industry]||[];
  if(peaks.some(p=>within(startMinute,p.from,p.to)))d.guardrailsApplied.push('PEAK_HOURS_'+m.industry);
  if(pref&&!within(startMinute,pref.from,pref.to))d.guardrailsApplied.push('PREFERRED_WINDOW');
  const findSlot=(respectPreference:boolean)=>{for(let offset=0;offset<=7*1440;offset++){const stamp=scheduled+offset*60000,minute=minuteAt(stamp);if(!within(minute,q.from,q.to)&&!peaks.some(p=>within(minute,p.from,p.to))&&(!respectPreference||!pref||within(minute,pref.from,pref.to)))return stamp;}return undefined;};
  let slot=findSlot(true);
  if(slot===undefined){slot=findSlot(false);d.guardrailsApplied.push('PREFERENCE_CONFLICT');d.reasons.push('Khung giờ ưa thích xung đột giờ bảo vệ; cần Ops xác nhận');if(d.status!=='CANCELLED')d.status='NEEDS_REVIEW';}
  if(slot===undefined)block('NO_AVAILABLE_TIME_SLOT');
  else d.scheduledAt=new Date(slot).toISOString();
 }
 if(ctx.capacity?.[d.channel]!==undefined&&ctx.capacity[d.channel]!<=0){d.guardrailsApplied.push('CAPACITY_FULL');d.reasons.push('Kênh đã hết năng lực, cần Ops sắp xếp lại');if(d.status!=='CANCELLED')d.status='NEEDS_REVIEW';}
 if(d.status!=='CANCELLED'&&(d.confidence<settings.guardrails.reviewConfidenceThreshold||m.flags.includes('HIGH_VALUE')))d.status='NEEDS_REVIEW';
 d.guardrailsApplied=[...new Set(d.guardrailsApplied)];return d;
}
