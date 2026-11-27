import {describe,expect,it} from 'vitest';
import {freshPending} from './api';
import {label} from '../lib/labels';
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
