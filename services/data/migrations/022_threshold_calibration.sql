-- 022: Ops review labels (input of the review-threshold calibration), threshold proposals (at most one pending),
-- the daily random review sample ("Kiểm ngẫu nhiên"), and the "Ops reviewed and kept the AI group" marker on merchants.
CREATE TABLE review_labels(
  id INTEGER PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  "by" TEXT NOT NULL,
  ai_group TEXT NOT NULL CHECK (ai_group IN ('A','B','C')),     -- engine group BEFORE the decision (never the override)
  ai_pct INTEGER NOT NULL CHECK (ai_pct BETWEEN 0 AND 100),      -- engine confidence BEFORE the decision (never 100 from a pin)
  ops_group TEXT NOT NULL CHECK (ops_group IN ('A','B','C')),
  explicit INTEGER NOT NULL CHECK (explicit IN (0,1)),           -- 1 = OPS_TEAM/ADMIN picked a group themselves in the review queue
  queue TEXT NOT NULL CHECK (queue IN ('low','audit','none')),   -- why the merchant was queued at decision time; 'none' = not queued (Đổi nhóm)
  threshold_at REAL NOT NULL,                                    -- lowConfidence in force at decision time
  model_version TEXT NOT NULL,                                   -- ABC_MODEL_VERSION at decision time
  reason TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('ops','seed')));
CREATE INDEX review_labels_at ON review_labels(at);

CREATE TABLE threshold_proposals(
  id INTEGER PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','superseded','reverted')),
  from_value REAL NOT NULL,
  to_value REAL NOT NULL,
  signature TEXT NOT NULL,                                       -- "70|65|51/49": from|to|deciding n/kept
  stats TEXT NOT NULL,                                           -- JSON agent input at creation (what the rationale may cite) + seeded flag
  rationale TEXT NOT NULL,
  rationale_by TEXT NOT NULL CHECK (rationale_by IN ('template','agent')),
  agent_status TEXT NOT NULL CHECK (agent_status IN ('pending','done','fallback')),
  created_at TEXT NOT NULL,
  decided_at TEXT, decided_by TEXT, note TEXT,
  reverted_at TEXT, reverted_by TEXT);
CREATE UNIQUE INDEX threshold_proposals_one_pending ON threshold_proposals(status) WHERE status = 'pending';

CREATE TABLE review_samples(
  day TEXT NOT NULL,                                             -- VN calendar day, YYYY-MM-DD
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  PRIMARY KEY (day, merchant_id));

ALTER TABLE merchants ADD COLUMN group_review TEXT;              -- JSON {group,pct,at,by}: Ops kept the AI group; void once the engine group differs
