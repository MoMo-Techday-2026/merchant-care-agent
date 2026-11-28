-- Replayed calls are live-board traffic, not contacts: rows written into the call history before this fix go (lines and actions cascade).
DELETE FROM calls WHERE replay IS NOT NULL;
DELETE FROM meta WHERE k = 'replayUpTo';
