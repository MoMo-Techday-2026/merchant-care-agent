-- Phase 3 normalized schema. Booleans are 0/1, timestamps are ISO-8601 UTC strings (sortable), JSON columns are TEXT.
-- PRAGMA foreign_keys = ON is set by openDb per connection, not here.
CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);

CREATE TABLE users(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('OPS_TEAM','TELESALE','FIELD_SALE','ADMIN')),
  team TEXT, region TEXT, active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)));

CREATE TABLE merchants(
  id TEXT PRIMARY KEY, store_name TEXT NOT NULL, owner_name TEXT NOT NULL, salutation TEXT, phone TEXT NOT NULL, phone_masked TEXT,
  id_last4 TEXT NOT NULL, industry TEXT, province TEXT, district TEXT NOT NULL, address TEXT, owner_birth_year INTEGER,
  purchase_channel TEXT NOT NULL DEFAULT 'sale' CHECK (purchase_channel IN ('in_app','sale','marketplace')),
  app_open_days30 INTEGER NOT NULL DEFAULT 0,
  purchased_at TEXT NOT NULL, delivered_at TEXT, mapped_at TEXT, first_txn_at TEXT, churned_at TEXT,
  owner_user_id TEXT REFERENCES users(id), created_at TEXT NOT NULL);

CREATE TABLE merchant_flags(
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  flag TEXT NOT NULL CHECK (flag IN ('do_not_call','holdout','suspected_fraud','high_value','open_complaint','churn_intent')),
  set_at TEXT NOT NULL, reason TEXT, PRIMARY KEY (merchant_id, flag));

CREATE TABLE group_overrides(
  merchant_id TEXT PRIMARY KEY REFERENCES merchants(id) ON DELETE CASCADE,
  grp TEXT NOT NULL CHECK (grp IN ('A','B','C')), reason TEXT NOT NULL, "by" TEXT NOT NULL, at TEXT NOT NULL);

CREATE TABLE calls(
  id TEXT PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('outbound','inbound')), "trigger" TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL, ended_at TEXT, seq INTEGER NOT NULL DEFAULT 0, ended INTEGER NOT NULL DEFAULT 0 CHECK (ended IN (0,1)),
  agent_state TEXT NOT NULL DEFAULT '{}',
  issue TEXT CHECK (issue IN ('payment_status','soundbox','account_hkd','complaint','none')), action_taken TEXT,
  self_resolved INTEGER CHECK (self_resolved IN (0,1)), needs_human INTEGER CHECK (needs_human IN (0,1)), summary TEXT,
  sentiment TEXT CHECK (sentiment IN ('positive','neutral','negative')), satisfaction INTEGER CHECK (satisfaction BETWEEN 1 AND 5),
  dnc_requested INTEGER CHECK (dnc_requested IN (0,1)),
  group_before TEXT CHECK (group_before IN ('A','B','C')), group_after TEXT CHECK (group_after IN ('A','B','C')),
  finished_at TEXT, source TEXT NOT NULL DEFAULT 'live' CHECK (source IN ('live','seed')));
CREATE INDEX calls_merchant_started ON calls(merchant_id, started_at);

CREATE TABLE call_lines(
  call_id TEXT NOT NULL REFERENCES calls(id) ON DELETE CASCADE, idx INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('agent','merchant')), text TEXT NOT NULL, at TEXT, PRIMARY KEY (call_id, idx));

CREATE TABLE call_actions(
  call_id TEXT NOT NULL REFERENCES calls(id) ON DELETE CASCADE, idx INTEGER NOT NULL,
  tool TEXT NOT NULL, input TEXT, result TEXT, PRIMARY KEY (call_id, idx));

CREATE TABLE care_events(
  id INTEGER PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE, at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('self_success','guidance_failed','fo_visit')),
  source_call_id TEXT REFERENCES calls(id) ON DELETE SET NULL, note TEXT);
CREATE INDEX care_events_merchant_at ON care_events(merchant_id, at);

CREATE TABLE devices(
  id TEXT PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE, serial TEXT NOT NULL, model TEXT NOT NULL,
  connection TEXT NOT NULL CHECK (connection IN ('SIM','WIFI')), online INTEGER NOT NULL CHECK (online IN (0,1)), offline_since TEXT,
  battery_pct INTEGER, sim_provider TEXT, sim_expires_at TEXT, firmware TEXT, last_heartbeat_at TEXT);

CREATE TABLE transactions(
  id INTEGER PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE, at TEXT NOT NULL, amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'success' CHECK (status IN ('success','pending','failed')));
CREATE INDEX transactions_merchant_at ON transactions(merchant_id, at);

CREATE TABLE incidents(
  id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', severity TEXT NOT NULL CHECK (severity IN ('P1','P2','P3','P4')),
  system TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING_APPROVAL','REJECTED','NOTIFYING','MITIGATED','RESOLVED','FOLLOWING_UP','CLOSED')),
  scope TEXT NOT NULL DEFAULT '{}', eta_text TEXT NOT NULL DEFAULT '', approved_message TEXT NOT NULL DEFAULT '', soundbox_text TEXT NOT NULL DEFAULT '',
  inapp_title TEXT NOT NULL DEFAULT '', inapp_body TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1, idempotency_key TEXT UNIQUE,
  started_at TEXT, mitigated_at TEXT, resolved_at TEXT, closed_at TEXT);

CREATE TABLE incident_merchants(
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  PRIMARY KEY (incident_id, merchant_id));

CREATE TABLE incident_events(
  id INTEGER PRIMARY KEY, incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE, at TEXT NOT NULL, "by" TEXT,
  action TEXT NOT NULL CHECK (action IN ('created','approve','reject','changes','status')), from_status TEXT, to_status TEXT, reason TEXT);

CREATE TABLE touchpoints(
  id INTEGER PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE, at TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('ai_call','in_app','soundbox','telesale','field')), "trigger" TEXT NOT NULL,
  proactive INTEGER NOT NULL DEFAULT 0 CHECK (proactive IN (0,1)), counts_toward_cap INTEGER NOT NULL DEFAULT 0 CHECK (counts_toward_cap IN (0,1)),
  outcome TEXT, sentiment TEXT CHECK (sentiment IN ('positive','neutral','negative')), summary TEXT,
  call_id TEXT REFERENCES calls(id) ON DELETE SET NULL, incident_id TEXT REFERENCES incidents(id) ON DELETE SET NULL);
CREATE INDEX touchpoints_merchant_at ON touchpoints(merchant_id, at);

CREATE TABLE handoffs(
  id INTEGER PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  call_id TEXT REFERENCES calls(id) ON DELETE SET NULL, incident_id TEXT REFERENCES incidents(id) ON DELETE SET NULL,
  to_team TEXT NOT NULL CHECK (to_team IN ('CS','CS_PAYMENT','RETENTION','RISK','TELESALE','FO','INCIDENT_P1')),
  reason TEXT NOT NULL, summary TEXT NOT NULL, created_at TEXT NOT NULL, sla_due_at TEXT NOT NULL, escalate_to TEXT NOT NULL,
  taken_at TEXT, taken_by TEXT, escalated_at TEXT, done_at TEXT, done_by TEXT, done_note TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','taken','done')));
CREATE INDEX handoffs_status_sla ON handoffs(status, sla_due_at);

CREATE TABLE handoff_notifications(
  id INTEGER PRIMARY KEY, handoff_id INTEGER NOT NULL REFERENCES handoffs(id) ON DELETE CASCADE, at TEXT NOT NULL, recipients TEXT NOT NULL, message TEXT NOT NULL);

CREATE TABLE audit(
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, entity TEXT NOT NULL CHECK (entity IN ('merchant','settings','incident','handoff')),
  entity_id TEXT NOT NULL, action TEXT NOT NULL, before TEXT, after TEXT, reason TEXT NOT NULL DEFAULT '');
CREATE INDEX audit_entity ON audit(entity, entity_id);

CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL);
