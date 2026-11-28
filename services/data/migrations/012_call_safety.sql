-- 29/11 cuộc gọi: a do-not-call request from an inbound caller who never passed the owner check stays on the list, flagged for Ops to review (quyết định 3);
-- wrong owner-check digits count per merchant across calls: 3 in a row lock the check until verify_locked_until (review-security §6.6).
ALTER TABLE merchant_flags ADD COLUMN unverified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE merchants ADD COLUMN verify_fails INTEGER NOT NULL DEFAULT 0;
ALTER TABLE merchants ADD COLUMN verify_locked_until TEXT;
