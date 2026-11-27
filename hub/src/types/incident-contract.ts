import type { IncidentCatalog, IncidentInput, IncidentScope } from '@mca/shared';

export function previewMerchants(catalog: IncidentCatalog, scope: IncidentScope) {
  return catalog.merchants.filter(m =>
    (!scope.provinces?.length || scope.provinces.includes(m.province)) &&
    (!scope.merchantIds?.length || scope.merchantIds.includes(m.id)) &&
    (!scope.models?.length || m.models.some(model => scope.models!.includes(model))) &&
    (!scope.providers?.length || m.providers.some(provider => scope.providers!.includes(provider))),
  );
}

export function validateIncidentInput(input: IncidentInput, affectedCount: number, selection: 'EXPLICIT'|'FILTERS') {
  const title=input.title.trim();
  if (title.length<6 || title.length>180) throw new Error('Tên incident cần từ 6 đến 180 ký tự.');
  if (selection==='EXPLICIT' && !input.scope.merchantIds?.length) throw new Error('Chọn ít nhất một merchant.');
  if ((input.scope.merchantIds?.length??0)>20) throw new Error('Chọn tối đa 20 merchant cụ thể hoặc dùng bộ lọc.');
  if (!affectedCount) throw new Error('Không có merchant phù hợp với phạm vi đã chọn.');
  if (!input.by) throw new Error('Chọn người ghi nhận.');
  return {...input,title};
}
