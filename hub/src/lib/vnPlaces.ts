import { fold } from './format';

/** Approximate centres of the provinces / districts merchants can register in (shared ADDRESS_OPTIONS) and the seed's spellings ("Q.3", "Bình Thạnh").
 * Merchants have no coordinates: a pin sits at its district centre, nudged a little per merchant so pins in one district do not stack. */
const PROVINCES: Record<string, [number, number]> = {
  hcm: [10.7769, 106.7009], hanoi: [21.0285, 105.8542], danang: [16.0544, 108.2022], haiphong: [20.8449, 106.6881], cantho: [10.0452, 105.7469],
  hue: [16.4637, 107.5909], binhduong: [10.9804, 106.6519], dongnai: [10.9574, 106.8427], khanhhoa: [12.2388, 109.1967],
};
const DISTRICTS: Record<string, Record<string, [number, number]>> = {
  hcm: { '1': [10.7756, 106.7019], '3': [10.7843, 106.6844], '4': [10.7579, 106.7046], '5': [10.754, 106.6634], '7': [10.734, 106.7216], '10': [10.773, 106.668],
    binhthanh: [10.8106, 106.7091], govap: [10.8387, 106.6653], phunhuan: [10.7991, 106.6802], tanbinh: [10.8015, 106.6527], thuduc: [10.8494, 106.7537] },
  hanoi: { badinh: [21.034, 105.814], caugiay: [21.0362, 105.7906], dongda: [21.0181, 105.829], haibatrung: [21.0059, 105.8573], hoankiem: [21.0287, 105.8524],
    longbien: [21.0465, 105.888], thanhxuan: [20.9937, 105.8045] },
  danang: { haichau: [16.0472, 108.2199], lienchieu: [16.0718, 108.15], nguhanhson: [16.0, 108.25], sontra: [16.086, 108.244], thanhkhe: [16.064, 108.19] },
  haiphong: { hongbang: [20.861, 106.675], lechan: [20.846, 106.687], ngoquyen: [20.856, 106.7] },
  cantho: { binhthuy: [10.07, 105.75], cairang: [10.0, 105.78], ninhkieu: [10.034, 105.779] },
  hue: { phuxuan: [16.47, 107.58], thuanhoa: [16.46, 107.595] },
  binhduong: { dian: [10.903, 106.769], thudaumot: [10.98, 106.652], thuanan: [10.923, 106.713] },
  dongnai: { bienhoa: [10.945, 106.824], longkhanh: [10.932, 107.243] },
  khanhhoa: { camranh: [11.921, 109.159], nhatrang: [12.2388, 109.1967] },
};

const squash = (s: string) => fold(s).replace(/[^a-z0-9]/g, '');
export const provinceKey = (p: string) => { const k = squash(p).replace(/^(tp|thanhpho)/, ''); return /^(hcm|hochiminh|saigon)/.test(k) ? 'hcm' : k; };
export const districtKey = (d: string) => squash(d).replace(/^(quan|q|tp|thanhpho|huyen|thixa)(?=.)/, '');

/** A small, stable offset from the merchant ID (about ±700 m). */
function nudge(id: string): [number, number] {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const a = ((h >>> 0) % 360) * Math.PI / 180, r = 0.002 + ((h >>> 9) % 50) / 10000;
  return [Math.sin(a) * r, Math.cos(a) * r];
}

/** Where to pin a merchant; `exact` = the district is known (else the province centre); null = place not on the list. */
export function placeOf(id: string, province: string, district: string): { lat: number; lng: number; exact: boolean } | null {
  const p = provinceKey(province), d = DISTRICTS[p]?.[districtKey(district)], at = d ?? PROVINCES[p];
  if (!at) return null;
  const [dy, dx] = nudge(id);
  return { lat: at[0] + dy, lng: at[1] + dx, exact: !!d };
}
