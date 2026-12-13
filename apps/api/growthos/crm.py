from datetime import UTC, date, datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import EmailStr, Field

from .auth import Form, need
from .db import Actor, audit, tenant

router = APIRouter(tags=["Sales CRM"])
Stage = Literal["New", "Qualified", "Proposal", "Won", "Lost"]
WEIGHTS = {"New": 10, "Qualified": 35, "Proposal": 65, "Won": 100, "Lost": 0}


class Lead(Form):
    name: str = Field(min_length=2, max_length=150)
    email: EmailStr | None = None
    company: str = Field(default="", max_length=150)
    source: str = Field(default="", max_length=100)
    stage: Stage = "New"
    value_cents: int = Field(default=0, ge=0, le=100_000_000_000)


class StageChange(Form):
    stage: Stage


class FollowUp(Form):
    title: str = Field(min_length=2, max_length=150)
    due_on: date


@router.get("/leads")
def leads(user: Actor = Depends(need("read"))):
    with tenant(user) as connection:
        rows = connection.execute("""
            SELECT id,name,email,company,source,stage,value_cents,last_contact_at,created_at
            FROM leads WHERE org_id=%s ORDER BY created_at DESC,id LIMIT 300
        """, (user.org_id,)).fetchall()
        grouped = connection.execute("""
            SELECT stage,count(*) total,coalesce(sum(value_cents),0)::bigint value
            FROM leads WHERE org_id=%s GROUP BY stage
        """, (user.org_id,)).fetchall()
        tasks = connection.execute("""
            SELECT t.id,t.lead_id,t.title,t.due_on,t.completed_at,l.name lead
            FROM tasks t JOIN leads l ON (l.org_id,l.id)=(t.org_id,t.lead_id)
            WHERE t.org_id=%s ORDER BY (t.completed_at IS NULL) DESC,t.due_on,t.id LIMIT 100
        """, (user.org_id,)).fetchall()
    return {
        "leads": rows, "stages": grouped, "tasks": tasks,
        "open_pipeline_cents": sum(row["value"] for row in grouped if row["stage"] not in {"Won", "Lost"}),
        "weighted_pipeline_cents": sum(row["value"]*WEIGHTS[row["stage"]]//100 for row in grouped if row["stage"] not in {"Won", "Lost"}),
    }


@router.post("/leads", status_code=201)
def add_lead(form: Lead, user: Actor = Depends(need("write"))):
    with tenant(user) as connection:
        result = connection.execute("""
            INSERT INTO leads(org_id,name,email,company,source,stage,value_cents)
            VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING id
        """, (user.org_id, form.name, form.email, form.company, form.source, form.stage, form.value_cents)).fetchone()
        audit(connection, user.org_id, user.user_id, "lead.created", result["id"])
    return result


@router.post("/leads/{id}/stage")
def set_stage(id: UUID, form: StageChange, user: Actor = Depends(need("write"))):
    with tenant(user) as connection:
        result = connection.execute("""
            UPDATE leads SET stage=%s,updated_at=now() WHERE org_id=%s AND id=%s RETURNING id,stage
        """, (form.stage, user.org_id, id)).fetchone()
        if not result:
            raise HTTPException(404, "Lead not found")
        audit(connection, user.org_id, user.user_id, "lead.stage_changed", id, {"stage": form.stage})
    return result


@router.post("/leads/{id}/follow-up", status_code=201)
def follow_up(id: UUID, form: FollowUp, user: Actor = Depends(need("write"))):
    if form.due_on < datetime.now(UTC).date():
        raise HTTPException(422, "Choose today or a future due date")
    with tenant(user) as connection:
        lead = connection.execute("SELECT 1 FROM leads WHERE org_id=%s AND id=%s", (user.org_id, id)).fetchone()
        if not lead:
            raise HTTPException(404, "Lead not found")
        task = connection.execute("""
            INSERT INTO tasks(org_id,lead_id,title,due_on) VALUES (%s,%s,%s,%s) RETURNING id
        """, (user.org_id, id, form.title, form.due_on)).fetchone()
        audit(connection, user.org_id, user.user_id, "follow_up.created", task["id"], {"lead_id": str(id)})
    return task


@router.post("/tasks/{id}/complete")
def complete(id: UUID, user: Actor = Depends(need("write"))):
    with tenant(user) as connection:
        task = connection.execute("""
            UPDATE tasks SET completed_at=now() WHERE org_id=%s AND id=%s AND completed_at IS NULL RETURNING lead_id
        """, (user.org_id, id)).fetchone()
        if not task:
            raise HTTPException(404, "Open follow-up not found")
        connection.execute("""
            UPDATE leads SET last_contact_at=current_date,updated_at=now() WHERE org_id=%s AND id=%s
        """, (user.org_id, task["lead_id"]))
        audit(connection, user.org_id, user.user_id, "follow_up.completed", id)
    return {"status": "completed"}
