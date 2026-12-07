import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { HandoffRow, RuleConfig, SettingsView, SpeakerConfigView, User } from '@mca/shared';
import { createDataApp } from '../../../services/data/src/app.js';
import { openDb, type Db } from '../../../services/data/src/db.js';
import { get } from './http';
import { acceptHandoff, actorOf, completeHandoff, saveSettings, saveSpeakerConfig } from './api';

// Role-gated writes sent the way the Hub sends them: the user list read through the Hub's own HTTP client (services/http.ts),
// the actor picked by useActor's rule (actorOf), then each write through services/api.ts to the real data service.
// The server finds the role with WHERE name = ? on the stored name ("VŨ THANH HÀ"); a client that reformats names
// when it reads them (e.g. a JSON reviver turning them into "Vũ Thanh Hà") makes every one of these writes 403.
vi.hoisted(() => { // before the imports above run: http.ts reads the access code from sessionStorage
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => (k === 'mca.code' ? 'x' : null), setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('window', { dispatchEvent: () => true });
});

let db: Db, server: Server;
const realFetch = globalThis.fetch;
beforeAll(async () => {
  db = openDb(':memory:', () => new Date('2026-12-09T03:00:00Z')); // 10:00 VN, inside the call window
  server = createDataApp({ db, accessCode: 'x', internalToken: 't', dailyCap: 10_000, perMinute: 10_000 }).listen(0);
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.stubGlobal('fetch', (path: string, init?: RequestInit) => realFetch(base + path, init));
});
afterAll(() => { vi.unstubAllGlobals(); server?.close(); });

const users = async () => (await get<{ items: User[] }>('/api/v1/users')).items;

describe('ghi theo vai trò với tên người dùng thật lấy từ /users', () => {
  it('tên người đi qua Hub đúng như lưu, không phải mã vai trò', async () => {
    const items = await users(), stored = db.raw.prepare('SELECT name FROM users WHERE active = 1').all().map(r => (r as { name: string }).name);
    for (const role of ['ADMIN', 'OPS_TEAM', 'TELESALE', 'FIELD_SALE'] as const) {
      const name = actorOf(items, role);
      expect(name).not.toBe(role); // a real person, so the server has to look the name up
      expect(stored).toContain(name);
    }
  });

  it('Ops, CS và Sale/FO nhận ca rồi đóng ca; Admin lưu Cấu hình chung và Loa thông báo', async () => {
    const items = await users();
    const as = (role: User['role']) => actorOf(items, role);
    for (const [to, role] of [['CS_PAYMENT', 'OPS_TEAM'], ['TELESALE', 'TELESALE'], ['FO', 'FIELD_SALE']] as const) {
      const h = db.repos.handoffs.add({ merchantId: 'M-H00002', callId: undefined, to, reason: 'Cần người gọi lại', summary: 'Chị hỏi khoản tiền chưa về' });
      const taken: HandoffRow = await acceptHandoff(h.id, as(role));
      expect(taken.takenBy).toBe(as(role));
      expect((await completeHandoff(h.id, as(role), 'Đã gọi lại chị', 'merchant_guided')).doneAt).toEqual(expect.any(String));
    }

    const s = await get<SettingsView>('/api/v1/settings');
    const rules: RuleConfig = { ...s.rules, maxCallMinutes: s.rules.maxCallMinutes + 1 };
    expect((await saveSettings(rules, 'Tăng thời lượng tối đa', as('ADMIN'), s.updatedAt)).updatedBy).toBe(as('ADMIN'));

    const sp = await get<SpeakerConfigView>('/api/v1/noti/speaker');
    const saved = await saveSpeakerConfig(sp.messages.map(m => ({ key: m.key, selected: m.selected })), 'Giữ nguyên thứ tự', as('ADMIN'));
    expect(saved.updatedBy).toBe(as('ADMIN'));
  });
});
