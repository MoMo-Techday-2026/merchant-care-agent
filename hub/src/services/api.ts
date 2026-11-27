// Thin HTTP client over /api/v1 (R41): every derived field (group, touch, SLA, overdue…) arrives computed in a view DTO.
import {useQuery,useQueryClient} from '@tanstack/react-query';
import type {CallSummary,CallView,DashboardView,DncRow,Group,HandoffRow,HandoffTeam,IncidentView,Merchant360,MerchantRow,RuleConfig,SettingsView,User} from '@mca/shared';
import type {IncidentCatalog,IncidentInput} from '../types/incident-contract';
import {syncClock} from '../lib/format';
import {useRoleStore} from '../stores';
import {get,send} from './http';

const qs=(q:Record<string,string|boolean|undefined>)=>new URLSearchParams(Object.entries(q).flatMap(([k,v])=>v===undefined||v===false?[]:[[k,v===true?'1':v]])).toString();

export const useMerchants=(q:{review?:boolean;group?:Group}={})=>useQuery({queryKey:['merchants',q],queryFn:()=>get<{items:MerchantRow[];serverNow:string}>(`/api/v1/merchants?${qs(q)}`).then(r=>{syncClock(r.serverNow);return r;}),refetchInterval:10_000});
export const useMerchant=(id:string)=>useQuery({queryKey:['merchant',id],queryFn:()=>get<Merchant360>(`/api/v1/merchants/${encodeURIComponent(id)}`),enabled:!!id,refetchInterval:10_000});
export const useHandoffs=(team?:HandoffTeam)=>useQuery({queryKey:['handoffs',team],queryFn:()=>get<{items:HandoffRow[]}>(`/api/v1/handoffs?status=all${team?`&team=${team}`:''}`),refetchInterval:5_000});
export const useIncidents=()=>useQuery({queryKey:['incidents'],queryFn:()=>get<{items:IncidentView[]}>('/api/v1/incidents'),refetchInterval:5_000});
export const useCalls=(merchantId?:string)=>useQuery({queryKey:['calls',merchantId],queryFn:()=>get<{items:CallSummary[]}>(`/api/v1/calls?${qs({merchantId,limit:'100'})}`),refetchInterval:5_000});
export const useCallView=(id:string)=>useQuery({queryKey:['call',id],queryFn:()=>get<CallView>(`/api/v1/calls/${encodeURIComponent(id)}`),enabled:!!id});
export const useSettings=()=>useQuery({queryKey:['settings'],queryFn:()=>get<SettingsView>('/api/v1/settings')});
export const useDashboard=()=>useQuery({queryKey:['dashboard'],queryFn:()=>get<DashboardView>('/api/v1/views/dashboard'),refetchInterval:10_000});
export const useUsers=()=>useQuery({queryKey:['users'],queryFn:()=>get<{items:User[]}>('/api/v1/users'),staleTime:Infinity});
export const useDnc=()=>useQuery({queryKey:['dnc'],queryFn:()=>get<{items:DncRow[]}>('/api/v1/dnc')});

/** Composed snapshot the pages were written against: same name and shape as before, now over HTTP. */
export function useData(){
 const m=useMerchants(),h=useHandoffs(),i=useIncidents(),u=useUsers(),s=useSettings(),all=[m,h,i,u,s];
 const data=m.data&&h.data&&i.data&&u.data&&s.data?{merchants:m.data.items,handoffs:h.data.items,incidents:i.data.items,users:u.data.items,settings:s.data}:undefined;
 return{data,isLoading:all.some(q=>q.isLoading),isError:all.some(q=>q.isError),error:all.find(q=>q.error)?.error??null};
}
export type Data=NonNullable<ReturnType<typeof useData>['data']>;
export function useInvalidate(){const qc=useQueryClient();return()=>qc.invalidateQueries();}
/** Demo identity (no login): the first active user holding the selected role; sent as `by` on every write. */
export function useActor(){const role=useRoleStore(s=>s.role),{data}=useUsers();return data?.items.find(u=>u.role===role&&u.active)?.name??role;}

export const overrideCareType=(id:string,group:Group|null,reason:string,by:string)=>send<Merchant360>('PATCH',`/api/v1/merchants/${encodeURIComponent(id)}/group`,{group,reason,by});
export const setDoNotCall=(id:string,doNotCall:boolean,reason:string,by:string)=>send<Merchant360>('PATCH',`/api/v1/merchants/${encodeURIComponent(id)}/dnc`,{doNotCall,reason,by});
export const acceptHandoff=(id:number,by:string)=>send<HandoffRow>('POST',`/api/v1/handoffs/${id}/take`,{by});
export const completeHandoff=(id:number,by:string,note:string)=>send<HandoffRow>('POST',`/api/v1/handoffs/${id}/done`,{by,note});
export const saveSettings=(rules:RuleConfig,reason:string,by:string)=>send<SettingsView>('PUT','/api/v1/settings',{rules,reason,by});
export const resetDemo=()=>send<{merchants:number}>('POST','/api/v1/reset');
export const lookupMerchant=(q:string)=>get<{items:{id:string;storeName:string;phoneMasked:string}[]}>(`/api/v1/merchants/lookup?q=${encodeURIComponent(q)}`);
// calls: T6 (services/call.ts)

// incidents (routes land in T7; until then writes answer 404)
export const createIncident=(input:IncidentInput,key:string)=>send<IncidentView>('POST','/api/v1/incidents',input,{'Idempotency-Key':key});
export const approveIncident=(id:string,version:number,action:'approve'|'reject'|'changes',by:string,reason?:string,message?:unknown)=>send<IncidentView>('POST',`/api/v1/incidents/${encodeURIComponent(id)}/approve`,{action,expectedVersion:version,by,reason,message});
export const changeIncident=(id:string,version:number,status:string,by:string)=>send<IncidentView>('POST',`/api/v1/incidents/${encodeURIComponent(id)}/status`,{status,expectedVersion:version,by});
export const useIncidentCatalog=()=>useQuery({queryKey:['incident-catalog'],queryFn:()=>get<IncidentCatalog>('/api/v1/incidents/catalog'),staleTime:60_000,retry:1});
