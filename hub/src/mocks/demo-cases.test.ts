import {describe,it,expect} from 'vitest';
import {db,transactionsFor} from './db';
import {mockTick} from '../services/api';

describe('Focused demonstration data',()=>{
 it('contains only the five supplied project participants',()=>{
  expect(db.users.map(u=>[u.name,u.email,u.department,u.jobTitle])).toEqual([
   ['HUỲNH HỮU LỘC','loc.huynh@mservice.com.vn','Payment Services','Product & Growth Executive'],
   ['LÊ VĂN THỂ','the.le@mservice.com.vn','ITC - AI & Big Data','AI Research Engineer'],
   ['NGUYỄN CHÍ PHONG','phong.nguyen16@mservice.com.vn','Payment Services','Team Leader - Sales Force Effectiveness'],
   ['PHẠM MINH TIẾN','tien.pham7@mservice.com.vn','ITC - AI & Data','Machine Learning Engineer II'],
   ['TRẦN ĐỨC ANH','anh.tran23@mservice.com.vn','Payment Services','Senior - Product & Growth Executive'],
  ]);
 });
 it('retains 29 unique merchant cases across all lifecycle stages and regions',()=>{
  expect(db.merchants).toHaveLength(29);expect(new Set(db.merchants.map(m=>m.id)).size).toBe(29);
  expect(new Set(db.merchants.map(m=>m.stage)).size).toBe(8);expect(new Set(db.merchants.map(m=>m.province)).size).toBe(3);
 });
 it('has no orphan merchant, employee, device or call references',()=>{
  const ms=new Set(db.merchants.map(m=>m.id)),us=new Set(db.users.map(u=>u.id)),vs=new Set(db.devices.map(v=>v.id)),cs=new Set(db.calls.map(c=>c.id));
  for(const m of db.merchants){expect(us.has(m.ownerUserId!)).toBe(true);expect(m.deviceIds.every(id=>vs.has(id))).toBe(true);}
  for(const v of db.devices)expect(ms.has(v.merchantId)).toBe(true);
  for(const c of db.calls){expect(ms.has(c.merchantId)).toBe(true);expect(c.agentContextSnapshot.devices.every(v=>v.merchantId===c.merchantId&&vs.has(v.id))).toBe(true);}
  for(const t of db.tasks){expect(ms.has(t.merchantId)).toBe(true);expect(us.has(t.assigneeId!)).toBe(true);if(t.sourceCallId){expect(cs.has(t.sourceCallId)).toBe(true);expect(db.calls.find(c=>c.id===t.sourceCallId)?.merchantId).toBe(t.merchantId);}}
  for(const t of db.touchpoints){expect(ms.has(t.merchantId)).toBe(true);if(t.callId)expect(cs.has(t.callId)).toBe(true);}
  for(const d of db.decisions)expect(ms.has(d.merchantId)).toBe(true);
  for(const a of db.actions){expect(ms.has(a.merchantId)).toBe(true);if(a.callId)expect(db.calls.find(c=>c.id===a.callId)?.merchantId).toBe(a.merchantId);}
 });
 it('keeps incident progress bounded by the smaller audience',()=>{
  for(const i of db.incidents){const n=i.affectedMerchantIds.length;expect(n).toBeGreaterThan(0);expect(n).toBeLessThanOrEqual(29);for(const v of Object.values(i.progress.notify)){expect(v).toBeGreaterThanOrEqual(0);expect(v).toBeLessThanOrEqual(n);}expect(i.progress.notify.connected).toBeLessThanOrEqual(i.progress.notify.called);expect(i.affectedMerchantIds.every(id=>db.merchants.some(m=>m.id===id))).toBe(true);}
 });
 it('keeps proactive care away from holdout and calls away from the DNC case',()=>{
  const holdout=new Set(db.merchants.filter(m=>m.flags.includes('HOLDOUT')).map(m=>m.id)),dnc=new Set(db.merchants.filter(m=>m.flags.includes('DO_NOT_CALL')).map(m=>m.id));
  expect(db.touchpoints.some(t=>holdout.has(t.merchantId)&&t.proactive)).toBe(false);expect(db.calls.some(c=>dnc.has(c.merchantId))).toBe(false);
 });
 it('links action confirmation quotes to the actual transcript timestamp',()=>{for(const a of db.actions){if(!a.callId||!a.confirmation)continue;const line=db.calls.find(c=>c.id===a.callId)?.transcript.find(t=>t.t===a.confirmation!.t);expect(line?.text).toBe(a.confirmation.quote);expect(line?.tags).toContain('CONFIRMATION');}});
 it('keeps transaction summaries consistent with lifecycle and the detail chart',()=>{for(const m of db.merchants){const series=transactionsFor(m);expect(m.stats.txn7d).toBe(series.slice(-7).reduce((n,t)=>n+t.count,0));if(!m.milestones.firstTxnAt)expect(series.every(t=>t.count===0)).toBe(true);if(m.milestones.churnedAt)expect(series.filter(t=>t.date>=m.milestones.churnedAt!).every(t=>t.count===0)).toBe(true);}});
 it('keeps confirmed, failed and unconfirmed execution cases',()=>{expect(db.actions.some(a=>a.status==='NOTIFIED')).toBe(true);expect(db.actions.some(a=>a.status==='FAILED'&&a.confirmation)).toBe(true);expect(db.actions.some(a=>a.status==='DETECTED'&&!a.confirmation)).toBe(true);});
 it('continues the live feed with a merchant set smaller than 2,000',async()=>{for(let n=0;n<4;n++)await mockTick();expect(db.feed.every(f=>f.text.length>0)).toBe(true);});
});
