import type { IncidentCatalog, IncidentScope, MerchantRow } from '@mca/shared';
import { previewMerchants } from '../types/incident-contract';

/** What the approver is about to send: merchants in scope and the expected channel of each.
 * Channel = the incident rule in shared/src/journey.ts (planTouch): group A, B+, do-not-call or control group hear in-app + speaker only; everyone else gets an AI call.
 * shortcut: mirrors that rule client-side for the preview only; the server decides at send time. Move to the API if the rule grows. */
export function scopePreview(catalog: IncidentCatalog, scope: IncidentScope, rows: MerchantRow[]) {
  const merchants = previewMerchants(catalog, scope), byId = new Map(rows.map(r => [r.id, r]));
  let aiCall = 0, inApp = 0;
  for (const m of merchants) {
    const r = byId.get(m.id);
    if (!r) continue;
    if (r.group === 'A' || r.band === 'B+' || r.flags.includes('DO_NOT_CALL') || r.flags.includes('HOLDOUT')) inApp++; else aiCall++;
  }
  return { merchants, aiCall, inApp, speaker: merchants.filter(m => m.models.length).length };
}
