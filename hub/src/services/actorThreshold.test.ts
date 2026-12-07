import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { ThresholdView, User } from '@mca/shared';
import { createDataApp } from '../../../services/data/src/app.js';
import { openDb, type Db } from '../../../services/data/src/db.js';
import { CALIBRATION_IDS } from '../../../services/data/seed/heroes.js';
import { get } from './http';
import { actorOf, approveThreshold, overrideCareType } from './api';

// Ngưỡng duyệt nhóm with real user names read through the Hub (see actorWrites.test.ts): Ops' explicit group pick must count as a
// label and make the 70% → 65% proposal, and the Admin's approval must pass the server's WHERE name = ? role check.
vi.hoisted(() => {
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => (k === 'mca.code' ? 'x' : null), setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('window', { dispatchEvent: () => true });
});

let db: Db, server: Server;
const work: Promise<unknown>[] = [], realFetch = globalThis.fetch;
beforeAll(async () => {
  db = openDb(':memory:', () => new Date('2026-12-09T03:00:00Z'));
  server = createDataApp({ db, accessCode: 'x', internalToken: 't', dailyCap: 10_000, perMinute: 10_000, waitUntil: p => { work.push(p); }, threshold: { trigger: true } }).listen(0);
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.stubGlobal('fetch', (path: string, init?: RequestInit) => realFetch(base + path, init));
});
afterAll(() => { vi.unstubAllGlobals(); server?.close(); });

it('Ops chốt nhóm bằng tên thật → có đề xuất 70% → 65%; Admin duyệt bằng tên thật → ngưỡng 65%', async () => {
  const items = (await get<{ items: User[] }>('/api/v1/users')).items, ops = actorOf(items, 'OPS_TEAM'), admin = actorOf(items, 'ADMIN');
  expect([ops, admin]).not.toContain('OPS_TEAM');
  await overrideCareType(CALIBRATION_IDS[0], 'B', 'Đồng ý nhóm AI đề xuất', ops, true);
  await Promise.all(work.splice(0));
  const v = await get<ThresholdView>('/api/v1/threshold');
  expect(v.pending).toMatchObject({ from: 0.7, to: 0.65 });
  const after = await approveThreshold(v.pending!.id, admin);
  expect([after.current, after.pending]).toEqual([0.65, null]);
});
