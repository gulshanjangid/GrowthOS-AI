import os
import time
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import psycopg
import pytest
from psycopg.errors import ForeignKeyViolation, InsufficientPrivilege
from psycopg.rows import dict_row

from growthos.db import scope
from growthos.worker import WORKER_URL, tick
from conftest import PASSWORD, make_client, send_csv, signup


def utc_days_ago(days=0):
    return (datetime.now(UTC).date() - timedelta(days=days)).isoformat()


def test_inspection_and_session_security(client):
    assert client.get("/dashboard").status_code == 401
    assert client.post("/auth/demo", headers={"X-GrowthOS-Request": "0"}).status_code == 403
    signup(client)
    assert "execute" in client.get("/auth/me").json()["permissions"]
    token = client.cookies.get("growthos_session")
    assert len(token) >= 40
    assert client.post("/auth/logout").status_code == 200
    client.cookies.set("growthos_session", token)
    assert client.get("/auth/me").status_code == 401


def test_csv_cash_reporting_and_replay(client):
    signup(client)
    today = utc_days_ago()
    invoice_rows = "external_id,amount,issued_on,due_on,paid_on\n"
    paid = f"PAID-1,299.25,{today},{today},{today}\n"
    invalid = invoice_rows + paid + "BROKEN-1,7.999,2024-01-01,2024-01-01,\n"
    assert send_csv(client, "invoices", invalid).status_code == 422
    assert client.get("/finance").json()["invoices"] == []
    assert send_csv(client, "invoices", invoice_rows + paid).status_code == 201
    assert send_csv(client, "invoices", invoice_rows + paid).status_code == 201
    assert send_csv(client, "expenses", f"external_id,vendor,category,amount,spent_on\nEXP1,Vendor,Service,35.15,{today}\n").status_code == 201
    dashboard = client.get("/dashboard").json()
    assert dashboard["metrics"]["revenue"]["value"] == 29925
    assert dashboard["metrics"]["profit"]["value"] == 26410
    assert sum(point["revenue"] for point in dashboard["series"]) == 29925
    assert len(client.get("/finance").json()["invoices"]) == 1
    assert sum(item["quantity"] for item in client.get("/settings").json()["usage"]) == 3


def test_revenue_rules_dismiss_idempotency(client):
    signup(client)
    assert send_csv(client, "invoices", "external_id,amount,issued_on,due_on\nOLD,100.31,2024-01-01,2024-02-01\n").status_code == 201
    assert client.post("/opportunities/scan").json()["open"] == 1
    row = client.get("/opportunities").json()[0]
    assert row["amount_cents"] == 10031
    assert row["priority"] == "high"
    assert client.post(f"/opportunities/{row['id']}/dismiss").status_code == 200
    assert client.post("/opportunities/scan").json()["open"] == 0
    assert client.get("/opportunities").json()[0]["status"] == "dismissed"


def test_tenant_boundary_api_and_database(client):
    first = signup(client, org="First organization")
    assert send_csv(client, "customers", "external_id,name\nC1,First customer\n").status_code == 201
    customer_id = client.get("/customers").json()[0]["id"]
    document = client.post("/brain/documents", files={"file": ("unique.txt", "Confidential sequence orchid cobalt", "text/plain")}).json()
    other = make_client()
    try:
        second = signup(other, org="Second organization")
        assert other.get("/customers").json() == []
        assert other.delete(f"/brain/documents/{document['id']}").status_code == 404
        assert other.post("/brain/query", json={"mode": "search", "question": "orchid cobalt"}).json()["evidence"] == []
        assert other.post("/auth/switch", json={"org_id": first}).status_code == 404
        db_url = os.getenv("DATABASE_URL", "postgresql://growth_app:local-app-demo@127.0.0.1:5544/growthos")
        with psycopg.connect(db_url, options="-c search_path=growth,public") as connection:
            with connection.transaction():
                assert connection.execute("SELECT count(*) FROM customers").fetchone() == (0,)
            with connection.transaction():
                scope(connection, UUID(second))
                assert connection.execute("SELECT name FROM customers WHERE id=%s", (customer_id,)).fetchone() is None
                with pytest.raises(InsufficientPrivilege), connection.transaction():
                    connection.execute("INSERT INTO customers(org_id,name) VALUES (%s,'Denied')", (first,))
                with pytest.raises(ForeignKeyViolation), connection.transaction():
                    connection.execute("""
                        INSERT INTO orders(org_id,external_id,customer_id,amount_cents,ordered_on)
                        VALUES (%s,'denied',%s,200,current_date)
                    """, (second, customer_id))
            with connection.transaction():
                assert connection.execute("SELECT count(*) FROM customers").fetchone() == (0,)
    finally:
        other.close()


def test_invited_viewer_permissions_and_one_time_link(client):
    signup(client)
    email = f"{uuid4().hex}@example.com"
    invited = client.post("/team/invite", json={"email": email, "role": "viewer"})
    assert invited.status_code == 201, invited.text
    form = {"name": "Viewer Member", "email": email, "password": PASSWORD, "token": invited.json()["token"]}
    viewer = make_client()
    try:
        accepted = viewer.post("/team/accept", json=form)
        assert accepted.status_code == 200, accepted.text
        assert viewer.get("/auth/me").json()["permissions"] == ["read"]
        assert viewer.get("/dashboard").status_code == 200
        assert viewer.post("/opportunities/scan").status_code == 403
        assert viewer.post("/team/invite", json={"email": email, "role": "admin"}).status_code == 403
        assert viewer.post(f"/approvals/{uuid4()}/export").status_code == 403
        assert viewer.post("/team/accept", json=form).status_code == 404
    finally:
        viewer.close()


def test_workflow_idempotency_and_approval_gate(client):
    signup(client)
    assert send_csv(
        client, "customers", "external_id,name,contact_opt_in\nC1,Consenting,TRUE\nC2,Other,FALSE\n"
    ).status_code == 201
    order_data = "external_id,customer_external_id,amount,ordered_on\n"
    assert send_csv(client, "orders", order_data + f"O1,C1,400,{utc_days_ago(48)}\nO2,C2,800,{utc_days_ago(64)}\n").status_code == 201
    form = {"key": str(uuid4())}
    first = client.post("/workflows/reactivation/run", json=form)
    assert first.status_code == 202, first.text
    assert client.post("/workflows/reactivation/run", json=form).json()["id"] == first.json()["id"]
    with psycopg.connect(WORKER_URL, autocommit=True, row_factory=dict_row, options="-c search_path=growth,public") as worker:
        for _ in range(30):
            tick(worker)
            runs = client.get("/workflows").json()["runs"]
            if runs[0]["status"] == "succeeded":
                break
            time.sleep(.1)
    assert runs[0]["summary"] == {"matched": 1, "drafts_created": 1}, runs
    approval, = client.get("/approvals").json()
    assert approval["customer"] == "Consenting"
    url = f"/approvals/{approval['id']}"
    assert client.post(url + "/export").status_code == 409
    assert client.post(url + "/decision", json={"decision": "approved", "note": "Reviewed"}).status_code == 200
    assert client.post(url + "/decision", json={"decision": "rejected"}).status_code == 409
    assert client.post(url + "/export").json()["draft"] == approval["draft"]
    assert send_csv(client, "orders", order_data + f"O3,C1,50,{utc_days_ago()}\n").status_code == 201
    assert client.post(url + "/export").status_code == 409
    assert any(item["action"] == "approval.exported" for item in client.get("/settings").json()["audit"])


def test_document_evidence_and_deletion(client):
    signup(client)
    file = {"file": ("policy.md", "Policy: Review all marketing drafts with the legal team.", "text/markdown")}
    created = client.post("/brain/documents", files=file)
    assert created.status_code == 201, created.text
    assert client.post("/brain/documents", files=file).json()["duplicate"] is True
    evidence = client.post("/brain/query", json={"mode": "search", "question": "marketing drafts"}).json()["evidence"]
    assert len(evidence) == 1 and evidence[0]["title"] == "policy.md"
    assert evidence[0]["id"].startswith(created.json()["id"] + ":")
    assert client.delete("/brain/documents/" + created.json()["id"]).status_code == 200
    assert client.get("/brain").json()["documents"] == []


def test_demo_labels_tools_and_notifications(client):
    created = client.post("/auth/demo")
    assert created.status_code == 201, created.text
    assert client.get("/auth/me").json()["demo"] is True
    assert client.get("/dashboard").json()["metrics"]["revenue"]["value"] > 0
    assert not client.get("/brain").json()["answer_available"]
    assert client.post("/brain/query", json={"mode": "answer", "question": "Show our policy"}).status_code == 409
    assert all(item["status"] == "awaiting_configuration" for item in client.get("/integrations").json())
    notifications = client.get("/notifications").json()
    assert client.post(f"/notifications/{notifications[0]['id']}/read").status_code == 200
    assert client.get("/notifications").json()[0]["read"] is True
