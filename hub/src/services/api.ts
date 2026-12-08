// Thin HTTP client over /api/v1: every derived field (group, touch, SLA, overdue…) arrives computed in a view DTO.
import {useEffect,useRef} from 'react';
import {keepPreviousData,useQuery,useQueryClient} from '@tanstack/react-query';
import type {CallSummary,CallView,HandoffResult,NotificationView,DashboardView,DncRow,Group,HandoffRow,HandoffTeam,IncidentView,LiveCall,MasterCatalogView,MasterPage,Merchant360,MerchantRow,RescoreResult,RuleConfig,ScheduleRow,SettingsView,ThresholdView,User} from '@mca/shared';
import {NOTE_POLL_MS,notePollMs} from '../lib/urgency';
import type {IncidentCatalog,IncidentInput,IncidentMessage,IncidentNextStatus,IncidentPlan,IncidentScope,IncidentSeverity,IncidentSystem} from '@mca/shared';
import type {CallReview,CallReviewBody,CareListPage,CareListSort,CareReason,CareStatus,CareView,InsightsView,MerchantInsightsList,MerchantInsightsView,Stage,TimelineView} from '@mca/shared';
import {now,syncClock} from '../lib/format';
import {useRoleStore} from '../stores';
import {get,HttpError,send} from './http';
import {callOver} from './listen';

// Fast polling only right after a registration; a row stuck pending must not poll at 1.5 s forever.
export const FAST_POLL_WINDOW_MS=60_000;
export const freshPending=(o?:{status:string;createdAt:string}|null,nowMs=Date.now())=>o?.status==='pending'&&nowMs-new Date(o.createdAt).getTime()<FAST_POLL_WINDOW_MS;
const qs=(q:Record<string,string|boolean|undefined>)=>new URLSearchParams(Object.entries(q).flatMap(([k,v])=>v===undefined||v===false?[]:[[k,v===true?'1':v]])).toString();
/** Background refresh of lists, only while the tab is visible (TanStack pauses refetchInterval in a hidden tab; returning refetches once).
 * staleTime: pages that mount the same query share the cached answer instead of each firing a request. Our own writes invalidate at once (useInvalidate). */
export const LIST_POLL_MS=15_000,SUMMARY_POLL_MS=20_000;
const poll=(ms:number)=>({refetchInterval:ms,staleTime:ms/2});
/** Live board: every 3 s while calls are on the line, every 10 s when it is empty. */
export const activePollMs=(items?:unknown[])=>items?.length?3_000:10_000;

export const useMerchants=(q:{review?:boolean;group?:Group;q?:string}={})=>useQuery({queryKey:['merchants',q],queryFn:()=>get<{items:MerchantRow[];serverNow:string}>(`/api/v1/merchants?${qs(q)}`).then(r=>{syncClock(r.serverNow);return r;}),staleTime:5_000,refetchInterval:q=>q.state.data?.items.some(m=>freshPending(m.orchestration))?1500:SUMMARY_POLL_MS}); // the orchestrator agent answers within seconds of a registration
/** Tab Hành trình: các lần chăm sóc của một merchant, tính ở server. */
export const useMerchantTimeline=(id:string,enabled:boolean)=>useQuery({queryKey:['merchant-timeline',id],queryFn:()=>get<TimelineView>(`/api/v1/merchants/${encodeURIComponent(id)}/timeline`),enabled:!!id&&enabled,staleTime:5_000,refetchInterval:SUMMARY_POLL_MS});
export const useMerchant=(id:string)=>useQuery({queryKey:['merchant',id],queryFn:()=>get<Merchant360>(`/api/v1/merchants/${encodeURIComponent(id)}`),enabled:!!id,staleTime:5_000,refetchInterval:q=>freshPending(q.state.data?.row.orchestration)?1500:SUMMARY_POLL_MS});
/** A ticket just closed: re-read every 2 s until Điều phối's note on its urgency change lands. */
export const useHandoffs=(team?:HandoffTeam)=>useQuery({queryKey:['handoffs',team],queryFn:()=>get<{items:HandoffRow[]}>(`/api/v1/handoffs?status=all${team?`&team=${team}`:''}`),...poll(LIST_POLL_MS),
 refetchInterval:q=>q.state.data?.items.some(h=>notePollMs(h.urgencyChange))?NOTE_POLL_MS:LIST_POLL_MS});
export const useIncidents=()=>useQuery({queryKey:['incidents'],queryFn:()=>get<{items:IncidentView[];serverNow:string}>('/api/v1/incidents').then(r=>{syncClock(r.serverNow);return r;}),...poll(LIST_POLL_MS)});
export const useNotifications=()=>useQuery({queryKey:['notifications'],queryFn:()=>get<{items:NotificationView[]}>('/api/v1/notifications?limit=100'),...poll(LIST_POLL_MS)});
export const useCalls=(merchantId?:string)=>useQuery({queryKey:['calls',merchantId],queryFn:()=>get<{items:CallSummary[]}>(`/api/v1/calls?${qs({merchantId,limit:'500'})}`),...poll(LIST_POLL_MS)});
/** `poll`: Lắng nghe re-reads the call every second until it is over (Enrich or closed); a 404 (call on another server instance) keeps polling. */
export const useCallView=(id:string,poll=false)=>useQuery({queryKey:['call',id],queryFn:()=>get<CallView>(`/api/v1/calls/${encodeURIComponent(id)}`),enabled:!!id,
 refetchInterval:q=>poll&&!callOver(q.state.data)?1000:soonest(judgePollMs(q.state.data),notePollMs(q.state.data?.finished?.urgency)),refetchIntervalInBackground:poll,...(poll?{retry:false}:{})});
/** The shorter of two optional intervals (false = no polling). */
export const soonest=(a:number|false,b:number|false)=>a===false?b:b===false?a:Math.min(a,b);
/** The AI score lands a few seconds after the call is stored: re-read every 5 s until it is there, for at most a minute after the last line (it may never come: model limit, no merchant line). */
export const JUDGE_POLL_MS=5_000,JUDGE_WAIT_MS=60_000;
export function judgePollMs(c?:Pick<CallView,'finished'|'judge'|'transcript'>,nowMs=now().getTime()):number|false{
 if(!c?.finished||c.judge||!c.transcript.some(l=>l.role==='merchant'))return false;
 const last=c.transcript.map(l=>l.at).filter(Boolean).at(-1);
 return last&&nowMs-Date.parse(last)<JUDGE_WAIT_MS?JUDGE_POLL_MS:false;
}
export const useActiveCalls=()=>useQuery({queryKey:['calls','active'],queryFn:()=>get<{items:LiveCall[];serverNow:string}>('/api/v1/calls/active').then(r=>{syncClock(r.serverNow);return r;}),refetchInterval:q=>activePollMs(q.state.data?.items)});
export const useSettings=()=>useQuery({queryKey:['settings'],queryFn:()=>get<SettingsView>('/api/v1/settings')});
export const useDashboard=()=>useQuery({queryKey:['dashboard'],queryFn:()=>get<DashboardView>('/api/v1/views/dashboard'),...poll(SUMMARY_POLL_MS)});
export const useUsers=()=>useQuery({queryKey:['users'],queryFn:()=>get<{items:User[]}>('/api/v1/users'),staleTime:Infinity});
// Master data arrives formatted and masked; search, filters and paging run on the server.
export const useMasterData=(q:{q?:string;source?:string;group?:Group;page:number;size:number})=>useQuery({queryKey:['master-data',q],queryFn:()=>get<MasterPage>(`/api/v1/master-data?${qs({...q,page:String(q.page),size:String(q.size)})}`),placeholderData:keepPreviousData});
export const useMasterCatalog=()=>useQuery({queryKey:['master-data-catalog'],queryFn:()=>get<MasterCatalogView>('/api/v1/master-data/catalog'),staleTime:Infinity});
export const useDnc=()=>useQuery({queryKey:['dnc'],queryFn:()=>get<{items:DncRow[]}>('/api/v1/dnc')});
// Trang Insight và người chấm lại cuộc gọi (số liệu tính ở data service).
/** Trang Thống kê: lọc theo ngày onboard (YYYY-MM-DD); giữ số cũ trong lúc đổi bộ lọc. */
export const useCare=(r:{from?:string;to?:string})=>useQuery({queryKey:['care',r.from??'',r.to??''],queryFn:()=>get<CareView>(`/api/v1/views/care?${qs({from:r.from,to:r.to})}`),placeholderData:keepPreviousData,...poll(SUMMARY_POLL_MS)});
/** Một ô ở chỉ số chính: server lọc, sắp xếp, phân trang (hàng ngàn merchant). Giữ trang cũ khi đổi bộ lọc để bảng không nháy. */
export type CareListFilter={status:CareStatus;from?:string;to?:string;q?:string;stage?:Stage;reason?:CareReason;team?:string;calledIn?:boolean;sort?:CareListSort;page?:number;size?:number};
const careListQs=(f:CareListFilter)=>qs({...f,page:f.page?String(f.page):undefined,size:f.size?String(f.size):undefined});
export const useCareList=(f:CareListFilter|null)=>useQuery({queryKey:['care','list',f],queryFn:()=>get<CareListPage>(`/api/v1/views/care/list?${careListQs(f!)}`),enabled:!!f,placeholderData:keepPreviousData,...poll(SUMMARY_POLL_MS)});
/** Mọi dòng đã lọc (xuất CSV). */
export const fetchCareListAll=(f:CareListFilter)=>get<CareListPage>(`/api/v1/views/care/list?${careListQs({...f,page:undefined,size:undefined})}&all=1`);
/** Insight khách hàng: kỳ hôm nay / 7 / 30 ngày, nhóm A/B/C, khu vực; giữ số cũ trong lúc đổi bộ lọc. */
export const useMerchantInsights=(q:{period:string;from?:string;to?:string;group?:string;province?:string})=>useQuery({queryKey:['merchant-insights',q.period,q.from??'',q.to??'',q.group??'',q.province??''],queryFn:()=>get<MerchantInsightsView>(`/api/v1/views/merchant-insights?${qs({period:q.period,from:q.from,to:q.to,group:q.group,province:q.province})}`),placeholderData:keepPreviousData,...poll(SUMMARY_POLL_MS)});
/** Bấm một vấn đề hoặc lý do rời bỏ: merchant theo trang, chỉ tải khi mở. */
export const useMerchantInsightsList=(q:{period:string;from?:string;to?:string;group?:string;province?:string;kind:string;key:string;page:number},enabled:boolean)=>useQuery({queryKey:['merchant-insights-list',q],queryFn:()=>get<MerchantInsightsList>(`/api/v1/views/merchant-insights/list?${qs({period:q.period,from:q.from,to:q.to,group:q.group,province:q.province,kind:q.kind,key:q.key,page:String(q.page),size:'20'})}`),enabled,placeholderData:keepPreviousData,staleTime:10_000});
export const useInsights=()=>useQuery({queryKey:['insights'],queryFn:()=>get<InsightsView>('/api/v1/views/insights'),refetchInterval:15_000});
export const reviewCall=(id:string,body:CallReviewBody)=>send<CallReview>('POST',`/api/v1/calls/${encodeURIComponent(id)}/review`,body);

/** Composed snapshot the pages were written against: from the data service. */
export function useData(){
 const m=useMerchants(),h=useHandoffs(),i=useIncidents(),u=useUsers(),s=useSettings(),all=[m,h,i,u,s];
 const data=m.data&&h.data&&i.data&&u.data&&s.data?{merchants:m.data.items,handoffs:h.data.items,incidents:i.data.items,users:u.data.items,settings:s.data}:undefined;
 return{data,isLoading:all.some(q=>q.isLoading),isError:all.some(q=>q.isError),error:all.find(q=>q.error)?.error??null};
}
export function useInvalidate(){const qc=useQueryClient();return()=>qc.invalidateQueries();}
/** Identity without login: the first active user holding the selected role; sent as `by` on every write exactly as stored (the server finds the role with WHERE name = ?), so never reformat it here; tidy it only where it is shown. */
export const actorOf=(users:readonly User[]|undefined,role:User['role'])=>users?.find(u=>u.role===role&&u.active)?.name??role;
export function useActor(){const role=useRoleStore(s=>s.role),{data}=useUsers();return actorOf(data?.items,role);}

/** `explicit`: the person picked the group themselves in Duyệt nhóm (nothing preselected); only those picks calibrate the review threshold. */
export const overrideCareType=(id:string,group:Group|null,reason:string,by:string,explicit?:boolean)=>send<Merchant360>('PATCH',`/api/v1/merchants/${encodeURIComponent(id)}/group`,{group,reason,by,...(explicit?{explicit:true}:{})});
export const unlockVerify=(id:string,reason:string,by:string)=>send<Merchant360>('PATCH',`/api/v1/merchants/${encodeURIComponent(id)}/verify-lock`,{reason,by});
/** "Chấm lại ngay": the two illustrative models score the merchant now; the data service recomputes the urgency score. */
export const rescore=(id:string,by:string)=>send<RescoreResult>('POST',`/api/v1/merchants/${encodeURIComponent(id)}/rescore`,{by});
export const setDoNotCall=(id:string,doNotCall:boolean,reason:string,by:string)=>send<Merchant360>('PATCH',`/api/v1/merchants/${encodeURIComponent(id)}/dnc`,{doNotCall,reason,by});
export const acceptHandoff=(id:number,by:string)=>send<HandoffRow>('POST',`/api/v1/handoffs/${id}/take`,{by});
export const completeHandoff=(id:number,by:string,note:string,result:HandoffResult)=>send<HandoffRow>('POST',`/api/v1/handoffs/${id}/done`,{by,note,result});
/** `expectedUpdatedAt`: the version the form was opened on; a tab opened before an approval gets 409 instead of writing the old threshold back. */
export const saveSettings=(rules:RuleConfig,reason:string,by:string,expectedUpdatedAt?:string|null)=>send<SettingsView>('PUT','/api/v1/settings',{rules,reason,by,expectedUpdatedAt});

// Ngưỡng duyệt nhóm. The proposal is made in the background after an Ops decision, so the shell polls: fast right after one's own decision or while the AI rationale is being written,
// 5 s while the card is on screen, slow otherwise. Only the shell polls (other screens read the same cache).
export const THRESHOLD_POLL_MS=60_000,THRESHOLD_CARD_MS=5_000,THRESHOLD_FAST_MS=2_000,AGENT_WAIT_MS=120_000;
let fastUntil=0,cards=0;
export const markLabel=(nowMs=Date.now())=>{fastUntil=nowMs+FAST_POLL_WINDOW_MS;};
/** ThresholdCard on screen: count it and refetch once so the shell's interval is recomputed now. */
export const thresholdCardMounted=(refetch:()=>void)=>{cards++;refetch();return()=>{cards--;};};
export function thresholdPollMs(v?:ThresholdView,nowMs=Date.now(),serverMs=now().getTime()):number{
 const p=v?.pending;
 if(nowMs<fastUntil||(p?.agentStatus==='pending'&&serverMs-Date.parse(p.createdAt)<AGENT_WAIT_MS))return THRESHOLD_FAST_MS;
 return cards>0?THRESHOLD_CARD_MS:THRESHOLD_POLL_MS;
}
export const useThreshold=({enabled=true,poll=false}:{enabled?:boolean;poll?:boolean}={})=>useQuery({queryKey:['threshold'],queryFn:()=>get<ThresholdView>('/api/v1/threshold'),enabled,staleTime:THRESHOLD_FAST_MS,
 refetchInterval:poll?q=>thresholdPollMs(q.state.data):false});
export const approveThreshold=(id:number,by:string)=>send<ThresholdView>('POST',`/api/v1/threshold/proposals/${id}/approve`,{by});
export const rejectThreshold=(id:number,by:string,note:string)=>send<ThresholdView>('POST',`/api/v1/threshold/proposals/${id}/reject`,{by,note});
export const revertThreshold=(id:number,by:string)=>send<ThresholdView>('POST',`/api/v1/threshold/proposals/${id}/revert`,{by});
export const resetDemo=(adminCode:string)=>send<{merchants:number}>('POST','/api/v1/reset',undefined,{'x-admin-code':adminCode});
export const lookupMerchant=(q:string)=>get<{items:{id:string;storeName:string;phoneMasked:string}[]}>(`/api/v1/merchants/lookup?q=${encodeURIComponent(q)}`);
export const createIncident=(input:IncidentInput,key:string)=>send<IncidentView>('POST','/api/v1/incidents',input,{'Idempotency-Key':key});
export const approveIncident=(id:string,version:number,action:'approve'|'reject'|'changes',by:string,reason?:string,message?:IncidentMessage)=>send<IncidentView>('POST',`/api/v1/incidents/${encodeURIComponent(id)}/approve`,{action,expectedVersion:version,by,reason,message});
export const changeIncident=(id:string,version:number,status:IncidentNextStatus,by:string)=>send<IncidentView>('POST',`/api/v1/incidents/${encodeURIComponent(id)}/status`,{status,expectedVersion:version,by});
export const useIncidentCatalog=()=>useQuery({queryKey:['incident-catalog'],queryFn:()=>get<IncidentCatalog>('/api/v1/incidents/catalog'),staleTime:60_000,retry:1});

/** Who gets in-app, speaker and an AI call, computed by rule on the server (no AI): the scope being drafted, or an existing incident. null = not ready to ask yet. */
export type IncidentPlanQuery={incidentId:string}|{scope:IncidentScope;severity:IncidentSeverity;system?:IncidentSystem};
export const useIncidentPlan=(q:IncidentPlanQuery|null)=>useQuery({queryKey:['incident-plan',JSON.stringify(q)],queryFn:()=>send<IncidentPlan>('POST','/api/v1/incidents/plan',q),enabled:!!q,staleTime:30_000,placeholderData:keepPreviousData,retry:1});
export const useIncident=(id:string)=>useQuery({queryKey:['incident',id],queryFn:()=>get<IncidentView>('/api/v1/incidents/'+encodeURIComponent(id)),enabled:!!id,...poll(LIST_POLL_MS)});
/** AI điều phối drafts the three texts. `extra`: the scope being created (scope + severity) or the incident being approved (incidentId), so it also explains the rule plan (`note`, null without a plan). */
export async function draftIncident(incident:{title:string;description:string;etaText:string},affectedCount:number,extra:{incidentId?:string;severity?:IncidentSeverity;system?:IncidentSystem;scope?:IncidentScope}={}):Promise<{message:IncidentMessage;note:string|null}>{
  const draft=await send<{callScript:string;speakerText:string;inAppTitle:string;inAppBody:string;note?:string|null}>('POST','/api/ai/incidents/draft',{incident,affectedCount,...extra});
  return {message:{approvedMessage:draft.callScript??'',soundboxText:draft.speakerText??'',inapp:{title:draft.inAppTitle??'',body:draft.inAppBody??''}},note:draft.note??null};
}

// Scheduled calls. `due` is computed by the data-service (pending, due, inside the call window).
const SCHEDULE_INTERVAL=15_000;
/** Due schedules must still run when the only Hub tab is hidden, so this one keeps polling in the background, but 4× slower. */
export const schedulePollMs=(visible:boolean)=>visible?SCHEDULE_INTERVAL:60_000;
export const useSchedules=()=>useQuery({queryKey:['schedules'],queryFn:()=>get<{items:ScheduleRow[];due:number;traffic:boolean;serverNow:string;callWindowOff:boolean}>('/api/v1/schedules'),refetchInterval:()=>schedulePollMs(document.visibilityState==='visible'),refetchIntervalInBackground:true});
export const createSchedules=(merchantIds:string[],by:string,dueAt?:string,reason?:string)=>send<{items:ScheduleRow[]}>('POST','/api/v1/schedules',{merchantIds,dueAt,reason,by});
export const cancelSchedule=(id:number,by:string)=>send<ScheduleRow>('POST',`/api/v1/schedules/${id}/cancel`,{by});
/** No cron: while the Hub is open (any page) it asks the ai-service to run one due schedule, or start background call traffic, per tick; both claims are atomic server-side. */
/** Work for one tick: due schedules always, background traffic only from a visible tab so a forgotten hidden tab does not spend the budget. */
export const tickWork=(s:{due:number;traffic:boolean}|undefined,visible:boolean)=>(s?.due??0)+(s?.traffic&&visible?1:0);
export function useScheduleTicker(){
 const {data,dataUpdatedAt}=useSchedules(),qc=useQueryClient(),busy=useRef(false),nextAttempt=useRef(0);
 const due=tickWork(data,document.visibilityState==='visible');
 useEffect(()=>{
  if(!due||busy.current||Date.now()<nextAttempt.current)return;
  busy.current=true;
  nextAttempt.current=Date.now()+SCHEDULE_INTERVAL;
  void send<{ran:unknown}>('POST','/api/ai/schedules/run-due',{}).then(({ran})=>{
   if(ran)void qc.invalidateQueries();
  }).catch(error=>{
   if(error instanceof HttpError&&error.status===429)nextAttempt.current=Date.now()+60_000;
  }).finally(()=>{busy.current=false;});
 },[due,dataUpdatedAt,qc]);
}

// Kênh tiếp cận › Thông báo + Cấu hình › Tin nhắn chăm sóc (data-service repos/noti.ts): the page only shows what was sent and what merchants tapped.
import type {NotiConfigView,NotiLogView,NotiWaveInput,SpeakerConfigView,SpeakerMessageInput} from '@mca/shared';
export const useNotiLog=()=>useQuery({queryKey:['noti-log'],queryFn:()=>get<NotiLogView>('/api/v1/noti/log').then(r=>{syncClock(r.serverNow);return r;}),...poll(LIST_POLL_MS)}); // same list cadence as the other pages (polling budget, poll.test.ts)
export const useNotiConfig=()=>useQuery({queryKey:['noti-config'],queryFn:()=>get<NotiConfigView>('/api/v1/noti/config')});
export const saveNotiConfig=(waves:NotiWaveInput[],reason:string,by:string)=>send<NotiConfigView>('PUT','/api/v1/noti/config',{waves,reason,by});
export const useSpeakerConfig=()=>useQuery({queryKey:['speaker-config'],queryFn:()=>get<SpeakerConfigView>('/api/v1/noti/speaker')});
export const saveSpeakerConfig=(messages:SpeakerMessageInput[],reason:string,by:string)=>send<SpeakerConfigView>('PUT','/api/v1/noti/speaker',{messages,reason,by});
