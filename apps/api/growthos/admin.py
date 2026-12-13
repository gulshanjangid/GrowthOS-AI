import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID

from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import EmailStr, Field

from .auth import DUMMY_HASH, PASSWORDS, Form, Login, digest, issue, need, throttle
from .db import Actor, audit, pool, scope, tenant

router = APIRouter(tags=["Workspace administration"])


class WorkspaceSettings(Form):
    name: str = Field(min_length=2, max_length=120)


class Profile(Form):
    name: str = Field(min_length=2, max_length=100)


class Invite(Form):
    email: EmailStr
    role: str = Field(pattern="^(admin|analyst|viewer)$")


class Accept(Login):
    name: str = Field(min_length=2, max_length=100)
    token: str = Field(min_length=32, max_length=100)


@router.get("/settings")
def settings(user: Actor = Depends(need("read"))):
    with tenant(user) as connection:
        plan = connection.execute("SELECT plan FROM subscriptions WHERE org_id=%s", (user.org_id,)).fetchone()
        usage = connection.execute("""
            SELECT metric,sum(quantity)::bigint quantity FROM usage_records
            WHERE org_id=%s AND created_at >= now()-interval '30 days'
            GROUP BY metric ORDER BY metric
        """, (user.org_id,)).fetchall()
        members = []
        log = []
        if user.role in {"owner", "admin"}:
            members = connection.execute("""
                SELECT u.id,u.full_name,u.email,m.role,m.created_at
                FROM organization_members m JOIN users u ON u.id=m.user_id
                WHERE m.org_id=%s ORDER BY m.created_at LIMIT 100
            """, (user.org_id,)).fetchall()
            log = connection.execute("""
                SELECT id,action,subject,details,created_at FROM audit_logs
                WHERE org_id=%s ORDER BY created_at DESC LIMIT 100
            """, (user.org_id,)).fetchall()
    return {"plan": plan["plan"], "billing_status": "Not configured", "usage": usage, "members": members, "audit": log}


@router.post("/settings")
def update_workspace(form: WorkspaceSettings, user: Actor = Depends(need("manage"))):
    with tenant(user) as connection:
        connection.execute("UPDATE organizations SET name=%s WHERE id=%s", (form.name, user.org_id))
        audit(connection, user.org_id, user.user_id, "workspace.updated", user.org_id)
    return {"name": form.name}


@router.post("/profile")
def update_profile(form: Profile, user: Actor = Depends(need("read"))):
    with tenant(user) as connection:
        connection.execute("UPDATE users SET full_name=%s WHERE id=%s", (form.name, user.user_id))
        audit(connection, user.org_id, user.user_id, "profile.updated", user.user_id)
    return {"name": form.name}


@router.post("/team/invite", status_code=201)
def invite(form: Invite, request: Request, user: Actor = Depends(need("manage"))):
    if user.demo:
        raise HTTPException(403, "Invite teammates from a live workspace")
    throttle(request, "team-invite", 30, 3600, str(user.org_id))
    token = secrets.token_urlsafe(32)
    expires = datetime.now(UTC) + timedelta(days=3)
    with tenant(user) as connection:
        result = connection.execute("""
            INSERT INTO invitations(org_id,email,role,expires_at) VALUES (%s,%s,%s,%s) RETURNING id
        """, (user.org_id, form.email.lower(), form.role, expires)).fetchone()
        connection.execute("INSERT INTO invitation_keys(token_hash,org_id,invite_id) VALUES (%s,%s,%s)", (digest(token), user.org_id, result["id"]))
        audit(connection, user.org_id, user.user_id, "team.invited", result["id"], {"role": form.role})
    return {"token": token, "expires_at": expires}


@router.post("/team/accept")
def accept(form: Accept, request: Request, response: Response):
    throttle(request, "team-accept", 50, 900)
    throttle(request, "team-token", 10, 900, digest(form.token))
    email = form.email.lower()
    with pool.connection() as connection:
        key = connection.execute(
            "SELECT org_id,invite_id FROM invitation_keys WHERE token_hash=%s", (digest(form.token),)
        ).fetchone()
        if not key:
            raise HTTPException(404, "Invitation is invalid or expired")
        scope(connection, key["org_id"])
        invitation = connection.execute("""
            SELECT email,role FROM invitations WHERE org_id=%s AND id=%s AND redeemed_at IS NULL AND expires_at>now()
            FOR UPDATE
        """, (key["org_id"], key["invite_id"])).fetchone()
        if not invitation or invitation["email"] != email:
            raise HTTPException(404, "Invitation is invalid or expired for this email")
        existing = connection.execute("SELECT id,password_hash,mfa_required FROM users WHERE email=%s", (email,)).fetchone()
        if existing:
            try:
                valid = PASSWORDS.verify(existing["password_hash"] or DUMMY_HASH, form.password)
            except VerificationError:
                valid = False
            if not valid or existing["mfa_required"]:
                raise HTTPException(401, "Unable to authenticate the existing account")
            user_id = existing["id"]
        else:
            if len(form.password) < 12:
                raise HTTPException(422, "Use at least 12 characters for a new account")
            new_user = connection.execute(
                "INSERT INTO users(email,full_name,password_hash) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING RETURNING id",
                (email, form.name, PASSWORDS.hash(form.password)),
            ).fetchone()
            if not new_user:
                raise HTTPException(409, "Account changed while accepting the invitation. Please retry.")
            user_id = new_user["id"]
        scope(connection, key["org_id"], user_id)
        connection.execute("""
            INSERT INTO organization_members(org_id,user_id,role) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING
        """, (key["org_id"], user_id, invitation["role"]))
        connection.execute("UPDATE invitations SET redeemed_at=now() WHERE org_id=%s AND id=%s", (key["org_id"], key["invite_id"]))
        connection.execute("DELETE FROM invitation_keys WHERE token_hash=%s", (digest(form.token),))
        audit(connection, key["org_id"], user_id, "team.joined", user_id)
        issue(connection, response, key["org_id"], user_id)
    return {"org_id": key["org_id"]}


@router.get("/notifications")
def notifications(user: Actor = Depends(need("read"))):
    with tenant(user) as connection:
        return connection.execute("""
            SELECT n.id,n.title,n.description,n.target,n.created_at,(r.user_id IS NOT NULL) read
            FROM notifications n LEFT JOIN notification_reads r
                ON (n.org_id,n.id)=(r.org_id,r.notification_id) AND r.user_id=%s
            WHERE n.org_id=%s ORDER BY n.created_at DESC LIMIT 30
        """, (user.user_id, user.org_id)).fetchall()


@router.post("/notifications/{id}/read")
def mark_read(id: UUID, user: Actor = Depends(need("read"))):
    with tenant(user) as connection:
        exists = connection.execute("SELECT 1 FROM notifications WHERE org_id=%s AND id=%s", (user.org_id, id)).fetchone()
        if not exists:
            raise HTTPException(404, "Notification not found")
        connection.execute("""
            INSERT INTO notification_reads(org_id,notification_id,user_id) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING
        """, (user.org_id, id, user.user_id))
    return {"read": True}
