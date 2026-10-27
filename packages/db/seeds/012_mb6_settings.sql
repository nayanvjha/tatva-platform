-- Settings added in MB-6 (content operations). Idempotent; runs in every environment. No personal data, no secrets.
-- `moderation.rights_ack_hours` and `moderation.rights_resolve_hours`: the rights-holder clocks of a removal
-- request (21/07 section 9.3). PROPOSED 24 and 72; counsel confirms against intermediary safe-harbour practice.
-- `features.licensed_content`: OD-01 option B switch, off. Nothing external is loaded while it is off, and the
-- J-34 licence review sweep exits at once.
INSERT INTO settings (key, value, description) VALUES
  ('moderation.rights_ack_hours',     '24',
   'MB-6 (21/07 section 9.3): hours to acknowledge a rights-holder notice; PROPOSED, counsel to confirm'),
  ('moderation.rights_resolve_hours', '72',
   'MB-6 (21/07 section 9.3): hours to resolve a rights-holder notice; PROPOSED, counsel to confirm'),
  ('features.licensed_content',       '{"enabled":false}',
   'MB-6 (OD-01 option B): licensed inspiration content; off, nothing external is loaded')
ON CONFLICT (key) DO NOTHING;
