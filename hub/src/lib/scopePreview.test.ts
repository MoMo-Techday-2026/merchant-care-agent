import { expect, it } from 'vitest';
import type { IncidentCatalog } from '@mca/shared';
import { scopePreview } from './scopePreview';

const m = (id: string, province: string, models: string[] = ['Y6W']) => ({ id, storeName: id, province, area: '', models, providers: [] });
const catalog = { merchants: [m('a', 'Hà Nội'), m('b', 'Hà Nội', []), m('c', 'Hà Nội'), m('d', 'Hà Nội'), m('e', 'TP.HCM')] } as unknown as IncidentCatalog;

it('approval preview: the merchants in scope (channels come from the server plan)', () => {
  expect(scopePreview(catalog, { provinces: ['Hà Nội'] }).merchants.map(x => x.id)).toEqual(['a', 'b', 'c', 'd']);
  expect(scopePreview(catalog, { merchantIds: ['e', 'a'] }).merchants.map(x => x.id)).toEqual(['a', 'e']);
});
