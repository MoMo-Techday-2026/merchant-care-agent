import { expect, it } from 'vitest';
import type { IncidentCatalog, MerchantRow } from '@mca/shared';
import { scopePreview } from './scopePreview';

const m = (id: string, province: string, models: string[] = ['Y6W']) => ({ id, storeName: id, province, area: '', models, providers: [] });
const catalog = { merchants: [m('a', 'Hà Nội'), m('b', 'Hà Nội', []), m('c', 'Hà Nội'), m('d', 'Hà Nội'), m('e', 'TP.HCM')] } as unknown as IncidentCatalog;
const row = (id: string, group: string, lean: string | null = null, flags: string[] = []) => ({ id, group, lean, flags }) as unknown as MerchantRow;

it('approval preview: merchants in scope, AI calls for B (any lean) and C, in-app for A and do-not-call, speaker only where a device exists', () => {
  const p = scopePreview(catalog, { provinces: ['Hà Nội'] }, [row('a', 'A'), row('b', 'B', 'A'), row('c', 'C'), row('d', 'B', 'C', ['DO_NOT_CALL']), row('e', 'C')]);
  expect(p.merchants.map(x => x.id)).toEqual(['a', 'b', 'c', 'd']);
  expect([p.aiCall, p.inApp, p.speaker]).toEqual([2, 2, 3]);
});
