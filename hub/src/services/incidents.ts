import type {Incident,IncidentStatus} from '../types/domain';
import type {IncidentCatalog,IncidentInput} from '../types/incident-contract';

export class IncidentRequestError extends Error {constructor(message:string,public status:number){super(message);}}
async function request<T>(path:string,init?:RequestInit):Promise<T>{
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
 try{const response=await fetch(path,{...init,signal:controller.signal,cache:'no-store',headers:{...(init?.body?{'Content-Type':'application/json'}:{}),...init?.headers}});let body:any;
  try{body=await response.json();}catch{throw new IncidentRequestError('Máy chủ incident chưa phản hồi đúng định dạng. Vui lòng thử lại.',response.status);}
  if(!response.ok)throw new IncidentRequestError(body.error||'Không thể đồng bộ incident. Vui lòng thử lại.',response.status);return body as T;
 }catch(error){if(error instanceof IncidentRequestError)throw error;throw new IncidentRequestError('Chưa kết nối được máy chủ. Vui lòng kiểm tra mạng rồi thử lại.',0);}finally{clearTimeout(timer);}
}
export const getIncidentCatalog=()=>request<IncidentCatalog>('/api/incident-catalog');
export const getSharedIncidents=()=>request<{incidents:Incident[];serverTime:string}>('/api/incidents');
export async function postSharedIncident(input:IncidentInput,key:string){return(await request<{incident:Incident}>('/api/incidents',{method:'POST',headers:{'Idempotency-Key':key},body:JSON.stringify(input)})).incident;}
export async function approveSharedIncident(incident:Incident,actorId:string,message:Incident['message'],action:'approve'|'reject'|'changes',reason?:string){return(await request<{incident:Incident}>(`/api/incidents/${encodeURIComponent(incident.id)}/approve`,{method:'POST',body:JSON.stringify({expectedVersion:incident.version,actorId,message,action,reason})})).incident;}
export async function changeSharedIncident(incident:Incident,actorId:string,status:IncidentStatus,followUpHours?:number){return(await request<{incident:Incident}>(`/api/incidents/${encodeURIComponent(incident.id)}/status`,{method:'POST',body:JSON.stringify({expectedVersion:incident.version,actorId,status,followUpHours})})).incident;}
