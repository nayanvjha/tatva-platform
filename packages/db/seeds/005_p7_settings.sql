-- Settings added in P7 (verification). Idempotent; runs in every environment. No personal data, no secrets.
-- `verification.requirements` version `fd1-default-1` (D-P7-05, D-P7-08): the FD-1 default standard with the SRS
-- document codes and slots (SRS D-14-1). Seed 001 wrote the `placeholder-1` shape; this replaces it only while the
-- stored value is still that placeholder (or absent), so a version set later by ops is never overwritten.
-- COA for architects is not listed here: it follows `categories.requires_registration = 'coa'` (D-P7-45).
-- `verification.sla_hours` (24, seed 001) is read as it is.
INSERT INTO settings (key, value, description) VALUES
  ('verification.requirements',
   '{"version":"fd1-default-1","is_placeholder":true,"slots":[{"slot":"photo_id","required":"always","documents":[{"doc_type":"gov_photo_id","accepts_id_number":false}]},{"slot":"business_proof","required":"when_business_name","documents":[{"doc_type":"gst_certificate","accepts_id_number":true,"id_number_rule":"gstin"},{"doc_type":"trade_licence","accepts_id_number":true,"id_number_rule":"trade_licence"},{"doc_type":"udyam_registration","accepts_id_number":true,"id_number_rule":"udyam"}]}],"mime_allowed":["image/jpeg","image/png","image/webp"],"max_photos_per_document":2,"references":{"required":2},"first_project":{"required":true,"min_attached_photos":3}}',
   'FD-1 default standard fd1-default-1 (D-P7-05, D-P7-08; MVP-D-009 and MVP-D-082 PENDING FOUNDER DECISION); supersedes placeholder-1 from seed 001')
ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value, description = EXCLUDED.description, updated_at = now()
  WHERE settings.value->>'version' = 'placeholder-1';
