-- Seed 078 (G-16, Track G realtime canvas). `features.canvas_realtime` is stored off; its registry entry
-- has no testingDefault, so local reads it on. Staging reads it on too, but no realtime service is
-- deployed (D-G-06): without REALTIME_PUBLIC_URL and REALTIME_SECRET the ticket route answers 503 and
-- the canvas stays on the G-15 save path. Idempotent; no personal data.
-- `realtime` values, set at build from the local measurement in docs/canvas/G-16-RECORD.md:
-- ticket life 120 s (the client refreshes before it ends), idle disconnect 600 s, message cap 1 MB,
-- 20 connections per canvas, and the fallback note after 5 s without a connection.
INSERT INTO settings (key, value, description) VALUES
  ('features.canvas_realtime', '{"enabled":false}',
   'Creative Canvas realtime (G-16): live edits, cursors and selections through the realtime service'),
  ('realtime', '{"ticket_ttl_seconds":120,"idle_disconnect_seconds":600,"max_message_bytes":1048576,"max_connections_per_document":20,"fallback_after_seconds":5}',
   'Canvas realtime (G-16): ticket life, idle disconnect, message cap, connections per canvas, fallback delay')
ON CONFLICT (key) DO NOTHING;
