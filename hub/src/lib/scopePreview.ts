import type { IncidentCatalog, IncidentScope } from '@mca/shared';
import { previewMerchants } from '../types/incident-contract';

/** Merchants in scope, for the approver's list. Who gets which channel is the server's channel plan (POST /api/v1/incidents/plan, useIncidentPlan), not computed here. */
export function scopePreview(catalog: IncidentCatalog, scope: IncidentScope) {
  return { merchants: previewMerchants(catalog, scope) };
}
