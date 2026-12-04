-- 0125 SMS delivery report lookup (Scenario 2 W4.06, WP-44; decisions D-S2-4601 onward).
--
-- The MSG91 delivery report webhook (POST /api/v1/webhooks/msg91/sms-status) finds the SMS row by the
-- provider's request id, which the worker stores in `notification_deliveries.provider_ref` when the
-- send is accepted. One partial index serves that lookup and nothing else: SMS rows with a ref.
-- Everything else W4.06 needs is already there: the `sms` channel (0004), one row per notice per
-- channel (deliveries_channel_uq, 0004), no device and no push copy on non-push rows (0012), and
-- `delivered_at`, `provider_status` and the email and SMS due index (0124).
--
-- Rollback (forward-only migrator; a later migration would): DROP INDEX deliveries_sms_ref_idx;
-- Setting SMS_NOTICE_PROVIDER=disabled in the API and the worker stops all SMS first.

CREATE INDEX deliveries_sms_ref_idx ON notification_deliveries (provider_ref)
  WHERE channel = 'sms' AND provider_ref IS NOT NULL;
