"""Durable PostgreSQL worker. A lease fences retries and stale workers."""
import logging
import os
import time

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from .db import audit, notify, scope, usage
from .detectors import make_drafts

LOG = logging.getLogger(__name__)
WORKER_URL = os.getenv("DATABASE_WORKER_URL", "postgresql://growth_worker:local-worker-demo@127.0.0.1:5544/growthos")


def tick(connection):
    with connection.transaction():
        connection.execute("SELECT schedule_workflows()")
        claim = connection.execute("SELECT * FROM claim_workflow()").fetchone()
    if not claim:
        return False
    try:
        with connection.transaction():
            scope(connection, claim["org_id"])
            job = connection.execute("""
                SELECT requested_by FROM workflow_runs
                WHERE org_id=%s AND id=%s AND lease_id=%s AND status='running' FOR UPDATE
            """, (claim["org_id"], claim["run_id"], claim["lease_id"])).fetchone()
            if not job:
                return True
            report = make_drafts(connection, claim["org_id"], claim["run_id"])
            connection.execute("""
                UPDATE workflow_runs SET status='succeeded',summary=%s,finished_at=now(),lease_id=NULL,error=NULL
                WHERE org_id=%s AND id=%s AND lease_id=%s
            """, (Jsonb(report), claim["org_id"], claim["run_id"], claim["lease_id"]))
            audit(connection, claim["org_id"], job["requested_by"], "workflow.succeeded", claim["run_id"], report)
            usage(connection, claim["org_id"], "workflow_runs")
            if report["drafts_created"]:
                notify(connection, claim["org_id"], "Reactivation drafts ready",
                       f"{report['drafts_created']} drafts are waiting for review.", "approvals")
    except Exception:
        LOG.exception("Workflow run %s failed", claim["run_id"])
        with connection.transaction():
            scope(connection, claim["org_id"])
            failure = connection.execute("""
                UPDATE workflow_runs SET status=CASE WHEN attempts>=3 THEN 'failed' ELSE 'queued' END,
                    eligible_at=now()+make_interval(secs=>power(2,attempts)::integer * 5),
                    finished_at=CASE WHEN attempts>=3 THEN now() END,
                    error='Workflow processing failed; see worker logs',lease_id=NULL
                WHERE org_id=%s AND id=%s AND lease_id=%s RETURNING status,attempts
            """, (claim["org_id"], claim["run_id"], claim["lease_id"])).fetchone()
            if failure:
                audit(connection, claim["org_id"], None, "workflow.attempt_failed", claim["run_id"], failure)
    return True


def run():
    logging.basicConfig(level=logging.INFO)
    while True:
        try:
            with psycopg.connect(
                WORKER_URL, autocommit=True, row_factory=dict_row,
                options="-c search_path=growth,public -c timezone=UTC -c statement_timeout=20000", connect_timeout=5,
            ) as connection:
                LOG.info("Workflow worker ready")
                maintenance_due = 0.0
                while True:
                    if time.monotonic() >= maintenance_due:
                        connection.execute("SELECT * FROM prune_demo_data()")
                        maintenance_due = time.monotonic() + 3600
                    if not tick(connection):
                        time.sleep(2)
        except psycopg.Error:
            LOG.exception("Worker database connection unavailable")
            time.sleep(5)


if __name__ == "__main__":
    run()
