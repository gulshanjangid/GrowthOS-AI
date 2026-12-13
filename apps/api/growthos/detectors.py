"""Deterministic risk rules and reviewable reactivation drafts."""

def scan(connection, org_id):
    connection.execute("""
        UPDATE opportunities SET status='resolved'
        WHERE org_id=%s AND status='open' AND rule IN ('overdue_invoice','uncontacted_lead','dormant_customer','duplicate_expense')
    """, (org_id,))
    return connection.execute("""
        WITH candidates AS (
            SELECT 'overdue_invoice' rule,i.id subject_id,
                   'Overdue invoice · ' || coalesce(c.name,i.external_id) title,
                   i.external_id || ' · ' || (current_date-i.due_on) || ' days overdue' detail,
                   CASE WHEN current_date-i.due_on >= 14 THEN 'high' ELSE 'medium' END priority,
                   i.amount_cents amount_cents
            FROM invoices i LEFT JOIN customers c ON (i.org_id,i.customer_id)=(c.org_id,c.id)
            WHERE i.org_id=%(org)s AND i.paid_on IS NULL AND i.due_on < current_date
            UNION ALL
            SELECT 'uncontacted_lead',id,'Follow up with ' || name,
                   coalesce(company, 'Sales pipeline') || ' · no contact in 7 days',
                   CASE WHEN value_cents>=500000 THEN 'high' ELSE 'medium' END,value_cents
            FROM leads
            WHERE org_id=%(org)s AND stage IN ('New','Qualified','Proposal')
              AND coalesce(last_contact_at,created_at::date) <= current_date-7
            UNION ALL
            SELECT 'dormant_customer',c.id,'Reactivate ' || c.name,
                   (current_date-max(o.ordered_on)) || ' days since last order',
                   'medium',NULL
            FROM customers c JOIN orders o ON (c.org_id,c.id)=(o.org_id,o.customer_id)
            WHERE c.org_id=%(org)s GROUP BY c.org_id,c.id
            HAVING max(o.ordered_on) <= current_date-45
            UNION ALL
            SELECT 'duplicate_expense',e.id,'Possible duplicate · ' || e.vendor,
                   e.category || ' · same vendor, date and amount as another record',
                   'low',e.amount_cents
            FROM expenses e
            WHERE e.org_id=%(org)s AND EXISTS (
              SELECT 1 FROM expenses other WHERE other.org_id=e.org_id
                AND other.vendor=e.vendor AND other.spent_on=e.spent_on
                AND other.amount_cents=e.amount_cents AND other.id<e.id
            )
        )
        INSERT INTO opportunities(org_id,rule,subject_id,title,detail,priority,amount_cents)
        SELECT %(org)s,rule,subject_id,title,detail,priority,amount_cents FROM candidates
        ON CONFLICT (org_id,rule,subject_id) DO UPDATE SET
            title=excluded.title,detail=excluded.detail,priority=excluded.priority,amount_cents=excluded.amount_cents,
            observed_at=now(),status=CASE WHEN opportunities.status='dismissed' THEN 'dismissed' ELSE 'open' END
        RETURNING status
    """, {"org": org_id}).fetchall()


def make_drafts(connection, org_id, run_id=None, limit=100) -> dict:
    candidates = connection.execute("""
        WITH latest AS (
            SELECT customer_id,max(ordered_on) activity_on,sum(amount_cents) lifetime_cents
            FROM orders WHERE org_id=%s AND ordered_on <= current_date GROUP BY customer_id
        )
        SELECT c.id,c.name,l.activity_on
        FROM latest l JOIN customers c ON c.id=l.customer_id AND c.org_id=%s
        WHERE c.contact_opt_in AND l.activity_on <= current_date-45 AND NOT EXISTS (
            SELECT 1 FROM approvals a
            WHERE a.org_id=c.org_id AND a.customer_id=c.id AND a.activity_on=l.activity_on
        )
        ORDER BY l.lifetime_cents DESC,c.id LIMIT %s
    """, (org_id, org_id, limit)).fetchall()
    created = 0
    for candidate in candidates:
        message = (
            f"Hi {candidate['name']} team,\n\n"
            "It’s been a little while since your last order. Is there anything we can help you "
            "with as you plan your next purchase? Reply if you’d like us to put together some options.\n\n"
            "Best,\nYour account team"
        )
        result = connection.execute("""
            INSERT INTO approvals(org_id,workflow_run_id,customer_id,activity_on,title,draft)
            VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING
        """, (org_id, run_id, candidate["id"], candidate["activity_on"],
              f"Reactivation draft for {candidate['name']}", message))
        created += result.rowcount
    return {"matched": len(candidates), "drafts_created": created}
