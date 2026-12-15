import { query } from '../config/db.js';

export async function listEvaluationRuns(workspaceId, limit = 50) {
  const { rows } = await query(
    `SELECT er.*,
            COALESCE(
              json_agg(
                json_build_object(
                  'id', em.id,
                  'name', em.metric_name,
                  'value', em.metric_value,
                  'unit', em.unit,
                  'sampleCount', em.sample_count,
                  'details', em.details
                ) ORDER BY em.metric_name ASC
              ) FILTER (WHERE em.id IS NOT NULL),
              '[]'::json
            ) AS metrics
       FROM evaluation_runs er
       LEFT JOIN evaluation_metrics em ON em.run_id = er.id
      WHERE (er.workspace_id = $1 OR er.workspace_id IS NULL)
      GROUP BY er.id
      ORDER BY er.created_at DESC
      LIMIT $2`,
    [workspaceId, Math.min(Number(limit) || 50, 200)],
  );
  return rows;
}

export async function getEvaluationRun(runId, workspaceId) {
  const { rows } = await query(
    `SELECT er.*,
            COALESCE(
              json_agg(
                json_build_object(
                  'id', em.id,
                  'name', em.metric_name,
                  'value', em.metric_value,
                  'unit', em.unit,
                  'sampleCount', em.sample_count,
                  'details', em.details
                ) ORDER BY em.metric_name ASC
              ) FILTER (WHERE em.id IS NOT NULL),
              '[]'::json
            ) AS metrics
       FROM evaluation_runs er
       LEFT JOIN evaluation_metrics em ON em.run_id = er.id
      WHERE er.id = $1 AND (er.workspace_id = $2 OR er.workspace_id IS NULL)
      GROUP BY er.id`,
    [runId, workspaceId],
  );
  return rows[0] || null;
}

export async function markRunFailed(runId, errorMessage) {
  await query(
    `UPDATE evaluation_runs
        SET status = 'failed', error_message = $2, completed_at = NOW()
      WHERE id = $1`,
    [runId, String(errorMessage).slice(0, 1000)],
  );
}
