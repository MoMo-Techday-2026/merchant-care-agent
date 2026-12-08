import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { ExternalLink, MapPin } from 'lucide-react';
import type { HandoffRow, MerchantRow } from '@mca/shared';
import { useMerchant } from '../services/api';
import { noShout, plain } from '../lib/format';
import { placeOf } from '../lib/vnPlaces';
import { Button, Card } from './ui';

export type CaseTone = 'red' | 'orange' | 'blue' | 'gray';
const TONE_TEXT: Record<CaseTone, string> = { red: 'Quá hạn / khẩn', orange: 'Chờ nhận', blue: 'Đang xử lý', gray: 'Đã đóng' };
const VIETNAM: L.LatLngBoundsExpression = [[8.4, 102.1], [23.4, 109.5]];

/** The full street address the merchant registered (master data), else district and province. */
function addressOf(m: ReturnType<typeof useMerchant>['data'], row?: MerchantRow) {
  const master = m?.merchant.master, a = master?.stores[0]?.data.address ?? master?.profile.address;
  return typeof a === 'string' && a.trim() ? a : row ? `${row.district}, ${row.province}` : '';
}

/** Sale/FO · Xem case trên bản đồ: one pin per case at the merchant's district (OpenStreetMap tiles). Click a pin for the case; "Xem ca" opens it. */
export default function CaseMap({ cases, merchants, tone, onOpen }: { cases: HandoffRow[]; merchants: MerchantRow[]; tone: (h: HandoffRow) => CaseTone; onOpen: (h: HandoffRow) => void }) {
  const box = useRef<HTMLDivElement>(null), map = useRef<L.Map>(), layer = useRef<L.LayerGroup>();
  const [picked, setPicked] = useState<HandoffRow>();
  const rows = useMemo(() => new Map(merchants.map(r => [r.id, r])), [merchants]);
  const pins = useMemo(() => cases.flatMap(h => {
    const r = rows.get(h.merchantId), at = r && placeOf(h.merchantId, r.province, r.district);
    return at ? [{ h, at, tone: tone(h) }] : [];
  }), [cases, rows, tone]);
  const missing = cases.length - pins.length;

  useEffect(() => { // the map itself, once
    if (!box.current) return;
    const m = L.map(box.current, { zoomControl: true, attributionControl: true, maxBounds: [[5, 98], [26, 113]], minZoom: 5 }).fitBounds(VIETNAM);
    // OpenStreetMap "Humanitarian" tiles (OSM France): local Vietnamese place names, no API key; tile.openstreetmap.org does not resolve on every office network
    L.tileLayer('https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png', { maxZoom: 19, subdomains: 'abc',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · HOT, OSM France' }).addTo(m);
    layer.current = L.layerGroup().addTo(m); map.current = m;
    return () => { m.remove(); map.current = undefined; };
  }, []);

  useEffect(() => { // the pins, whenever the filtered cases change
    const m = map.current, g = layer.current; if (!m || !g) return;
    g.clearLayers();
    for (const p of pins) {
      const icon = L.divIcon({ className: '', html: `<span class="case-pin ${p.tone}${p.h.id === picked?.id ? ' on' : ''}"></span>`, iconSize: [26, 34], iconAnchor: [13, 32] });
      L.marker([p.at.lat, p.at.lng], { icon, title: noShout(p.h.storeName), keyboard: true }).on('click', () => setPicked(p.h)).addTo(g);
    }
  }, [pins, picked]);

  const key = pins.map(p => p.h.id).join(',');
  useEffect(() => { // fit the view to the cases (or all of Vietnam)
    const m = map.current; if (!m) return;
    if (pins.length) m.fitBounds(L.latLngBounds(pins.map(p => [p.at.lat, p.at.lng] as [number, number])).pad(0.3), { maxZoom: 13 });
    else m.fitBounds(VIETNAM);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  return <Card title={<span className="inline"><MapPin size={18}/>Case trên bản đồ</span>} className="case-map-card"
    description={`${pins.length} case đang hiển thị${missing ? ` · ${missing} case chưa xác định được vị trí` : ''} · vị trí theo quận/huyện của merchant`}>
    <div className="card-body case-map-body">
      <div className="case-map" ref={box} aria-label="Bản đồ case Sale/FO"/>
      <aside className="case-map-side">
        <div className="case-legend">{(Object.keys(TONE_TEXT) as CaseTone[]).map(t => <span key={t}><span className={`status-dot ${t}`}/>{TONE_TEXT[t]}</span>)}</div>
        {picked ? <PickedCase h={picked} row={rows.get(picked.merchantId)} tone={tone(picked)} onOpen={() => onOpen(picked)}/>
          : <p className="muted tiny">Bấm vào một ghim trên bản đồ để xem case.</p>}
      </aside>
    </div>
  </Card>;
}

function PickedCase({ h, row, tone, onOpen }: { h: HandoffRow; row?: MerchantRow; tone: CaseTone; onOpen: () => void }) {
  const m = useMerchant(h.merchantId).data, address = addressOf(m, row);
  return <div className="case-picked stack">
    <div><strong>{noShout(h.storeName)}</strong><small className="muted"> · {h.merchantId}</small></div>
    <span className="inline tiny"><span className={`status-dot ${tone}`}/>{TONE_TEXT[tone]}{h.priority === 'urgent' && !h.doneAt && <span className="urgent-tag">Khẩn</span>}</span>
    <p className="case-address"><MapPin size={14}/>{address || 'Chưa có địa chỉ'}</p>
    <p className="tiny"><b>{plain(h.reason)}</b><br/><span className="muted">{plain(h.summary)}</span></p>
    <div className="inline wrap">
      <Button small variant="primary" onClick={onOpen}>Xem ca</Button>
      {address && <a className="btn btn-secondary btn-sm" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`} target="_blank" rel="noreferrer"><ExternalLink size={13}/> Chỉ đường</a>}
    </div>
  </div>;
}
