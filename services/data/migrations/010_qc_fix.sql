-- QC fix 28/11 (qcfix-contract.md): what the merchant confirmed about the speaker ({value, at, source}), a temporary shop closure ({reason, until}),
-- why an outbound call happens (CallPurpose), the newest call linked into an open ticket (its summary segment is replaced by the call's Enrich summary), Enrich fields with no column.
ALTER TABLE merchants ADD COLUMN device_confirmation TEXT;
ALTER TABLE merchants ADD COLUMN shop_closed TEXT;
ALTER TABLE calls ADD COLUMN purpose TEXT;
ALTER TABLE calls ADD COLUMN enrich_more TEXT;
ALTER TABLE handoffs ADD COLUMN linked_call_id TEXT;
ALTER TABLE schedules ADD COLUMN purpose TEXT;
-- QC D4 / B8 / BUG-3: rows written before this fix keep no technical names or "seed" on screen (new rows are written clean)
UPDATE audit SET reason = 'Cuộc gọi AI: ' || substr(reason, 8) WHERE action IN ('dnc_on','dnc_off') AND reason LIKE 'Agent: %';
UPDATE audit SET reason = 'Merchant yêu cầu không gọi nữa (qua cuộc gọi AI)' WHERE action IN ('dnc_on','dnc_off') AND reason = 'Enrich: merchant yêu cầu không gọi';
UPDATE merchant_flags SET reason = 'Cuộc gọi AI: ' || substr(reason, 8) WHERE reason LIKE 'Agent: %';
UPDATE merchant_flags SET reason = 'Merchant yêu cầu không gọi nữa (qua cuộc gọi AI)' WHERE reason = 'Enrich: merchant yêu cầu không gọi';
UPDATE handoffs SET summary = replace(summary, 'Agent Voice reset từ xa 2 lần', 'AI đã reset loa từ xa 2 lần qua cuộc gọi') WHERE summary LIKE '%Agent Voice reset từ xa 2 lần%';
UPDATE schedules SET created_by = 'Ops' WHERE created_by = 'Ops (seed)';
UPDATE settings SET updated_by = 'Hệ thống' WHERE updated_by = 'seed';
UPDATE audit SET before = CASE before WHEN 'true' THEN 'Không gọi' WHEN 'false' THEN 'Cho phép gọi' ELSE before END, after = CASE after WHEN 'true' THEN 'Không gọi' WHEN 'false' THEN 'Cho phép gọi' ELSE after END WHERE action IN ('dnc_on','dnc_off');
