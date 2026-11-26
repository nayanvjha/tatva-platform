-- Seed 087 (G-23, Track G professional exports; 12_FLOORPLAN_3D section 7). Idempotent; new keys only.
-- Plan Studio reads its own switches from the web server's variables (PLAN_EXPORT_IFC,
-- PLAN_EXPORT_BOQ_XLSX; registry default on in local and staging, off in production); these rows are
-- the console's record of the same switches, stored off. No migration: the exports are written in
-- the browser, so `plan_exports_kind_ck` is unchanged (D-G-08 decided under 8.1, docs/plans/G-23-RECORD.md).
INSERT INTO settings (key, value, description) VALUES
  ('features.plan_export_ifc', '{"enabled":false}', 'Plan Studio (G-23): the IFC4 export; the web reads PLAN_EXPORT_IFC'),
  ('features.plan_export_boq_xlsx', '{"enabled":false}', 'Plan Studio (G-23): the BOQ spreadsheet (XLSX) export; the web reads PLAN_EXPORT_BOQ_XLSX')
ON CONFLICT (key) DO NOTHING;
