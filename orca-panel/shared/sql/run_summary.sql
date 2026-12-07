-- One row per run with its counts and last activity. The reader appends
-- ORDER_RUNS (all runs) or ' WHERE r.id = ?' (one run).
--
-- last_activity leaves out broadcasts: a message whose sender sent the same subject into two or more
-- other runs within a minute ("Owner rule: ..." posted into every run) says nothing about this run.
-- open_issues counts the failed and blocked tasks someone may still need to act on, as the page's
-- leftOpen() decides for one task: not redone (no later completed task of the run with the same
-- title, compared lower-cased A-Z and trimmed of spaces) and touched in the last 6 hours (created,
-- completed, a worker's dispatch, end or update, its presence, or a gate of the task).
SELECT r.id, r.objective, r.coordinator_handle, r.created_at, r.updated_at,
       strftime('%Y-%m-%d %H:%M:%f', r.created_at) AS created_key,
       (SELECT json_group_array(h.terminal_handle)
          FROM (SELECT terminal_handle FROM run_coordinator_handles
                 WHERE run_id = r.id ORDER BY first_bound_at) h) AS coordinator_handles,
       (SELECT json_group_object(status, n)
          FROM (SELECT status, count(*) AS n FROM tasks WHERE run_id = r.id GROUP BY status)) AS task_counts,
       (SELECT count(*) FROM dispatch_contexts dc
          JOIN worker_dispatches wd ON wd.dispatch_id = dc.id
         WHERE dc.run_id = r.id AND wd.state IN ('starting', 'ready', 'stopping')) AS active_workers,
       (SELECT count(*) FROM decision_gates g
         WHERE g.run_id = r.id AND g.status = 'pending') AS pending_gates,
       (SELECT max(t) FROM (
            SELECT max(strftime('%Y-%m-%d %H:%M:%f', m.created_at)) AS t FROM messages m
             WHERE m.run_id = r.id
               AND NOT (coalesce(m.subject, '') <> '' AND (
                    SELECT count(DISTINCT b.run_id) FROM messages b
                     WHERE b.type <> 'heartbeat' AND b.from_handle = m.from_handle
                       AND julianday(b.created_at) BETWEEN julianday(m.created_at) - 60.0 / 86400
                                                       AND julianday(m.created_at) + 60.0 / 86400
                       AND b.subject = m.subject AND b.run_id <> m.run_id) >= 2)
            UNION ALL SELECT max(strftime('%Y-%m-%d %H:%M:%f', t.created_at)) FROM tasks t
             WHERE t.run_id = r.id
            UNION ALL SELECT max(strftime('%Y-%m-%d %H:%M:%f', d.created_at)) FROM dispatch_contexts d
             WHERE d.run_id = r.id)) AS last_activity,
       (SELECT json_object('failed', coalesce(sum(t.status = 'failed'), 0),
                           'blocked', coalesce(sum(t.status = 'blocked'), 0))
          FROM tasks t
         WHERE t.run_id = r.id AND t.status IN ('failed', 'blocked')
           AND NOT EXISTS (
                SELECT 1 FROM tasks u
                 WHERE u.run_id = t.run_id AND u.id <> t.id AND u.status = 'completed'
                   AND trim(lower(coalesce(nullif(t.task_title, ''), t.display_name, '')), ' ') <> ''
                   AND trim(lower(coalesce(nullif(u.task_title, ''), u.display_name, '')), ' ')
                     = trim(lower(coalesce(nullif(t.task_title, ''), t.display_name, '')), ' ')
                   AND julianday(u.created_at) > julianday(t.created_at))
           AND (SELECT max(x) FROM (
                SELECT julianday(t.created_at) AS x
                UNION ALL SELECT julianday(t.completed_at)
                UNION ALL SELECT max(max(coalesce(julianday(dc.created_at), 0), coalesce(julianday(dc.dispatched_at), 0),
                                         coalesce(julianday(dc.completed_at), 0), coalesce(julianday(wd.updated_at), 0),
                                         coalesce(julianday(wp.updated_at), 0)))
                  FROM dispatch_contexts dc
                  LEFT JOIN worker_dispatches wd ON wd.dispatch_id = dc.id
                  LEFT JOIN worker_presence wp ON wp.dispatch_id = dc.id
                 WHERE dc.task_id = t.id
                UNION ALL SELECT max(max(coalesce(julianday(g.created_at), 0), coalesce(julianday(g.resolved_at), 0)))
                  FROM decision_gates g WHERE g.task_id = t.id)) >= julianday('now') - 0.25) AS open_issues
  FROM runs r
