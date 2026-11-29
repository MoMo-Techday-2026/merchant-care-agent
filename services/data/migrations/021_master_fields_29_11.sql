-- Bộ trường 29/11 (shared/src/master.ts): stored merchants.master_data moves from the v13 keys to the new field set, the same rules as seed/convert-v13.ts.
--   profile:        walletYears (năm) → monthsOnMoMo (tháng, × 12 rounded); ekycMethod, registeredBy, segment dropped.
--   stores[i].data: annualRevenue (đồng / năm) → monthlyRevenue (đồng / tháng, ÷ 12 rounded); phoneHotspot, speakerResponse, saleNoteStatus dropped.
-- A number (or a numeric string) is converted; any other text ("Ví mới mở", "Chưa có giao dịch") moves to the new key unchanged; an existing new key is never overwritten.
-- Idempotent: only rows still holding an old key change, so a second run is a no-op. JSON1 functions only: node:sqlite and libsql/Turso run the same script.
UPDATE merchants SET master_data = json_remove(
    CASE WHEN json_type(master_data, '$.profile.walletYears') IS NULL THEN master_data
      ELSE json_insert(master_data, '$.profile.monthsOnMoMo', CASE
        WHEN json_type(master_data, '$.profile.walletYears') IN ('integer', 'real')
          OR (json_type(master_data, '$.profile.walletYears') = 'text' AND trim(json_extract(master_data, '$.profile.walletYears')) GLOB '[0-9]*'
              AND trim(json_extract(master_data, '$.profile.walletYears')) NOT GLOB '*[^0-9.]*')
        THEN CAST(round(CAST(trim(json_extract(master_data, '$.profile.walletYears')) AS REAL) * 12) AS INTEGER)
        ELSE json_extract(master_data, '$.profile.walletYears') END) END,
    '$.profile.walletYears', '$.profile.ekycMethod', '$.profile.registeredBy', '$.profile.segment')
  WHERE json_valid(master_data) AND (json_type(master_data, '$.profile.walletYears') IS NOT NULL OR json_type(master_data, '$.profile.ekycMethod') IS NOT NULL
    OR json_type(master_data, '$.profile.registeredBy') IS NOT NULL OR json_type(master_data, '$.profile.segment') IS NOT NULL);

UPDATE merchants SET master_data = json_set(master_data, '$.stores', json((SELECT json_group_array(CASE WHEN s.type = 'array' THEN json(s.value) WHEN s.type != 'object' THEN s.atom ELSE json(json_remove(
    CASE WHEN json_type(s.value, '$.data.annualRevenue') IS NULL THEN s.value
      ELSE json_insert(s.value, '$.data.monthlyRevenue', CASE
        WHEN json_type(s.value, '$.data.annualRevenue') IN ('integer', 'real')
          OR (json_type(s.value, '$.data.annualRevenue') = 'text' AND trim(json_extract(s.value, '$.data.annualRevenue')) GLOB '[0-9]*'
              AND trim(json_extract(s.value, '$.data.annualRevenue')) NOT GLOB '*[^0-9.]*')
        THEN CAST(round(CAST(trim(json_extract(s.value, '$.data.annualRevenue')) AS REAL) / 12) AS INTEGER)
        ELSE json_extract(s.value, '$.data.annualRevenue') END) END,
    '$.data.annualRevenue', '$.data.phoneHotspot', '$.data.speakerResponse', '$.data.saleNoteStatus')) END)
  FROM json_each(merchants.master_data, '$.stores') AS s)))
  WHERE json_valid(master_data) AND json_type(master_data, '$.stores') = 'array' AND EXISTS (SELECT 1 FROM json_each(merchants.master_data, '$.stores') AS s
    WHERE s.type = 'object' AND (json_type(s.value, '$.data.annualRevenue') IS NOT NULL OR json_type(s.value, '$.data.phoneHotspot') IS NOT NULL
      OR json_type(s.value, '$.data.speakerResponse') IS NOT NULL OR json_type(s.value, '$.data.saleNoteStatus') IS NOT NULL))
