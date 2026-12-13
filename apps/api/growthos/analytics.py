from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from uuid import UUID

from .auth import need
from .db import Actor, audit, tenant, usage
from .detectors import scan

router = APIRouter(tags=["Business intelligence"])

RULES = {
    "overdue_invoice": "Overdue invoice",
    "uncontacted_lead": "Missed follow-up",
    "dormant_customer": "Reactivation",
    "duplicate_expense": "Possible duplicate",
}


def opportunities(connection, org_id, limit=100, include_closed=False):
    rows = connection.execute("""
        SELECT id,rule,title,detail,priority,amount_cents,status,observed_at
        FROM opportunities WHERE org_id=%s AND (%s OR status='open')
        ORDER BY (status='open') DESC,(priority='high') DESC,
                 coalesce(amount_cents,0) DESC,title,id LIMIT %s
    """, (org_id, include_closed, limit)).fetchall()
    return [{**row, "label": RULES.get(row["rule"], row["rule"])} for row in rows]


def totals(connection, org_id, start, end):
    return connection.execute("""
        SELECT
          coalesce((SELECT sum(amount_cents) FROM invoices WHERE org_id=%(org)s AND paid_on BETWEEN %(start)s AND %(end)s),0)::bigint revenue,
          coalesce((SELECT sum(amount_cents) FROM expenses WHERE org_id=%(org)s AND spent_on BETWEEN %(start)s AND %(end)s),0)::bigint expenses,
          (SELECT count(*) FROM leads WHERE org_id=%(org)s AND created_at::date BETWEEN %(start)s AND %(end)s) leads
    """, {"org": org_id, "start": start, "end": end}).fetchone()


def metric(current, previous):
    return {"value": current, "change": round((current-previous) / abs(previous) * 100, 1) if previous else None}


@router.get("/dashboard")
def dashboard(days: int = 30, user: Actor = Depends(need("read"))):
    if days not in {30, 60, 90}:
        raise HTTPException(422, "Select a 30, 60 or 90 day period")
    today = datetime.now(UTC).date()
    start = today-timedelta(days=days-1)
    with tenant(user) as connection:
        current = totals(connection, user.org_id, start, today)
        previous = totals(connection, user.org_id, start-timedelta(days=days), start-timedelta(days=1))
        buckets = connection.execute("""
            WITH bounds AS (
                SELECT %(start)s::date+(i*%(days)s/7) start_on,
                    %(start)s::date+((i+1)*%(days)s/7)-1 end_on
                FROM generate_series(0,6) i
            )
            SELECT start_on date,
                coalesce((SELECT sum(amount_cents) FROM invoices
                          WHERE org_id=%(org)s AND paid_on BETWEEN start_on AND end_on),0)::bigint revenue,
                coalesce((SELECT sum(amount_cents) FROM expenses
                          WHERE org_id=%(org)s AND spent_on BETWEEN start_on AND end_on),0)::bigint expenses
            FROM bounds ORDER BY start_on
        """, {"start": start, "days": days, "org": user.org_id}).fetchall()
        summary = connection.execute("""
            SELECT
                (SELECT count(*) FROM approvals WHERE org_id=%(org)s AND status='pending') pending,
                (SELECT count(*) FROM opportunities WHERE org_id=%(org)s AND status='open') opportunity_count,
                (SELECT count(*) FROM customers WHERE org_id=%(org)s) customers,
                (SELECT count(DISTINCT customer_id) FROM orders WHERE org_id=%(org)s AND ordered_on BETWEEN current_date-44 AND current_date) active_customers,
                (SELECT count(*) FROM invoices WHERE org_id=%(org)s AND paid_on IS NULL AND due_on < current_date) overdue_count,
                coalesce((SELECT sum(amount_cents) FROM invoices WHERE org_id=%(org)s AND paid_on IS NULL AND due_on < current_date),0)::bigint overdue_amount,
                (SELECT count(*) FROM workflow_runs WHERE org_id=%(org)s AND status IN ('queued','running')) active_runs,
                (SELECT count(*) FROM invoices WHERE org_id=%(org)s) invoices,
                (SELECT count(*) FROM expenses WHERE org_id=%(org)s) expense_records
        """, {"org": user.org_id}).fetchone()
        recent = opportunities(connection, user.org_id, limit=5)
    return {
        "period": {"start": start, "end": today, "days": days},
        "metrics": {
            "revenue": metric(current["revenue"], previous["revenue"]),
            "expenses": metric(current["expenses"], previous["expenses"]),
            "profit": metric(current["revenue"]-current["expenses"], previous["revenue"]-previous["expenses"]),
            "leads": metric(current["leads"], previous["leads"]),
        },
        "series": buckets, "summary": summary, "opportunities": recent,
    }


@router.get("/opportunities")
def list_opportunities(user: Actor = Depends(need("read"))):
    with tenant(user) as connection:
        return opportunities(connection, user.org_id, include_closed=True)


@router.post("/opportunities/scan")
def run_scan(user: Actor = Depends(need("recommend"))):
    with tenant(user) as connection:
        # Serialize user-triggered scans per org so resolving and detecting are atomic.
        connection.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (str(user.org_id),))
        results = scan(connection, user.org_id)
        count = sum(row["status"] == "open" for row in results)
        audit(connection, user.org_id, user.user_id, "revenue.scan", user.org_id, {"open": count})
        usage(connection, user.org_id, "revenue_scan")
        return {"open": count}


@router.post("/opportunities/{id}/dismiss")
def dismiss(id: UUID, user: Actor = Depends(need("write"))):
    with tenant(user) as connection:
        result = connection.execute(
            "UPDATE opportunities SET status='dismissed' WHERE org_id=%s AND id=%s AND status='open'",
            (user.org_id, id),
        )
        if not result.rowcount:
            raise HTTPException(404, "Open opportunity not found")
        audit(connection, user.org_id, user.user_id, "opportunity.dismissed", id)
    return {"status": "dismissed"}


@router.get("/finance")
def finance(user: Actor = Depends(need("read"))):
    with tenant(user) as connection:
        invoices = connection.execute("""
            SELECT i.id,i.external_id,i.amount_cents,i.issued_on,i.due_on,i.paid_on,c.name customer
            FROM invoices i LEFT JOIN customers c ON (c.org_id,c.id)=(i.org_id,i.customer_id)
            WHERE i.org_id=%s ORDER BY i.paid_on IS NULL DESC,i.due_on DESC,i.id LIMIT 200
        """, (user.org_id,)).fetchall()
        expenses = connection.execute("""
            SELECT id,external_id,vendor,category,amount_cents,spent_on FROM expenses
            WHERE org_id=%s ORDER BY spent_on DESC,id LIMIT 200
        """, (user.org_id,)).fetchall()
    return {"invoices": invoices, "expenses": expenses}


@router.get("/customers")
def customers(user: Actor = Depends(need("read"))):
    with tenant(user) as connection:
        return connection.execute("""
            SELECT c.id,c.name,c.email,c.segment,c.contact_opt_in,
                   count(o.id) order_count,coalesce(sum(o.amount_cents),0)::bigint lifetime_cents,
                   max(o.ordered_on) last_order
            FROM customers c LEFT JOIN orders o ON (c.org_id,c.id)=(o.org_id,o.customer_id)
            WHERE c.org_id=%s GROUP BY c.org_id,c.id ORDER BY c.name,c.id LIMIT 200
        """, (user.org_id,)).fetchall()
