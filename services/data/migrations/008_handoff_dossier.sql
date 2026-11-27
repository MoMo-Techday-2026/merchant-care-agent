-- Flow v2 (Tiến 28/11): urgent tickets sort first with a short SLA; the dossier is what the person picking it up reads; done_result is the portal close result (written back to master data).
ALTER TABLE handoffs ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('urgent','normal'));
ALTER TABLE handoffs ADD COLUMN dossier TEXT;
ALTER TABLE handoffs ADD COLUMN done_result TEXT;
