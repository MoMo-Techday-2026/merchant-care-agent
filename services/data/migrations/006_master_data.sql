-- P4: v13 master data (81 fields, shared/src/master.ts MasterData) as ONE JSON column per merchant. NULL = no master data yet.
ALTER TABLE merchants ADD COLUMN master_data TEXT;
