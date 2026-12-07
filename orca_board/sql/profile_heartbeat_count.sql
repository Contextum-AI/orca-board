-- Profiles: how many heartbeats the runs of 'win' hold. Orca versions whose workers send none make the
-- stalled threshold fall back to a long presence-only limit (thresholds.derive).
-- Follows profile_window.
SELECT count(*) FROM messages WHERE type = 'heartbeat' AND run_id IN (SELECT id FROM win)
