CREATE TABLE schedules(
  id INTEGER PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  due_at TEXT NOT NULL, reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','failed','skipped','cancelled')),
  note TEXT, call_id TEXT REFERENCES calls(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX schedules_due ON schedules(status, due_at);
