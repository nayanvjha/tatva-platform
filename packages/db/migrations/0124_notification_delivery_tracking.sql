-- 0124 delivery tracking for the email and SMS channels (Scenario 2 W4.05, shared with W4.06; WP-44;
-- decisions D-S2-4501 onward).
--
-- * `notification_deliveries.delivered_at`: when a provider reports the message delivered (an email
--   delivery event or an SMS delivery report). Only a sent row can be delivered.
-- * `notification_deliveries.provider_status`: the provider's own last status word for the row
--   (for example `delivered`, `bounced`, `DLT_REJECTED`), short, never a message body or an address.
-- * One partial index for the email and SMS sweeper: queued rows of those channels by due time. Push
--   keeps `deliveries_retry_idx` (0004) and its own query.
--
-- No change to `delivery_status` (queued, sent, failed, suppressed): "delivered" is a fact on a sent
-- row, not a new state, so every existing reader keeps working. Email rows carry no device and no push
-- copy, which the 0012 checks already require.
--
-- Rollback (forward-only migrator; a later migration would): DROP INDEX deliveries_channel_due_idx;
-- ALTER TABLE notification_deliveries DROP CONSTRAINT deliveries_delivered_ck,
-- DROP CONSTRAINT deliveries_provider_status_ck, DROP COLUMN delivered_at, DROP COLUMN provider_status.
-- Setting EMAIL_PROVIDER=disabled in the API and the worker stops all email first.

ALTER TABLE notification_deliveries
  ADD COLUMN delivered_at    timestamptz,
  ADD COLUMN provider_status text,
  ADD CONSTRAINT deliveries_delivered_ck CHECK (delivered_at IS NULL OR (status = 'sent' AND sent_at IS NOT NULL)),
  ADD CONSTRAINT deliveries_provider_status_ck CHECK (provider_status IS NULL OR provider_status ~ '^[A-Za-z0-9_.-]{1,60}$');

CREATE INDEX deliveries_channel_due_idx ON notification_deliveries (channel, next_attempt_at)
  WHERE status = 'queued' AND channel IN ('email', 'sms');
