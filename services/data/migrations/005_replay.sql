-- F8: a replayed call lands in the history once, keyed by library call + cycle. Real calls keep NULL.
ALTER TABLE calls ADD COLUMN replay TEXT;
CREATE UNIQUE INDEX calls_replay ON calls(replay);
