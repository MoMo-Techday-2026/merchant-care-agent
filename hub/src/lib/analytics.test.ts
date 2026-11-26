import {describe,it,expect} from 'vitest';
import {db} from '../mocks/db';
import {ANCHOR} from './format';
import {cohorts,studyPopulation,trustAroundIncident,incidentImpacts,careCoverage,isCareContact,callMetrics,channelStats,taskQueue,nextDecision,capacityFor,notableQuotes} from './analytics';
import {normalizeTaskResult,taskResultErrors,type TaskResultDraft} from './task-result';

describe('Pitch data is coherent across the dashboard and reports',()=>{
 it('uses equal no-care and holdout baselines with explicit denominators',()=>{
  const groups=cohorts(db);expect(groups.map(g=>[g.name,g.n,g.churned,g.rate])).toEqual([['0 lần',9,1,11.1],['1 lần',3,0,0],['≥2 lần',3,0,0],['Holdout',9,1,11.1]]);
  for(const window of [30,60]){const rows=studyPopulation(db,window);expect(rows).toHaveLength(24);expect(new Set(rows.map(r=>r.outcome.merchantId)).size).toBe(rows.length);expect(rows.every(r=>ANCHOR.getTime()-new Date(r.incident.startedAt).getTime()>=window*86400000)).toBe(true);}
 });
 it('records a small notified Trust drop and a larger unnotified drop',()=>{
  const inc=db.incidents.find(i=>i.merchantOutcomes)!;const outcomes=incidentImpacts(db,inc);
  expect(outcomes.every(o=>o.notifiedBefore?[2,3].includes(o.trustBefore-o.trustAfter):o.trustBefore-o.trustAfter===10)).toBe(true);
  const curve=trustAroundIncident(db);expect(curve[1].cared!-curve[2].cared!).toBeLessThan(curve[1].uncared!-curve[2].uncared!);
  expect(curve.flatMap(p=>[p.cared,p.uncared]).every(v=>v!==null&&v>=0&&v<=100)).toBe(true);
 });
 it('calculates coverage from successful unique eligible merchants, not all records',()=>{
  const result=careCoverage(db,30,ANCHOR);expect(result.rate).toBeGreaterThan(60);expect(result.rate).toBeLessThan(70);expect(result.previousCount).toBe(8);expect(result.delta).toBeGreaterThan(0);
  expect(result.count).toBe(result.merchantIds.size);expect(result.rate).toBeCloseTo(result.count/result.eligible*100);
  expect([...result.merchantIds].every(id=>{const m=db.merchants.find(m=>m.id===id)!;return !m.flags.includes('HOLDOUT')&&m.stage!=='CHURNED';})).toBe(true);
  const sample=db.touchpoints[0];for(const outcome of ['NO_ANSWER','BUSY','FAILED'] as const)expect(isCareContact({...sample,proactive:true,outcome})).toBe(false);
  expect(isCareContact({...sample,proactive:true,type:'INCIDENT_NOTICE',outcome:'OPENED'})).toBe(false);
 });
 it('links each AI escalation to exactly one owning team',()=>{
  const calls=db.calls.filter(c=>c.channel==='AI_CALL'),metrics=callMetrics(calls),tasks=db.tasks.filter(t=>t.queue==='TELESALE');
  expect(metrics.total).toBe(calls.length);expect(metrics.connectionRate).toBeCloseTo(calls.filter(c=>!['NO_ANSWER','BUSY','WRONG_NUMBER'].includes(c.outcome)).length/calls.length*100);expect(metrics.escalated).toBe(calls.filter(c=>c.outcome==='ESCALATED').length);expect(metrics.escalationRate).toBeCloseTo(metrics.escalated/calls.length*100);
  for(const c of calls.filter(c=>c.outcome==='ESCALATED')){const owners=db.tasks.filter(t=>c.handoffId?t.id===c.handoffId:t.queue==='TELESALE'&&t.sourceCallId===c.id);expect(owners).toHaveLength(1);expect(owners[0].merchantId).toBe(c.merchantId);}
  expect(calls.every(c=>c.transcript.every(t=>t.t<=c.durationSec))).toBe(true);
  expect(metrics.signals).toBe(calls.filter(c=>c.churnSignals.length>0).length);expect(metrics.signals).toBeGreaterThan(0);
  expect(calls.filter(c=>['NO_ANSWER','BUSY'].includes(c.outcome)).every(c=>c.captured.satisfaction===undefined&&c.transcript.length===0)).toBe(true);
 });
 it('shows actual channel outcomes and no fabricated 100% empty-state rates',()=>{
  const channels=channelStats(db);for(const name of ['TELESALE','FIELD']){const c=channels.find(c=>c.channel===name)!;expect(c.connected).toBeGreaterThan(0);expect(c.connected).toBeLessThan(100);expect(c.churnRate).toBeLessThan(100);}
  expect(callMetrics([]).connectionRate).toBeNull();expect(callMetrics([]).escalationRate).toBeNull();
  for(const channel of ['SOUNDBOX','INAPP'])expect(capacityFor(db,channel).used).toBe(db.touchpoints.filter(t=>t.channel===channel&&t.startedAt.slice(0,10)===ANCHOR.toISOString().slice(0,10)&&['PLAYED','OPENED','SENT'].includes(t.outcome||'')).length);
 });
 it('has review decisions and a SLA-sorted queue for the retained cases',()=>{
  expect(db.decisions.some(d=>d.status==='NEEDS_REVIEW')).toBe(true);
  expect(taskQueue(db.tasks,'TELESALE',{priority:'P1'}).length).toBeGreaterThanOrEqual(3);
  const rows=taskQueue(db.tasks,'TELESALE',{assigneeId:'U-4'});expect(rows.length).toBeGreaterThan(0);expect(rows.every(t=>t.status!=='DONE'&&t.assigneeId==='U-4')).toBe(true);expect(rows.map(t=>t.slaDueAt)).toEqual(rows.map(t=>t.slaDueAt).sort());
  expect(db.merchants.every(m=>!nextDecision(db,m)||!['COMPLETED','CANCELLED','OVERRIDDEN'].includes(nextDecision(db,m)!.status))).toBe(true);
 });
 it('uses a churn quote for Trà Sữa Mây, and natural names for stores and owners',()=>{
  const quotes=notableQuotes(db.calls.filter(c=>c.id==='CALL-88213'));expect(quotes.length).toBeGreaterThan(0);expect(quotes[0].text).not.toBe('Ừ em nói đi.');expect(quotes[0].tags).toContain('CHURN_SIGNAL');
  expect(db.merchants.some(m=>/\s\d+$|Demo/.test(m.storeName))).toBe(false);expect(db.users.some(u=>/Demo/.test(u.name))).toBe(false);
 });
});
describe('Task results must be deliberately entered',()=>{
 const blank:TaskResultDraft={reached:'',issues:[],resolved:false,satisfaction:'',churnSignals:[],nextStep:''};
 it('rejects an empty result and a connected call without a rating',()=>{expect(taskResultErrors(blank)).toHaveLength(2);expect(()=>normalizeTaskResult(blank)).toThrow('Chọn');expect(()=>normalizeTaskResult({...blank,reached:'YES',nextStep:'CLOSE'})).toThrow('hài lòng');});
 it('discards satisfaction on an unanswered call and requires a callback time',()=>{expect(normalizeTaskResult({...blank,reached:'NO_ANSWER',nextStep:'CLOSE',satisfaction:4}).satisfaction).toBeUndefined();expect(()=>normalizeTaskResult({...blank,reached:'CALLBACK',nextStep:'BACK_TO_AI'})).toThrow('hẹn');});
});
