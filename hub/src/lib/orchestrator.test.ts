import {describe,it,expect} from 'vitest';
import {decide,defaultRules} from './orchestrator';
import {db} from '../mocks/db';
import {bandOf,levelOf,segmentOf,computeTrust} from './scoring';
import {can,roleList,moduleOf} from './permissions';
import type {Merchant,Settings,TriggerType,Role} from '../types/domain';
const at=(time='14:30')=>new Date(`2026-11-25T${time}:00+07:00`);
const merchant=():Merchant=>{const m=structuredClone(db.merchants[3]);m.flags=[];m.careOverride={type:'B',reason:'Guardrail test isolates AI call channel',by:'unit',at:at().toISOString()};m.contactPreference.doNotCall=false;m.contactPreference.preferredWindow=undefined;m.stats.proactiveCallsLast7d=0;m.churnRisk.score=18;m.churnRisk.level='LOW';m.segment='LOYAL';return m;};
const settings=()=>structuredClone(db.settings);
describe('Routing priority R1–R10',()=>{
 it('R1 respects DNC even during an incident',()=>{const m=merchant();m.flags=['DO_NOT_CALL'];const d=decide(m,'INCIDENT_STARTED',defaultRules,settings(),at());expect(d.matchedRuleId).toBe('R1');expect(d.channel).toBe('INAPP');expect(d.extraChannels).not.toContain('AI_CALL');});
 it('R2 holds out proactive care',()=>{const m=merchant();m.flags=['HOLDOUT'];const d=decide(m,'CHECKIN_DUE',defaultRules,settings(),at());expect(d.matchedRuleId).toBe('R2');expect(d.status).toBe('CANCELLED');});
 it('R3 sends incident notice to holdout via approved channels',()=>{const m=merchant();m.flags=['HOLDOUT'];const d=decide(m,'INCIDENT_STARTED',defaultRules,settings(),at());expect(d.matchedRuleId).toBe('R3');expect(d.channel).toBe('AI_CALL');expect(d.extraChannels).toEqual(['SOUNDBOX','INAPP']);expect(d.status).not.toBe('CANCELLED');expect(d.guardrailsApplied).not.toContain('FREQUENCY_CAP');});
 it('R4 escalates explicit churn intent to Telesale P1',()=>{const m=merchant();m.churnRisk.score=81;m.flags=['CHURN_INTENT'];const d=decide(m,'CHECKIN_DUE',defaultRules,settings(),at());expect(d.matchedRuleId).toBe('R4');expect(d.channel).toBe('TELESALE');expect(d.priority).toBe('P1');});
 it('R4 matches high-value open complaint and requires review',()=>{const m=merchant();m.flags=['HIGH_VALUE','OPEN_COMPLAINT'];m.segment='RESCUE';m.churnRisk.score=60;const d=decide(m,'CHECKIN_DUE',defaultRules,settings(),at());expect(d.matchedRuleId).toBe('R4');expect(d.status).toBe('NEEDS_REVIEW');});
 it.each(['humanRequested','negativeSentiment','moneyComplaint'] as const)('R5 responds to %s',key=>{const d=decide(merchant(),'CHECKIN_DUE',defaultRules,settings(),at(),{[key]:true});expect(d.matchedRuleId).toBe('R5');expect(d.channel).toBe('TELESALE');});
 it('R6 sends hardware issues to FIELD',()=>{const d=decide(merchant(),'DEVICE_OFFLINE',defaultRules,settings(),at(),{hardwareIssue:true});expect(d.matchedRuleId).toBe('R6');expect(d.channel).toBe('FIELD');});
 it('R6 sends unreachable high-value merchants to FIELD',()=>{const m=merchant();m.flags=['HIGH_VALUE'];const d=decide(m,'CHECKIN_DUE',defaultRules,settings(),at(),{failedAttempts:3});expect(d.matchedRuleId).toBe('R6');expect(d.channel).toBe('FIELD');});
 it('R7 escalates two consecutive failed onboarding goals',()=>{const d=decide(merchant(),'DELIVERED_UNMAPPED',defaultRules,settings(),at(),{consecutiveGoalFailures:2});expect(d.matchedRuleId).toBe('R7');expect(d.priority).toBe('P2');});
 it('R9 maps trigger to onboarding playbook',()=>{const d=decide(merchant(),'MAPPED_NO_TXN',defaultRules,settings(),at());expect(d.matchedRuleId).toBe('R9');expect(d.playbook).toBe('ONB_NO_TXN');});
 it('switching a rule off affects simulation',()=>{const rules=structuredClone(defaultRules);rules.find(r=>r.id==='R4')!.enabled=false;const m=merchant();m.churnRisk.score=90;expect(decide(m,'CHURN_SIGNAL',rules,settings(),at()).matchedRuleId).toBe('R9');});
 it('changing rule order affects the first matching outcome',()=>{const rules=structuredClone(defaultRules);rules.find(r=>r.id==='R6')!.priority=0;const m=merchant();m.churnRisk.score=90;expect(decide(m,'DEVICE_OFFLINE',rules,settings(),at(),{hardwareIssue:true}).matchedRuleId).toBe('R6');});
});
describe('Guardrails',()=>{
 it('caps proactive calls at 2 / 7 days',()=>{const m=merchant();m.stats.proactiveCallsLast7d=2;expect(decide(m,'CHECKIN_DUE',defaultRules,settings(),at()).status).toBe('CANCELLED');});
 it('caps proactive calls at 4 / 30 days',()=>expect(decide(merchant(),'CHECKIN_DUE',defaultRules,settings(),at(),{calls30d:4}).status).toBe('CANCELLED'));
 it('incident is not blocked by call-frequency cap',()=>{const m=merchant();m.stats.proactiveCallsLast7d=3;expect(decide(m,'INCIDENT_STARTED',defaultRules,settings(),at(),{calls30d:6}).guardrailsApplied).not.toContain('FREQUENCY_CAP');});
 it('shifts night calls to 08:00 Vietnam next day',()=>{const d=decide(merchant(),'CHECKIN_DUE',defaultRules,settings(),at('22:00'));expect(d.scheduledAt).toBe(new Date('2026-11-26T08:00:00+07:00').toISOString());expect(d.guardrailsApplied).toContain('QUIET_HOURS_SHIFTED');});
 it('shifts early calls to 08:00 same day',()=>expect(decide(merchant(),'CHECKIN_DUE',defaultRules,settings(),at('06:00')).scheduledAt).toBe(at('08:00').toISOString()));
 it('avoids F&B lunch peak',()=>{const m=merchant();m.industry='FNB';const d=decide(m,'CHECKIN_DUE',defaultRules,settings(),at('11:00'));expect(d.scheduledAt).toBe(at('13:00').toISOString());expect(d.guardrailsApplied).toContain('PEAK_HOURS_FNB');});
 it('honors preferred contact window',()=>{const m=merchant();m.contactPreference.preferredWindow={from:'14:00',to:'16:00'};expect(decide(m,'CHECKIN_DUE',defaultRules,settings(),at('09:00')).scheduledAt).toBe(at('14:00').toISOString());});
 it('requires review for a preference that conflicts with quiet hours',()=>{const m=merchant();m.contactPreference.preferredWindow={from:'22:00',to:'23:00'};const d=decide(m,'CHECKIN_DUE',defaultRules,settings(),at());expect(d.status).toBe('NEEDS_REVIEW');expect(d.guardrailsApplied).toContain('PREFERENCE_CONFLICT');expect(new Date(new Date(d.scheduledAt).getTime()+7*3600000).getUTCHours()).toBeLessThan(21);});
 it('enforces 2h retry gap',()=>{const d=decide(merchant(),'CHECKIN_DUE',defaultRules,settings(),at(),{lastAttemptAt:at('14:00').toISOString()});expect(d.scheduledAt).toBe(at('16:00').toISOString());});
 it('stops after 3 attempts',()=>expect(decide(merchant(),'CHECKIN_DUE',defaultRules,settings(),at(),{failedAttempts:3}).status).toBe('CANCELLED'));
 it('low confidence needs review',()=>expect(decide(merchant(),'CHECKIN_DUE',defaultRules,settings(),at(),{confidence:0.55}).status).toBe('NEEDS_REVIEW'));
 it('capacity full needs review',()=>expect(decide(merchant(),'CHECKIN_DUE',defaultRules,settings(),at(),{capacity:{AI_CALL:0}}).status).toBe('NEEDS_REVIEW'));
 it('DNC contact preference wins even if R1 is off',()=>{const m=merchant();m.contactPreference.doNotCall=true;const rules=structuredClone(defaultRules);rules[0].enabled=false;expect(decide(m,'CHECKIN_DUE',rules,settings(),at()).channel).toBe('INAPP');});
 it('holdout still blocks after DNC rule matches first',()=>{const m=merchant();m.flags=['HOLDOUT','DO_NOT_CALL'];expect(decide(m,'CHECKIN_DUE',defaultRules,settings(),at()).status).toBe('CANCELLED');});
 it('has no mutations to input objects',()=>{const m=merchant(),s=settings(),rules=structuredClone(defaultRules),before=JSON.stringify([m,s,rules]);decide(m,'CHECKIN_DUE',rules,s,at());expect(JSON.stringify([m,s,rules])).toBe(before);});
});
describe('Scores, data and permissions',()=>{
 it('uses dashboard permissions for legacy report links',()=>{expect(moduleOf('/analytics')).toBe('dashboard');expect(moduleOf('/dashboard')).toBe('dashboard');for(const role of roleList)expect(can(role,moduleOf('/analytics'))).toBe(can(role,'dashboard'));expect(can('TELESALE',moduleOf('/analytics'))).toBe(false);expect(can('FIELD_SALE',moduleOf('/analytics'))).toBe(false);});
 it.each(['CS','OPS_LEAD','INCIDENT_PIC'])('retired role %s has no access',retired=>{expect(can(retired as Role,'merchants','view')).toBe(false);expect(can(retired as Role,'incidents','edit')).toBe(false);});

 it('scores boundary values consistently',()=>{expect([39,40,69,70].map(v=>bandOf(v))).toEqual(['LOW','MEDIUM','MEDIUM','HIGH']);expect([24,25,49,50,74,75].map(v=>levelOf(v))).toEqual(['LOW','MEDIUM','MEDIUM','HIGH','HIGH','CRITICAL']);expect(segmentOf(82,61)).toBe('SILENT_ALARM');expect(computeTrust({careCoverage:20,sentiment:40,incidentExperience:60,usageHealth:80},settings().trustWeights)).toBe(50);});
 it('keeps exact seed counts and demo IDs',()=>{expect(db.merchants).toHaveLength(29);expect(db.devices).toHaveLength(32);expect(db.calls).toHaveLength(93);expect(db.incidents).toHaveLength(5);expect(db.decisions.some(d=>d.status==='NEEDS_REVIEW')).toBe(true);expect(db.tasks.filter(t=>t.queue==='TELESALE'&&t.status!=='DONE').length).toBeGreaterThanOrEqual(4);expect(db.tasks.filter(t=>t.queue==='FIELD'&&t.status!=='DONE')).toHaveLength(2);expect(db.calls.find(c=>c.id==='CALL-88213')?.merchantId).toBe('M-000003');});
 it('keeps holdout free of proactive care',()=>{const held=new Set(db.merchants.filter(m=>m.flags.includes('HOLDOUT')).map(m=>m.id));expect(db.touchpoints.filter(t=>held.has(t.merchantId)&&t.proactive)).toHaveLength(0);});
 it('enforces role action rights rather than menu visibility only',()=>{expect(can('OPS_TEAM','incidents','edit')).toBe(true);expect(can('OPS_TEAM','orchestrator','edit')).toBe(true);expect(can('TELESALE','telesale','edit')).toBe(true);expect(can('FIELD_SALE','ai-calls')).toBe(false);expect(can('OPS_TEAM','merchants','edit')).toBe(true);expect(can('ADMIN','merchants','edit')).toBe(false);expect(can('ADMIN','settings','edit')).toBe(true);});
});
