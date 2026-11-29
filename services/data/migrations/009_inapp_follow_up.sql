-- A-group follow-up loop: 1 = a guidance notification the system sent and will check once ("Merchant làm xong?"). Seeded history stays 0.
ALTER TABLE touchpoints ADD COLUMN follow_up INTEGER NOT NULL DEFAULT 0 CHECK (follow_up IN (0,1));
