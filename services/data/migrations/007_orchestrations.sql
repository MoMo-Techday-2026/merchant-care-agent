CREATE TABLE orchestrations(
  merchant_id TEXT PRIMARY KEY REFERENCES merchants(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending','done','fallback')),
  route TEXT, headline TEXT, note TEXT, steps TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL, finished_at TEXT);
