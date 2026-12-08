import type { IncidentCatalog, IncidentInput, IncidentScope } from '@mca/shared';
import { isLiveDemo } from '../lib/livePhone';
import { MAX_CSV_ROWS } from '../lib/merchantCsv';

/** Same as the server's resolve: the live phone's merchant joins any scope that matches someone. */
export function previewMerchants(catalog: IncidentCatalog, scope: IncidentScope) {
  const ids = scope.merchantIds?.length ? new Set(scope.merchantIds) : null; // danh sách CSV tới 5.000 mã
  const hit = catalog.merchants.filter(m =>
    (!scope.provinces?.length || scope.provinces.includes(m.province)) &&
    (!ids || ids.has(m.id)) &&
    (!scope.models?.length || m.models.some(model => scope.models!.includes(model))) &&
    (!scope.providers?.length || m.providers.some(provider => scope.providers!.includes(provider))),
  );
  const live = catalog.merchants.find(m => isLiveDemo(m.id));
  return hit.length && live && !hit.includes(live) ? [...hit, live] : hit;
}

export function validateIncidentInput(input: IncidentInput, affectedCount: number, selection: 'EXPLICIT'|'FILTERS') {
  const title=input.title.trim();
  if (title.length<6 || title.length>180) throw new Error('Tên incident cần từ 6 đến 180 ký tự.');
  if (selection==='EXPLICIT' && !input.scope.merchantIds?.length) throw new Error('Tải file CSV có ít nhất một mã merchant hợp lệ.');
  if ((input.scope.merchantIds?.length??0)>MAX_CSV_ROWS) throw new Error(`Danh sách tối đa ${MAX_CSV_ROWS.toLocaleString('vi-VN')} merchant mỗi sự cố.`);
  if (!affectedCount) throw new Error('Không có merchant phù hợp với phạm vi đã chọn.');
  if (!input.by) throw new Error('Chọn người ghi nhận.');
  return {...input,title};
}
