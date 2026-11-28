-- Daily spend counters (Claude calls, Google voice-out characters, voice-in seconds), one row per Vietnam day and kind:
-- every server instance draws on the same budget, and a restart or cold start keeps the count. Never cleared by the demo reset.
CREATE TABLE spend(day TEXT NOT NULL, kind TEXT NOT NULL, used REAL NOT NULL DEFAULT 0, PRIMARY KEY (day, kind));
