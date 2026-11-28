ALTER TABLE calls ADD COLUMN outbound_slot INTEGER NOT NULL DEFAULT 0 CHECK (outbound_slot IN (0,1));
ALTER TABLE calls ADD COLUMN self_service_outcome TEXT CHECK (self_service_outcome IN ('not_attempted','succeeded','failed'));

UPDATE calls SET outbound_slot = 1
WHERE source = 'live' AND direction = 'outbound' AND "trigger" NOT IN ('incident','recovery');

CREATE INDEX calls_outbound_slot ON calls(merchant_id, started_at) WHERE outbound_slot = 1;

UPDATE touchpoints SET outcome = 'no_answer', sentiment = NULL
WHERE channel = 'ai_call' AND outcome IN ('completed','escalated','connected')
  AND EXISTS (SELECT 1 FROM calls c WHERE c.id = touchpoints.call_id AND c.source = 'live')
  AND NOT EXISTS (SELECT 1 FROM call_lines l WHERE l.call_id = touchpoints.call_id AND l.role = 'merchant');
