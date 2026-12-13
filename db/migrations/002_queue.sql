SET search_path TO growth, public;

-- Bounded definer functions let the worker find jobs across tenants without giving
-- its login a general RLS bypass. All job processing uses a tenant transaction.
CREATE FUNCTION schedule_workflows() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, growth AS $$
    WITH due AS (
        SELECT org_id,id,next_run_at,interval_hours
        FROM workflows WHERE next_run_at <= now() AND interval_hours IS NOT NULL
        ORDER BY next_run_at LIMIT 100 FOR UPDATE SKIP LOCKED
    ), scheduled AS (
        INSERT INTO workflow_runs (org_id,workflow_id,idempotency_key)
        SELECT org_id,id,'schedule:' || extract(epoch FROM next_run_at)::bigint
        FROM due ON CONFLICT DO NOTHING
    )
    UPDATE workflows w SET next_run_at = now() + make_interval(hours => d.interval_hours)
    FROM due d WHERE w.org_id=d.org_id AND w.id=d.id;
$$;

CREATE FUNCTION claim_workflow() RETURNS TABLE(org_id uuid, run_id uuid, lease_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, growth AS $$
    WITH exhausted AS (
        SELECT r.org_id,r.id FROM workflow_runs r
        WHERE r.status='running' AND r.eligible_at <= now() AND r.attempts >= 3
        ORDER BY r.eligible_at LIMIT 100 FOR UPDATE SKIP LOCKED
    ), expired AS (
        UPDATE workflow_runs r SET status='failed',finished_at=now(),lease_id=NULL,error='Worker lease expired'
        FROM exhausted e WHERE r.org_id=e.org_id AND r.id=e.id
    ), picked AS (
        SELECT r.org_id,r.id FROM workflow_runs r
        WHERE r.status IN ('queued','running') AND r.eligible_at <= now() AND r.attempts < 3
        ORDER BY r.eligible_at,r.created_at LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE workflow_runs r
    SET status='running',attempts=r.attempts+1,lease_id=gen_random_uuid(),
        started_at=coalesce(r.started_at,now()),eligible_at=now()+interval '2 minutes'
    FROM picked p WHERE p.org_id=r.org_id AND p.id=r.id
    RETURNING r.org_id,r.id,r.lease_id;
$$;

REVOKE ALL ON FUNCTION schedule_workflows(), claim_workflow() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION schedule_workflows(), claim_workflow() TO growth_worker;
