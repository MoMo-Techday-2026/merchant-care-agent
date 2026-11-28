-- Noti with action buttons: the merchant's tap on an in-app notice (yes = the main button, no = the second one) and when. One tap per notice.
ALTER TABLE touchpoints ADD COLUMN response TEXT CHECK (response IN ('yes','no'));
ALTER TABLE touchpoints ADD COLUMN response_at TEXT;
CREATE INDEX touchpoints_channel_at ON touchpoints(channel, at);
