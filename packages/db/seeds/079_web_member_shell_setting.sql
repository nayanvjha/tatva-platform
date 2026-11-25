-- Seed 066 (G-03, Track G front door). The web member shell switch.
-- The signed-in web shell (left rail, /home, /projects, /library, /notifications, /account) is
-- built and shipped off: the registry entry `web_member_shell` has testingDefault false, so this
-- stored switch decides in every environment, including staging. The web host also needs
-- WEB_MEMBER_SIGNIN=on. Turn on only when the founder asks. Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('features.web_member_shell', '{"enabled":false}',
   'Member area on the web (G-03): the signed-in rail and /home, /projects, /library, /notifications, /account; off until the founder turns it on')
ON CONFLICT (key) DO NOTHING;
