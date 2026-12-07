import {describe,expect,it} from 'vitest';
import {activePollMs,freshPending,judgePollMs,LIST_POLL_MS,markLabel,schedulePollMs,SUMMARY_POLL_MS,THRESHOLD_POLL_MS,thresholdCardMounted,thresholdPollMs} from './api';
import {proposal,view} from '../lib/threshold.testkit';
describe('polling budget',()=>{
  it('live board slows down when no call is on the line; schedules slow down in a hidden tab',()=>{
    expect([activePollMs([{}]),activePollMs([]),activePollMs(undefined)]).toEqual([3_000,10_000,10_000]);
    expect([schedulePollMs(true),schedulePollMs(false)]).toEqual([15_000,60_000]);
  });
  it('a visible tab on the AI Call Center page stays under ~90 requests / 2 min (was ~130+)',()=>{
    const per2min=(ms:number)=>120_000/ms;
    const shell=per2min(SUMMARY_POLL_MS)+per2min(LIST_POLL_MS)*2+per2min(schedulePollMs(true))+per2min(THRESHOLD_POLL_MS); // merchants, handoffs, incidents, schedules, review threshold (App)
    const page=per2min(activePollMs([{}]))+per2min(LIST_POLL_MS)*2; // live board, calls, notifications
    expect(shell+page).toBeLessThanOrEqual(90);
  });
});
import {label} from '../lib/labels';
describe('review threshold poll',()=>{
  const created=Date.parse(proposal().createdAt),idle=view({pending:null,impact:null});
  it('60 s in the shell; 2 s for a minute after one\'s own group decision; 2 s while the AI writes the rationale (at most 2 min); 5 s while the card is on screen',()=>{
    expect(thresholdPollMs(idle,created,created)).toBe(60_000);
    markLabel(created);
    expect([thresholdPollMs(idle,created+59_000,created),thresholdPollMs(idle,created+61_000,created)]).toEqual([2_000,60_000]);
    const later=created+61_000,writing=view({pending:proposal({agentStatus:'pending'})});
    expect([thresholdPollMs(writing,later,created+119_000),thresholdPollMs(writing,later,created+121_000),thresholdPollMs(view(),later,created+1_000)]).toEqual([2_000,60_000,60_000]);
    let refetched=0;const unmount=thresholdCardMounted(()=>{refetched++;});
    expect([thresholdPollMs(idle,later,later),refetched]).toEqual([5_000,1]);
    unmount();
    expect(thresholdPollMs(idle,later,later)).toBe(60_000);
  });
});
describe('freshPending',()=>{
  const at='2026-11-28T10:00:00Z',t=new Date(at).getTime();
  it('fast only within 60s of registration',()=>{
    expect(freshPending({status:'pending',createdAt:at},t+30_000)).toBe(true);
    expect(freshPending({status:'pending',createdAt:at},t+61_000)).toBe(false);
    expect(freshPending({status:'done',createdAt:at},t)).toBe(false);
    expect(freshPending(null,t)).toBe(false);
  });
});
describe('outcome labels',()=>{
  it('maps seeded lowercase outcomes',()=>{
    for(const k of ['opened','played','visited','not_met','partial','pending','running','done','failed','skipped','cancelled']) expect(label(k)).not.toBe(k);
  });
});
describe('judgePollMs',()=>{
  const at='2026-11-29T03:00:00Z',t=Date.parse(at),merchant=[{role:'agent' as const,text:'Dạ',at},{role:'merchant' as const,text:'Ừ'}];
  const call={finished:{} as never,judge:null,transcript:merchant};
  it('re-reads every 5 s until the AI score lands, at most a minute after the last line',()=>{
    expect(judgePollMs(call,t+10_000)).toBe(5_000);
    expect(judgePollMs(call,t+61_000)).toBe(false);
    expect(judgePollMs({...call,judge:{} as never},t+10_000)).toBe(false);
    expect(judgePollMs({...call,finished:undefined},t+10_000)).toBe(false);
    expect(judgePollMs({...call,transcript:merchant.slice(0,1)},t+10_000)).toBe(false); // never scored
    expect(judgePollMs(undefined)).toBe(false);
  });
});
