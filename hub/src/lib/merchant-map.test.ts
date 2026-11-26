import {describe,it,expect} from 'vitest';
import {db,transactionsFor} from '../mocks/db';
import {ANCHOR,now} from './format';
import {careFor} from './care';
import {merchantGroups,merchantTimeline} from './merchant-map';
import {transactionObservations,appObservations,inMapWindow} from './merchant-activity';
const merchant=(n:number)=>db.merchants[n-1];
const get=(n:number,days=90)=>merchantGroups(merchant(n),db,'OPS_TEAM',days,ANCHOR);

describe('Detailed merchant graph evidence',()=>{
 it('retains eight groups, unique node IDs and valid in-window links for every merchant',()=>{
  for(const m of db.merchants)for(const days of [30,90]){
   const groups=merchantGroups(m,db,'OPS_TEAM',days,ANCHOR),records=groups.flatMap(g=>g.records),ids=new Set(records.map(r=>r.id));
   expect(groups.map(g=>g.id)).toEqual(['profile','devices','transactions','app','self','support','errors','care']);
   expect(records.filter((r,index)=>records.findIndex(v=>v.id===r.id)!==index).map(r=>[r.id,r.source]),`${m.id}/${days}: duplicate IDs`).toEqual([]);
   expect(records.length).toBeLessThanOrEqual(1000);
   expect(groups.every(g=>g.count===g.records.length)).toBe(true);
   expect(records.every(r=>r.branch&&r.label&&r.detail)).toBe(true);
   expect(records.every(r=>!r.at||r.recordType==='SNAPSHOT'||inMapWindow(r.at,days,ANCHOR))).toBe(true);
   expect(records.every(r=>(r.relatedIds||[]).every(id=>ids.has(id)&&id!==r.id))).toBe(true);
  }
 });
 it('builds hundreds of observations without changing scored app events or 29 merchant care classifications',()=>{
  const evidenceBefore=db.merchants.map(m=>JSON.stringify(m.careData)),classesBefore=db.merchants.map(m=>careFor(m,db,ANCHOR));
  for(const n of [2,3,4,14,29])expect(get(n,30).flatMap(g=>g.records).length).toBeGreaterThan(150);
  for(const n of [2,3,4,14,29])expect(get(n,90).flatMap(g=>g.records).length).toBeGreaterThan(450);
  expect(db.merchants.map(m=>JSON.stringify(m.careData))).toEqual(evidenceBefore);
  expect(db.merchants.map(m=>careFor(m,db,ANCHOR))).toEqual(classesBefore);
  expect(careFor(merchant(3),db,ANCHOR).appDays).toBe(2);
 });
 it('reconciles daily totals, time buckets and payment samples plus residual to the source ledger',()=>{
  for(const m of db.merchants)for(const days of [30,90])for(const at of [ANCHOR,new Date(ANCHOR.getTime()+22*3600000)]){
   const rows=transactionsFor(m),records=transactionObservations(m,rows,days,at),total=records.find(r=>r.recordType==='TOTAL'),daily=records.filter(r=>r.recordType==='DAY');
   if(!total){expect(daily).toHaveLength(0);continue;}
   expect(total.transactionCount).toBe(daily.reduce((s,d)=>s+d.transactionCount!,0));expect(total.amount).toBe(daily.reduce((s,d)=>s+d.amount!,0));
   expect(records.filter(r=>r.recordType==='PERIOD').reduce((s,r)=>s+r.amount!,0)).toBe(total.amount);
   for(const d of daily){const source=rows.find(r=>r.date===d.at)!;expect([d.transactionCount,d.amount]).toEqual([source.count,source.amount]);
    for(const types of [['BUCKET'],['PAYMENT','REMAINDER']]){const children=records.filter(r=>types.includes(r.recordType||'')&&r.relatedIds?.includes(d.id));expect(children.reduce((s,c)=>s+c.transactionCount!,0)).toBe(d.transactionCount);expect(children.reduce((s,c)=>s+c.amount!,0)).toBe(d.amount);}
   }
  }
 });
 it('shows an honest empty payment branch for onboarding and stops payments after churn or dormant inactivity',()=>{
  for(const n of [1,7,8,9])expect(get(n).find(g=>g.id==='transactions')!.records.some(r=>r.recordType==='PAYMENT')).toBe(false);
  const churned=merchant(5),churnRecords=get(5).find(g=>g.id==='transactions')!.records.filter(r=>r.recordType==='PAYMENT');expect(churnRecords.every(r=>r.at!<churned.milestones.churnedAt!)).toBe(true);
  const dormant=merchant(15);expect(merchantGroups(dormant,db,'OPS_TEAM',7,ANCHOR).find(g=>g.id==='transactions')!.records.some(r=>r.recordType==='PAYMENT')).toBe(false);
 });
 it('keeps positive transaction details within the period and after account opening / first transaction',()=>{
  for(const m of db.merchants)for(const days of [30,90]){const records=transactionObservations(m,transactionsFor(m),days,ANCHOR),first=m.milestones.firstTxnAt;
   for(const r of records.filter(r=>r.transactionCount&&['BUCKET','PAYMENT','REMAINDER'].includes(r.recordType||''))){expect(r.at!>=first!,`${m.id} ${r.id} precedes first transaction`).toBe(true);expect(r.at!>=(m.accountOpenedAt||m.milestones.orderedAt)).toBe(true);expect(inMapWindow(r.at,days,ANCHOR)).toBe(true);}
  }
 });
 it('keeps app detail observations tied to original event IDs and does not create additional app-open evidence',()=>{
  const m=merchant(3),events=m.careData!.events,records=appObservations(events,30,ANCHOR),canonical=records.filter(r=>r.source==='In-app'),details=records.filter(r=>r.source==='Chi tiết in-app');
  expect(canonical).toHaveLength(events.filter(e=>inMapWindow(e.at,30,ANCHOR)).length);expect(details).toHaveLength(canonical.length*4);
  expect(details.every(r=>r.relatedIds?.length===1&&canonical.some(p=>p.id===r.relatedIds![0]))).toBe(true);
  expect(details.every(r=>r.detail.includes('không tạo thêm lượt mở app'))).toBe(true);
  const all=get(3).flatMap(g=>g.records),selfIds=get(14).find(g=>g.id==='self')!.records.map(r=>r.id);expect(selfIds.every(id=>id.startsWith('SELF-'))).toBe(true);
  expect(all.filter(r=>r.source==='CS').every(r=>r.callId===undefined)).toBe(true);
 });
 it('retains the May unresolved chain with real incident/error/ticket/CS identities',()=>{
  const records=get(3,30).flatMap(g=>g.records),ticket=records.find(r=>r.id==='TCK-118')!,error=records.find(r=>r.id==='ERR-3-1')!,incident=merchant(3).careData!.tickets[0].incidentId!;
  expect(error.relatedIds).toContain(ticket.id);expect(error.relatedIds).toContain(incident);expect(ticket.relatedIds).toContain(error.id);
  expect(records.filter(r=>r.source==='CS'&&r.relatedIds?.includes(ticket.id))).toHaveLength(3);
  expect(get(3,30).find(g=>g.id==='support')!.records.filter(r=>r.state==='error')).toHaveLength(4);
 });
 it.each(['OPS_TEAM','TELESALE','FIELD_SALE'])('masks all enriched record details for %s',role=>{
  const m=merchant(3),records=merchantGroups(m,db,role,90,ANCHOR),text=JSON.stringify(records);expect(text).not.toContain(m.phoneFull);expect(text).not.toContain(m.address);expect(text).toContain('••••');
 });
 it('adds payments and app-detail observations to the merged journey',()=>{const timeline=merchantTimeline(merchant(3),db);expect(timeline.some(r=>r.recordType==='PAYMENT')).toBe(true);expect(timeline.some(r=>r.source==='Chi tiết in-app')).toBe(true);expect(new Set(timeline.map(r=>r.id)).size).toBe(timeline.length);expect(timeline.every(r=>r.recordType!=='SNAPSHOT'&&inMapWindow(r.at,90,now()))).toBe(true);});
});
