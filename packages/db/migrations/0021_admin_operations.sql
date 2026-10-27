-- 0021 admin operations: phase P14 (Part 7, phase 7.1; P14-PLAN D-P14-02).
-- Grants only. The API connects as `tatva_api`, a member of both `tatva_app` and `tatva_admin`
-- (D-RW-05), so staff writes already work through `tatva_app`'s grants from 0011. These grants keep the
-- documented `tatva_admin` role honest: staff may take, assign, re-rate and decide a report, and record a
-- moderation action. Nothing else changes:
-- * `reports`: UPDATE on the queue and decision columns only; never INSERT (members file reports) or DELETE.
-- * `moderation_actions`: INSERT only; an action is history and is never edited or removed.
-- * `audit_log` is already append-only for every role, the owner included (0001 trigger), so ADMIN-021
--   needs nothing here.
-- * `reports.assigned_staff_id`, `decided_by_staff_id`, `decided_at`, `reporter_notified_at` exist since
--   0011, so no column is added.

GRANT UPDATE (status, severity, assigned_staff_id, decided_by_staff_id, decided_at, reporter_notified_at,
              updated_at)
  ON reports TO tatva_admin;
GRANT INSERT ON moderation_actions TO tatva_admin;
