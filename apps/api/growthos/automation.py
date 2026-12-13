from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field

from .auth import Form, need
from .db import Actor, audit, notify, tenant, usage

router = APIRouter(tags=["Workflow and approvals"])


class Schedule(Form):
    frequency: str = Field(pattern="^(manual|daily|weekly)$")


class RunRequest(Form):
    key: UUID


class Decision(Form):
    decision: str = Field(pattern="^(approved|rejected)$")
    note: str = Field(default="", max_length=500)


STEPS = [
    {"title": "Manual or scheduled trigger", "type": "Trigger", "description": "Start on demand, daily, or weekly."},
    {"title": "Check purchase inactivity", "type": "Condition", "description": "Find opted-in customers with no purchase in 45 days and prioritize by recorded order value."},
    {"title": "Prepare personalized draft", "type": "Action", "description": "Prepare a reviewable message using the customer’s name and verified inactivity."},
    {"title": "Request human approval", "type": "Approval", "description": "Route drafts to authorized reviewers. Review decisions are recorded in the audit log."},
]


@router.get("/workflows")
def workflows(user: Actor = Depends(need("read"))):
    with tenant(user) as connection:
        template = connection.execute("SELECT * FROM workflows WHERE org_id=%s AND slug='reactivation'", (user.org_id,)).fetchone()
        runs = connection.execute("""
            SELECT id,status,attempts,started_at,finished_at,summary,error,created_at
            FROM workflow_runs WHERE org_id=%s ORDER BY created_at DESC LIMIT 50
        """, (user.org_id,)).fetchall()
    return {"workflow": template, "steps": STEPS, "runs": runs}


@router.post("/workflows/reactivation/schedule")
def schedule(form: Schedule, user: Actor = Depends(need("manage"))):
    hours = {"daily": 24, "weekly": 168}.get(form.frequency)
    next_run = datetime.now(UTC) + timedelta(hours=hours) if hours else None
    with tenant(user) as connection:
        connection.execute(
            "UPDATE workflows SET interval_hours=%s,next_run_at=%s WHERE org_id=%s AND slug='reactivation'",
            (hours, next_run, user.org_id),
        )
        audit(connection, user.org_id, user.user_id, "workflow.schedule_changed", "reactivation", {"frequency": form.frequency})
    return {"frequency": form.frequency, "next_run_at": next_run}


@router.post("/workflows/reactivation/run", status_code=202)
def enqueue(form: RunRequest, user: Actor = Depends(need("recommend"))):
    with tenant(user) as connection:
        workflow = connection.execute(
            "SELECT id FROM workflows WHERE org_id=%s AND slug='reactivation' FOR UPDATE", (user.org_id,)
        ).fetchone()
        existing = connection.execute("""
            SELECT id,status FROM workflow_runs WHERE org_id=%s AND workflow_id=%s AND idempotency_key=%s
        """, (user.org_id, workflow["id"], str(form.key))).fetchone()
        if existing:
            return existing
        active = connection.execute("""
            SELECT id FROM workflow_runs WHERE org_id=%s AND workflow_id=%s AND status IN ('queued','running') LIMIT 1
        """, (user.org_id, workflow["id"])).fetchone()
        if active:
            raise HTTPException(409, "A reactivation run is already queued or running")
        run = connection.execute("""
            INSERT INTO workflow_runs(org_id,workflow_id,requested_by,idempotency_key)
            VALUES (%s,%s,%s,%s) RETURNING id,status
        """, (user.org_id, workflow["id"], user.user_id, str(form.key))).fetchone()
        audit(connection, user.org_id, user.user_id, "workflow.queued", run["id"], {"template": "reactivation"})
    return run


@router.get("/approvals")
def approvals(user: Actor = Depends(need("read"))):
    with tenant(user) as connection:
        return connection.execute("""
            SELECT a.id,a.title,a.draft,a.status,a.created_at,a.decided_at,a.decision_note,a.workflow_run_id,
                c.name customer,c.contact_opt_in,a.activity_on,
                (SELECT count(*) FROM orders o WHERE o.org_id=a.org_id AND o.customer_id=a.customer_id
                 AND a.status='approved' AND o.ordered_on>a.decided_at::date) subsequent_orders
            FROM approvals a JOIN customers c ON (a.org_id,a.customer_id)=(c.org_id,c.id)
            WHERE a.org_id=%s ORDER BY (a.status='pending') DESC,a.created_at DESC,a.id LIMIT 100
        """, (user.org_id,)).fetchall()


@router.post("/approvals/{id}/decision")
def decide(id: UUID, form: Decision, user: Actor = Depends(need("approve"))):
    with tenant(user) as connection:
        record = connection.execute("""
            SELECT a.status,c.contact_opt_in,
                (SELECT max(o.ordered_on) FROM orders o WHERE o.org_id=a.org_id AND o.customer_id=a.customer_id) latest,
                a.activity_on
            FROM approvals a JOIN customers c ON (a.org_id,a.customer_id)=(c.org_id,c.id)
            WHERE a.org_id=%s AND a.id=%s FOR UPDATE OF a
        """, (user.org_id, id)).fetchone()
        if not record:
            raise HTTPException(404, "Approval request not found")
        if record["status"] != "pending":
            raise HTTPException(409, "This approval has already been decided")
        if form.decision == "approved" and (not record["contact_opt_in"] or record["latest"] != record["activity_on"]):
            raise HTTPException(409, "Customer consent or purchase history changed. Reject this draft and run the workflow again.")
        decision = connection.execute("""
            UPDATE approvals SET status=%s,decided_at=now(),decided_by=%s,decision_note=%s
            WHERE org_id=%s AND id=%s RETURNING status,decided_at
        """, (form.decision, user.user_id, form.note, user.org_id, id)).fetchone()
        audit(connection, user.org_id, user.user_id, "approval." + form.decision, id)
        notify(connection, user.org_id, "Draft " + form.decision, "A teammate recorded a reactivation draft decision.", "approvals")
    return decision


@router.post("/approvals/{id}/export")
def export_draft(id: UUID, user: Actor = Depends(need("execute"))):
    with tenant(user) as connection:
        approved = connection.execute("""
            SELECT a.draft FROM approvals a JOIN customers c ON (a.org_id,a.customer_id)=(c.org_id,c.id)
            WHERE a.org_id=%s AND a.id=%s AND a.status='approved' AND c.contact_opt_in
              AND a.activity_on=(SELECT max(o.ordered_on) FROM orders o
                  WHERE o.org_id=a.org_id AND o.customer_id=a.customer_id)
        """, (user.org_id, id)).fetchone()
        if not approved:
            raise HTTPException(409, "An approved draft with current consent and purchase history is required")
        audit(connection, user.org_id, user.user_id, "approval.exported", id)
    return approved
