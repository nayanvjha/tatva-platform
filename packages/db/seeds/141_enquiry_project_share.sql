-- Seed 141 (P2.5 design parity, screens 083 to 087, 12 Dec 2026). Idempotent; runs in every
-- environment. No personal data, no secrets. ON CONFLICT DO NOTHING, so a reseed never undoes a
-- staff change.
-- * features.enquiry_project_share: stored off. Sharing a home project's brief, boards and plans
--   with an enquiry shows new data-sharing words ("Meera will see", "No contact details are
--   shared") that counsel has not read. The registry keeps the stored switch in local and staging
--   too (testingDefault false), so this row keeps it off everywhere until the founder signs off.
INSERT INTO settings (key, value, description) VALUES
  ('features.enquiry_project_share', '{"enabled":false}',
   'P2.5: share parts of a home project (brief, boards, plans) with an enquiry; off until counsel reads the sharing words')
ON CONFLICT (key) DO NOTHING;
