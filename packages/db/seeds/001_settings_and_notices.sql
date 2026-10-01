-- Seed for M1 reference data (07 v1.1 §8.5, §8.6, §8.9 S001 parts 3 and 4). Idempotent; runs in every environment.
-- No personal data, no secrets. Categories and localities are seeded with batch M3 (P4).

-- Legal notice placeholders (MVP-D-032: counsel writes the copy; a release check blocks launch while any is a placeholder)
INSERT INTO legal_notices (kind, version, language, body_url, summary, purposes, is_placeholder, effective_at) VALUES
  ('privacy', '0.0-placeholder', 'en', '/legal/privacy',
   '{"placeholder": true, "note": "Counsel copy pending (MVP-D-032). Not for production launch."}',
   '{account,profile,messaging,notifications,analytics}', true, now()),
  ('terms',   '0.0-placeholder', 'en', '/legal/terms',
   '{"placeholder": true, "note": "Counsel copy pending (MVP-D-032). Not for production launch."}',
   '{terms_acceptance}', true, now())
ON CONFLICT (kind, version, language) DO NOTHING;

-- Settings (values cite their source; [MISSING] lists stay empty until the owner supplies them)
INSERT INTO settings (key, value, description) VALUES
  ('deletion.grace_days',        '14',  'MVP-D-013 [PROPOSED]'),
  ('auth.otp',                   '{"ttl_s":300,"resend_after_s":30,"max_attempts":5,"lock_min":15,"per_phone_15min":3,"per_ip_hour":10}', 'FND-AUTH-2, FND-AUTH-3, FND-AUTH security row'),
  ('auth.session_absolute_days', '30',  'tatva-app/src/lib/auth/session.ts SESSION_DAYS = 30 [IMPLEMENTED]'),
  ('auth.session_idle_days',     '7',   '10-TATVA-MVP-SECURITY section 2.2.3 [PROPOSED]'),
  ('admin.ip_allowlist',         '[]',  'Audit section 16 "IP allowlist option"; empty = not enforced [PROPOSED]'),
  ('verification.requirements',  '{"version":"placeholder-1","documents":[{"doc_type":"government_photo_id","required":true},{"doc_type":"business_proof","one_of":["gst","trade_licence","udyam"],"required":true}],"references_required":2}', 'FND-VER-1 placeholder; MVP-D-009 PENDING (Q-05)'),
  ('verification.sla_hours',     '24',  'FND-VER-5'),
  ('consult.policy',             '{"expiry_h":48,"max_slots":3,"slot_window_days":14,"default_duration_min":30,"min_duration_min":15,"max_duration_min":120,"reminders_h":[24,1],"nudge_no_link_min":30,"join_window_min":10,"open_per_homeowner":5,"auto_complete_hours":48}', 'FND-CONSULT-2, 3, 5; API section 7; duration 15 to 120 and auto_complete_hours 48 from 08 A-23, A-31 and MVP-D-055 [PROPOSED]'),
  ('consult.call_link_hosts',    '["meet.google.com","zoom.us","*.zoom.us"]', 'FND-CONSULT-3; host list [PROPOSED]; WhatsApp excluded until MVP-D-010 (10 section 5.4; 08 A-06)'),
  ('limits.messaging',           '{"enquiries_per_24h":10,"messages_per_hour":60,"min_first_message_chars":20,"max_attachments":5,"reenquiry_after_days":30}', 'FND-MSG-1, 3, 8 [PROPOSED]; enquiries_per_24h rolling window MVP-D-060; reenquiry_after_days MVP-D-044 PENDING FOUNDER DECISION'),
  ('limits.safety',              '{"reports_per_day":10,"blocks_per_day":20,"auto_hide_distinct_reporters":3,"copyright_strikes_to_suspend_publishing":2}', 'API section 9; FND-SAFE-3, FND-SAFE-5 [PROPOSED]'),
  ('limits.portfolio',           '{"max_images_per_project":20,"max_upload_bytes":15728640,"description_max":600}', 'FND-PORT-1, FND-PORT-3'),
  ('limits.professional',        '{"max_additional_categories":3,"bio_max":400,"min_onboarding_images":3,"first_reply_min_sample":10}', 'FND-PRO-1, MVP-D-030, SC-29'),
  ('notifications.quiet_hours',  '{"start":"22:00","end":"08:00","tz":"Asia/Kolkata"}', 'FND-NOT-7'),
  ('maintenance',                '{"enabled":false,"message_key":null,"starts_at":null,"ends_at":null}', 'A-23; shape from 08 A-23'),
  ('admin.lockout',              '{"max_failures":5,"lock_min":15}', '08 section 4.1.4 and B-11 [PROPOSED]'),
  ('ops.alert_inbox',            'null', '[MISSING] REQ-ADM-015 ops inbox; until set, ops alerts go to every active staff member with role ops (07 G-19, 08 B-16)'),
  ('discovery.search',           '{"similarity_threshold":0.3,"word_similarity_threshold":0.6}', 'SRS section 15 working decision; pg_trgm default thresholds as starting values [PROPOSED]'),
  ('moderation.image',           '{"min_confidence":80,"flag_categories":[]}', 'SRS section 29 D-29-7 [PROPOSED]; category list chosen by ops in week 4'),
  ('analytics.internal_user_ids', '[]', 'Team and test user ids excluded from every measure (SRS section 24; 13 section 4) [PROPOSED]'),
  ('limits.rate',                '{"otp_per_phone_24h":10,"otp_lock_24h_after_locks":3,"otp_verify_fail_per_ip_hour":30,"patch_me_per_hour":30,"email_verify_request_per_24h":5,"deletion_request_per_day":3,"data_export_per_day":1,"search_per_ip_min":60,"profile_read_per_ip_min":60,"file_create_per_hour":100,"messages_read_per_min":120,"leads_per_ip_hour":5,"authenticated_default_per_min":300,"public_default_per_ip_min":120,"events_per_min":120,"events_per_call":20,"events_call_max_bytes":32768}', '08 section 1.13 L-3 to L-32 not held in other keys; each value as marked there [PROPOSED]'),
  ('homeowner.budget_bands',     '[]',  '[MISSING] band values; empty until the founder supplies them'),
  ('legal.grievance_contact',    '{"placeholder":true}', '[MISSING] FND-CONS-6, counsel')
ON CONFLICT (key) DO NOTHING;
