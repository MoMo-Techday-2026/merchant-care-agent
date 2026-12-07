import type { MasterData } from "@mca/shared";
import { m4b30, type M4bRow } from "./archetype.js";
import { CALIBRATION_IDS } from "./heroes.js";

type StoreData = MasterData["stores"][number]["data"];
/** Three illustrative shops just under the review threshold (B, Trung bình 66/67/69%), cloned from a sign-up row and patched only on scored fields:
 * lowering 0,70 → 0,65 takes Bún Riêu and Cơm Gà out of the review queue, Tạp Hóa (69) stays. Scores measured with scoreAbc; in HERO_IDS so no background touch moves them. */
const SHOPS: { store: string; owner: string; phone: string; addr: [houseNumber: string, street: string, ward: string, district: string]; patch: StoreData }[] = [
  { store: "Bún Riêu Cô Hạnh", owner: "Nguyễn Thị Hạnh", phone: "0900002031", addr: ["Số 45", "Tôn Đản", "Phường 13", "Quận 4"], patch: { mappedBy: "Theo hướng dẫn", mapHours: 30 } },
  { store: "Cơm Gà Út Nhàn", owner: "Phạm Thị Nhàn", phone: "0900002032", addr: ["Số 112", "Lê Văn Sỹ", "Phường 14", "Quận 3"],
    patch: { mappedBy: "Theo hướng dẫn", mapHours: 30, firstTransactionHours: 20, activeDays28: 4 } },
  { store: "Tạp Hóa Anh Khoa", owner: "Lê Văn Khoa", phone: "0900002033", addr: ["Số 9", "Nguyễn Thị Thập", "Phường Tân Phú", "Quận 7"],
    patch: { mappedBy: "Theo hướng dẫn", mapHours: 30, firstTransactionHours: 30, activeDays28: 3, industry: "Tạp hóa" } },
];

/** The 3 rows as v13 master data (sample markers already rewritten by m4b30()). */
export function calibrationRows(): M4bRow[] {
  const tpl = m4b30().find(r => r.id === "M4B-88590026EB")!;
  return CALIBRATION_IDS.map((id, i) => {
    const s = SHOPS[i]!, tail = id.slice(4), code = `CH-${tail}`, [houseNumber, street, ward, district] = s.addr;
    const { createdAt: _, ...master } = structuredClone(tpl.master);
    const data: StoreData = { ...master.stores[0].data, storeCode: code, storeName: s.store, serial: `Y6W-MM26-${tail.slice(0, 8)}`, houseNumber, street, ward, district,
      address: `${houseNumber}, ${street}, ${ward}, ${district}, TP. Hồ Chí Minh`, ...s.patch };
    return { id, source: "Minh họa", createdAt: tpl.createdAt,
      master: { ...master, source: "Minh họa", profile: { ...master.profile, ownerName: s.owner, phone: s.phone, walletId: `WALLET-MM26-${tail}` }, stores: [{ code, data }] } };
  });
}
