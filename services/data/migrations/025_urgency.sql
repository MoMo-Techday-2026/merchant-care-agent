-- Urgency score seams (URGENCY-CONTRACT.md). Lane A owns the writes; lane B owns the schedule columns' use.
-- One "Chấm lại ngay" press or one daily batch scoring of a merchant; urgency_change = UrgencyChange JSON (note filled in later).
CREATE TABLE urgency_rescores(
  id INTEGER PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  at TEXT NOT NULL, created_by TEXT NOT NULL, urgency_change TEXT);
-- Illustrative model scores; reasons = JSON string[3]. The newest row per (merchant, model) is the one the scorer reads.
CREATE TABLE predictions(
  id INTEGER PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  model TEXT NOT NULL CHECK (model IN ('churn','battery')), p REAL NOT NULL CHECK (p >= 0 AND p <= 1),
  reasons TEXT NOT NULL, version TEXT NOT NULL, scored_at TEXT NOT NULL,
  rescore_id INTEGER REFERENCES urgency_rescores(id) ON DELETE SET NULL);
CREATE INDEX predictions_latest ON predictions(merchant_id, model, scored_at);
-- A fix the data cannot confirm yet (m = 0 for 24 h, shared/src/urgency.ts UrgencyMute). source = 'call:<id>' | 'ticket:<id>'.
CREATE TABLE urgency_mutes(
  id INTEGER PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  code TEXT NOT NULL CHECK (code IN ('M1','M2','L3')), at TEXT NOT NULL, source TEXT NOT NULL);
CREATE INDEX urgency_mutes_merchant ON urgency_mutes(merchant_id, code, at);
-- What a call end / ticket close did to the score: UrgencyChange JSON.
ALTER TABLE calls ADD COLUMN urgency_change TEXT;
ALTER TABLE handoffs ADD COLUMN urgency_change TEXT;
-- Signals recorded on a ticket when it is created (JSON UrgencyCode[]): what a successful close withdraws.
ALTER TABLE handoffs ADD COLUMN urgency_signals TEXT;
-- Urgent call schedules: urgency = the uncapped score at creation (claim order after the demo phone); NULL = not urgent.
-- urgent_code = the lead signal (cap: 2 urgent calls per merchant per signal per 7 days).
ALTER TABLE schedules ADD COLUMN urgency REAL;
ALTER TABLE schedules ADD COLUMN urgent_code TEXT;
CREATE INDEX schedules_urgent ON schedules(merchant_id, urgent_code, created_at) WHERE urgent_code IS NOT NULL;
