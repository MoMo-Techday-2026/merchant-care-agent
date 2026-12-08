import { randomUUID } from "node:crypto";
import { INCIDENT_RETRY, incidentPlan, isLiveDemo, LIVE_DEMO_ID, type CallPurpose, type IncidentCatalog, type IncidentInput, type IncidentMessage, type IncidentNextStatus, type IncidentPlan, type IncidentScope, type IncidentSeverity, type IncidentStatus, type IncidentView, type RuleConfig } from "@mca/shared";
import { HERO_IDS } from "../../seed/heroes.js";
import { HttpErr, row, rows, run, type Ctx } from "./ctx.js";
import type { HandoffsRepo } from "./handoffs.js";
import { INCIDENT_TEMPLATES } from "./noti.js";
import type { ProfileRepo } from "./profile.js";
import { dispatchSignal } from "../signals.js";
const LIVE_RING_DELAY_MS = 5_000; // incident → anh Tân's phone: the notice first, the ring 5 s later

export const incidentSystems = ["SOUNDBOX_NOTIFY", "QR_PAYMENT", "TELCO_SIM", "APP", "FIRMWARE"] as const;
export const incidentSeverities = ["P1", "P2", "P3", "P4"] as const;
export const incidentTransitions = {
  NOTIFYING: ["MITIGATED", "RESOLVED"],
  MITIGATED: ["RESOLVED"],
  RESOLVED: ["CLOSED"], // bỏ bước "Bắt đầu theo dõi": đã xử lý thì đóng luôn
  FOLLOWING_UP: ["CLOSED"], // chỉ còn cho sự cố đã ở "Đang theo dõi" từ trước
} satisfies Partial<Record<IncidentStatus, IncidentNextStatus[]>>;

type IRow = Omit<IncidentView,"inapp"|"scope"|"affected"|"affectedCount"|"affectedMerchantIds"|"timeline"|"progress"> & { scope:string; inappTitle:string; inappBody:string };
type Approval = { action:"approve"|"reject"|"changes"; expectedVersion:number; by:string; reason?:string; message?:string|IncidentMessage; calls?:boolean }; // calls false: notices only, no AI call schedules
/** What the plan is computed for: the scope being drafted (create page), or an existing incident (approval page, the agent's redraft). */
export type PlanQuery = { scope:IncidentScope; severity:IncidentSeverity; system?:string } | { incidentId:string };
export const PLAN_ACTOR = "Hệ thống";
export const dispatchLabel = (inApp:number,speaker:number,calls:number) => `Gửi theo kế hoạch đã duyệt: thông báo trong ứng dụng ${inApp} · loa đọc ${speaker} · ${calls} cuộc gọi AI đã xếp`;
/** Same as the follow-up reminders (schedules.ts FOLLOW_UP_ACTOR): the merchant list's AI note reads these schedules too. */
const PLAN_SCHEDULE_BY = "Lên kế hoạch chăm sóc";
const SAME_INCIDENT = (x:string,i:string) => `json_extract(${x}.purpose, '$.trigger') = 'incident' AND json_extract(${x}.purpose, '$.incidentId') = ${i}`;
/** Điều phối's retry, rule path (no model): an incident call schedule among `callIds` that ended without reaching the merchant (ring declined or missed,
 * picked up with no word) is planned again while its incident is open, the merchant has not heard it from an answered call, nothing is pending for it yet
 * and fewer than INCIDENT_RETRY.maxCalls calls were planned for that merchant and incident. The next one is due INCIDENT_RETRY.afterMin later (anh Tân: liveDemoAfterMin);
 * claim() keeps it inside the call window. Returns how many were planned. */
export function retryIncidentCalls(db:Ctx["db"],at:Date,callIds:string[]):number {
  const due=rows<{merchantId:string;incidentId:string;title:string;n:number}>(db,`SELECT s.merchant_id AS merchantId, i.id AS incidentId, i.title,
      (SELECT count(*) FROM schedules x WHERE x.merchant_id = s.merchant_id AND ${SAME_INCIDENT("x","i.id")}) AS n
    FROM schedules s JOIN incidents i ON i.id = json_extract(s.purpose, '$.incidentId')
    WHERE s.call_id IN (SELECT value FROM json_each(?)) AND json_extract(s.purpose, '$.trigger') = 'incident' AND i.status IN ('NOTIFYING','MITIGATED')
      AND NOT EXISTS(SELECT 1 FROM touchpoints t WHERE t.merchant_id = s.merchant_id AND t.incident_id = i.id AND t.channel = 'ai_call' AND coalesce(t.outcome, '') != 'no_answer')
      AND NOT EXISTS(SELECT 1 FROM schedules x WHERE x.merchant_id = s.merchant_id AND x.status = 'pending' AND ${SAME_INCIDENT("x","i.id")})`,JSON.stringify(callIds))
    .filter(r=>r.n<INCIDENT_RETRY.maxCalls);
  for (const r of due) dispatchSignal({type:"incident",merchantId:r.merchantId},{rule:()=>{
    const reason=`Gọi lại báo sự cố (lần ${r.n+1}): ${r.title}`.slice(0,300),iso=at.toISOString();
    const dueAt=new Date(at.getTime()+(isLiveDemo(r.merchantId)?INCIDENT_RETRY.liveDemoAfterMin:INCIDENT_RETRY.afterMin)*60_000).toISOString();
    run(db,"INSERT INTO schedules(merchant_id, due_at, reason, created_by, created_at, updated_at, purpose) VALUES(?,?,?,?,?,?,?)",r.merchantId,dueAt,reason,PLAN_SCHEDULE_BY,iso,iso,
      JSON.stringify({source:"plan",trigger:"incident",reason,incidentId:r.incidentId} satisfies CallPurpose));
  }});
  return due.length;
}
const SELECT = `SELECT id, title, description, severity, system, status, scope, eta_text AS etaText, approved_message AS approvedMessage, soundbox_text AS soundboxText,
  inapp_title AS inappTitle, inapp_body AS inappBody, created_by AS createdBy, created_at AS createdAt, updated_at AS updatedAt, version,
  started_at AS startedAt, mitigated_at AS mitigatedAt, resolved_at AS resolvedAt, closed_at AS closedAt FROM incidents`;
const labels:Record<string,string> = {created:"Tạo incident",approve:"PIC duyệt",reject:"PIC từ chối",changes:"PIC yêu cầu sửa",
  MITIGATED:"Đã giảm ảnh hưởng",RESOLVED:"Đã xử lý",FOLLOWING_UP:"Đang theo dõi",CLOSED:"Đã đóng",
  NOTIFYING:"Đang thông báo merchant",PENDING_APPROVAL:"Chờ PIC duyệt",REJECTED:"Đã từ chối"};
const scopeKeys = ["provinces", "models", "providers", "merchantIds"] as const;
const distinct = (values:string[])=>[...new Set(values.filter(Boolean))].sort();

export function incidentsRepo({ db, now, tx }: Ctx, handoffs: HandoffsRepo, profile: ProfileRepo, cfg: () => RuleConfig) {
  function catalog():IncidentCatalog {
    const devices=rows<{merchantId:string;model:string;provider:string|null}>(db,"SELECT merchant_id AS merchantId, model, sim_provider AS provider FROM devices");
    const merchants=rows<Omit<IncidentCatalog["merchants"][number],"models"|"providers">>(db,
      "SELECT id, store_name AS storeName, coalesce(province,'') AS province, district AS area FROM merchants ORDER BY id")
      .map(m=>{
        const owned=devices.filter(d=>d.merchantId===m.id);
        return {...m,models:distinct(owned.map(d=>d.model)),providers:distinct(owned.map(d=>d.provider??""))};
      });
    return {
      systems:[...incidentSystems],severities:[...incidentSeverities],
      provinces:distinct(merchants.map(m=>m.province)),
      models:distinct(devices.map(d=>d.model)),providers:distinct(devices.map(d=>d.provider??"")),
      actors:rows(db,"SELECT id, name FROM users WHERE active = 1 AND role IN ('OPS_TEAM','ADMIN') ORDER BY role DESC, id"),
      merchants,
    };
  }
  function resolve(scope:IncidentScope,merchants=catalog().merchants) {
    const listed=scope.merchantIds?.length?new Set(scope.merchantIds):null; // danh sách CSV tới 5.000 mã
    const ids=merchants.filter(m=>
      (!scope.provinces?.length || scope.provinces.includes(m.province)) &&
      (!listed || listed.has(m.id)) &&
      (!scope.models?.length || m.models.some(model=>scope.models!.includes(model))) &&
      (!scope.providers?.length || m.providers.some(provider=>scope.providers!.includes(provider)))
    ).map(m=>m.id);
    // the live phone's merchant joins every scope that matches someone, so an incident created on the Hub always reaches the phone (hub previewMerchants does the same)
    return !ids.length||ids.includes(LIVE_DEMO_ID)||!merchants.some(m=>m.id===LIVE_DEMO_ID)?ids:[...ids,LIVE_DEMO_ID];
  }
  type Stats={called:number;connected:number;inappSent:number;soundboxPlayed:number;inappOpened:number;avgSatisfaction:number|null};
  /** Three queries for any number of incidents (affected merchants, progress, timeline). */
  function views(rs:IRow[]):IncidentView[] {
    if (!rs.length) return [];
    const j=JSON.stringify(rs.map(r=>r.id)),group=<T,>(xs:(T&{iid:string})[])=>{const m=new Map<string,T[]>();for (const {iid,...x} of xs) m.set(iid,[...m.get(iid)??[],x as T]);return m;};
    const ids=group(rows<{iid:string;id:string}>(db,"SELECT incident_id AS iid, merchant_id AS id FROM incident_merchants WHERE incident_id IN (SELECT value FROM json_each(?)) ORDER BY incident_id, merchant_id",j));
    const stats=new Map(rows<Stats&{iid:string}>(db,`SELECT t.incident_id AS iid,
      count(DISTINCT CASE WHEN t.channel = 'ai_call' THEN t.merchant_id END) AS called,
      count(DISTINCT CASE WHEN t.channel = 'ai_call' AND t.outcome IN ('completed','escalated','connected') THEN t.merchant_id END) AS connected,
      count(DISTINCT CASE WHEN t.channel = 'in_app' AND t.outcome IN ('sent','opened') THEN t.merchant_id END) AS inappSent,
      count(DISTINCT CASE WHEN t.channel = 'soundbox' AND t.outcome IN ('played','sent') THEN t.merchant_id END) AS soundboxPlayed,
      count(DISTINCT CASE WHEN t.channel = 'in_app' AND t.outcome = 'opened' THEN t.merchant_id END) AS inappOpened,
      avg(c.satisfaction) AS avgSatisfaction
      FROM touchpoints t LEFT JOIN calls c ON c.id = t.call_id WHERE t.incident_id IN (SELECT value FROM json_each(?)) GROUP BY t.incident_id`,j).map(({iid,...x})=>[iid,x as Stats]));
    const timelines=group(rows<{iid:string;at:string;by:string|null;action:string;status:string|null;reason:string|null}>(db,
      'SELECT incident_id AS iid, at, "by", action, to_status AS status, reason FROM incident_events WHERE incident_id IN (SELECT value FROM json_each(?)) ORDER BY id',j));
    let fleet:IncidentCatalog["merchants"]|undefined; // read once, only when an incident waits for approval
    return rs.map(({scope,inappTitle,inappBody,...r})=>{
      // waiting for approval: nothing is attached yet, so show who the scope covers now (the approval attaches the same resolve)
      const affected=r.status==="PENDING_APPROVAL"?resolve(JSON.parse(scope),fleet??=catalog().merchants):(ids.get(r.id)??[]).map(m=>m.id);
      // seed events (action "status") carry their own step label in `reason`; live events are labelled by action
      const timeline=(timelines.get(r.id)??[]).map(({at,by,reason,action,status})=>action==="status"&&reason?{at,by,reason:null,label:reason}:{at,by,reason,label:labels[action==="status"?status??"":action]??action});
      return {...r,scope:JSON.parse(scope),inapp:{title:inappTitle,body:inappBody},
        affected:affected.length,affectedCount:affected.length,affectedMerchantIds:affected,timeline,
        progress:stats.get(r.id)??{called:0,connected:0,inappSent:0,soundboxPlayed:0,inappOpened:0,avgSatisfaction:null}};
    });
  }
  const get=(id:string)=>views(rows<IRow>(db,SELECT+" WHERE id = ?",id))[0];
  function current(id:string,version:number) {
    const incident=get(id);
    if (!incident) throw new HttpErr(404,"not_found");
    if (incident.version!==version) throw new HttpErr(409,"version_conflict");
    return incident;
  }
  function event(id:string,at:string,by:string,action:string,from:IncidentStatus|null,to:IncidentStatus,reason?:string) {
    run(db,`INSERT INTO incident_events(incident_id,at,"by",action,from_status,to_status,reason) VALUES(?,?,?,?,?,?,?)`,
      id,at,by,action,from,to,reason??null);
  }
  /** The channel plan by rule (shared incidentPlan): profiles of the merchants in scope + one read of who already holds a call schedule. No model. */
  function planFor(ids:string[],severity:IncidentSeverity,system?:string,ps=profile.many(ids)):IncidentPlan {
    const queued=rows<{id:string}>(db,"SELECT DISTINCT merchant_id AS id FROM schedules WHERE status IN ('pending','running') AND urgent_code IS NULL AND merchant_id IN (SELECT value FROM json_each(?))",JSON.stringify(ids)).map(r=>r.id); // an urgent row does not block: claim skips it while the incident is open
    const label=INCIDENT_TEMPLATES.find(t=>t.system===system)?.systemLabel??"";
    return incidentPlan(ps,severity,now(),cfg(),new Set([...HERO_IDS,...queued].filter(id=>!isLiveDemo(id)||queued.includes(id))),label,new Set([LIVE_DEMO_ID]));
  }
  /** null: unknown incident id. A pending incident is planned on its scope as resolved now; an approved one on the merchants attached at approval. */
  function plan(q:PlanQuery):IncidentPlan|null {
    if ("incidentId" in q) { const inc=get(q.incidentId); return inc?planFor(inc.affectedMerchantIds,inc.severity,inc.system):null; }
    return planFor(resolve(q.scope),q.severity,q.system);
  }

  return {
    catalog,get,plan,
    list: ():IncidentView[]=>views(rows<IRow>(db,SELECT+" ORDER BY created_at DESC, rowid DESC")),
    forMerchant:(id:string):IncidentView[]=>views(rows<IRow>(db,SELECT+" WHERE id IN (SELECT incident_id FROM incident_merchants WHERE merchant_id = ?) ORDER BY created_at DESC, rowid DESC",id)),
    active:()=>row<{n:number}>(db,"SELECT count(*) AS n FROM incidents WHERE status IN ('NOTIFYING','MITIGATED')")!.n,
    create(input:IncidentInput,key:string):IncidentView {
      const scope=Object.fromEntries(scopeKeys.map(k=>[k,distinct(input.scope[k]??[])])) as IncidentScope;
      const body=JSON.stringify({...input,scope});
      return tx(()=>{
        const previous=row<{id:string;body:string|null}>(db,"SELECT id, request_body AS body FROM incidents WHERE idempotency_key = ?",key);
        if (previous) {
          if (previous.body!==body) throw new HttpErr(409,"duplicate");
          return get(previous.id)!;
        }
        const ids=resolve(scope);
        const found=new Set(ids);
        if (!ids.length || scope.merchantIds?.some(id=>!found.has(id))) throw new HttpErr(400,"bad_scope");
        const id="INC-"+randomUUID(),at=now().toISOString();
        run(db,`INSERT INTO incidents(id,title,description,severity,system,status,scope,eta_text,approved_message,soundbox_text,
          inapp_title,inapp_body,created_by,created_at,updated_at,idempotency_key,request_body,started_at) VALUES(?,?,?,?,?,'PENDING_APPROVAL',?,?,?,?,?,?,?,?,?,?,?,?)`,
          id,input.title,input.description,input.severity,input.system,JSON.stringify(scope),input.etaText??"",input.approvedMessage,input.soundboxText,
          input.inapp.title,input.inapp.body,input.by,at,at,key,body,input.startedAt??at);
        event(id,at,input.by,"created",null,"PENDING_APPROVAL");
        return get(id)!;
      });
    },
    approve(id:string,b:Approval):IncidentView {
      return tx(()=>{
        const inc=current(id,b.expectedVersion),at=now().toISOString();
        if (inc.status!=="PENDING_APPROVAL") throw new HttpErr(409,"bad_transition");
        if (b.by.toLocaleLowerCase("vi")===inc.createdBy.toLocaleLowerCase("vi")) throw new HttpErr(409,"self_approval");
        const status=b.action==="approve"?"NOTIFYING":b.action==="reject"?"REJECTED":"PENDING_APPROVAL";
        if (b.action==="approve") {
          const ids=inc.affectedMerchantIds; // pending: the scope resolved just now by current() (same tx), the same list resolve() gives
          if (!ids.length) throw new HttpErr(400,"bad_scope");
          const message=typeof b.message==="string"?{...inc,approvedMessage:b.message}:b.message??inc;
          if (!message.approvedMessage) throw new HttpErr(400,"bad_request");
          // merchants hear and read exactly these texts (speaker + in-app), so none may be empty
          if (![message.soundboxText,message.inapp.title,message.inapp.body].every(t=>t?.trim())) throw new HttpErr(400,"missing_message","Cần đủ nội dung loa đọc, tiêu đề và nội dung thông báo trong ứng dụng trước khi duyệt");
          // send by the plan, re-computed now with the same rule the Hub showed (nothing is read from the AI draft): in-app + speaker for the whole scope, call schedules for the proposed list
          const ps=profile.many(ids),p=planFor(ids,inc.severity,inc.system,ps),calls=b.calls===false?[]:p.call.proposed;
          run(db,`UPDATE incidents SET started_at=coalesce(started_at,?), approved_message=?, soundbox_text=?, inapp_title=?, inapp_body=?, status=?, updated_at=?, version=version+1 WHERE id=?`,
            at,message.approvedMessage,message.soundboxText,message.inapp.title,message.inapp.body,status,at,id);
          run(db,"INSERT INTO incident_merchants(incident_id,merchant_id) SELECT ?, value FROM json_each(?) ORDER BY key",id,JSON.stringify(ids));
          if (inc.severity==="P1") handoffs.add({merchantId:ids[0]!,incidentId:id,to:"INCIDENT_P1",reason:inc.title,summary:message.approvedMessage,group:ps.find(x=>x.id===ids[0])?.segment?.group??null});
          // the approved incident is the journey signal "incident" for the whole scope: rule path in Điều phối's gateway, no model (the texts are the PIC's)
          dispatchSignal({type:"incident",incidentId:id},{rule:()=>{
            // one insert for both channels: [merchant, channel, text] rows
            const notices=[...p.inApp.map(m=>[m,"in_app",[message.inapp.title,message.inapp.body].filter(Boolean).join(": ")]),...p.speaker.map(m=>[m,"soundbox",message.soundboxText])];
            if (notices.length) run(db,`INSERT INTO touchpoints(merchant_id, at, channel, "trigger", proactive, counts_toward_cap, outcome, summary, follow_up, incident_id)
              SELECT json_extract(value, '$[0]'), ?, json_extract(value, '$[1]'), 'incident', 0, 0, 'sent', json_extract(value, '$[2]'), 0, ? FROM json_each(?) ORDER BY key`,at,id,JSON.stringify(notices));
            if (calls.length) {
              const reason=`Gọi báo sự cố: ${inc.title}`.slice(0,300);
              // anh Tân's phone rings LIVE_RING_DELAY_MS after the approval, so the in-app notice lands first; the others are due at once
              run(db,"INSERT INTO schedules(merchant_id, due_at, reason, created_by, created_at, updated_at, purpose) SELECT value, CASE value WHEN ?6 THEN ?7 ELSE ?1 END, ?2, ?3, ?1, ?1, ?4 FROM json_each(?5) ORDER BY key",
                at,reason,PLAN_SCHEDULE_BY,JSON.stringify({source:"plan",trigger:"incident",reason,incidentId:id} satisfies CallPurpose),JSON.stringify(calls),LIVE_DEMO_ID,new Date(Date.parse(at)+LIVE_RING_DELAY_MS).toISOString());
            }
          }});
          event(id,at,b.by,b.action,inc.status,status,b.reason);
          // the numbers actually sent, in the incident log (a "status" event labels itself with its reason, like the seeded steps; the action CHECK allows no new value without a table rebuild)
          event(id,at,PLAN_ACTOR,"status",status,status,dispatchLabel(p.inApp.length,p.speaker.length,calls.length));
          return get(id)!;
        }
        run(db,"UPDATE incidents SET status=?, updated_at=?, version=version+1 WHERE id=?",status,at,id);
        event(id,at,b.by,b.action,inc.status,status,b.reason);
        return get(id)!;
      });
    },
    status(id:string,next:IncidentNextStatus,version:number,by:string):IncidentView {
      return tx(()=>{
        const inc=current(id,version),at=now().toISOString();
        const allowed:readonly IncidentNextStatus[]=(incidentTransitions as Partial<Record<IncidentStatus,IncidentNextStatus[]>>)[inc.status]??[];
        if (!allowed.includes(next)) throw new HttpErr(409,"bad_transition");
        run(db,`UPDATE incidents SET status=?, updated_at=?, version=version+1,
          mitigated_at=CASE WHEN ?='MITIGATED' THEN ? ELSE mitigated_at END,
          resolved_at=CASE WHEN ?='RESOLVED' THEN ? ELSE resolved_at END,
          closed_at=CASE WHEN ?='CLOSED' THEN ? ELSE closed_at END WHERE id=?`,next,at,next,at,next,at,next,at,id);
        event(id,at,by,"status",inc.status,next);
        if (next==="RESOLVED") {
          // its still-pending incident calls (a retry, the live ring) end here: a pending schedule holds the merchant out of the next incident's call plan
          run(db,"UPDATE schedules SET status='cancelled', note='Sự cố đã xử lý xong', updated_at=? WHERE status='pending' AND json_extract(purpose,'$.trigger')='incident' AND json_extract(purpose,'$.incidentId')=?",at,id);
          // Điều phối, rule path: every merchant an answered call told about this incident gets a "fixed" call now (anh Tân: LIVE_RING_DELAY_MS later, like the approval ring);
          // the others got the notice only and hear of the fix through the recovery route (journey.ts), no automatic call
          const reached=rows<{m:string}>(db,"SELECT DISTINCT merchant_id AS m FROM touchpoints WHERE incident_id = ? AND channel = 'ai_call' AND coalesce(outcome, '') != 'no_answer'",id).map(r=>r.m);
          const reason="Báo sự cố đã khắc phục";
          for (const m of reached) dispatchSignal({type:"recovery",merchantId:m},{rule:()=>run(db,"INSERT INTO schedules(merchant_id, due_at, reason, created_by, created_at, updated_at, purpose) VALUES(?,?,?,?,?,?,?)",
            m,isLiveDemo(m)?new Date(Date.parse(at)+LIVE_RING_DELAY_MS).toISOString():at,reason,PLAN_SCHEDULE_BY,at,at,JSON.stringify({source:"plan",trigger:"recovery",reason,incidentId:id} satisfies CallPurpose))});
          if (reached.length) event(id,at,PLAN_ACTOR,"status",next,next,`Điều phối xếp ${reached.length} cuộc gọi báo đã khắc phục`);
        }
        return get(id)!;
      });
    },
  };
}
export type IncidentsRepo=ReturnType<typeof incidentsRepo>;
