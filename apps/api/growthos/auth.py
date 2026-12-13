import hashlib
import os
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from psycopg.errors import UniqueViolation
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator
from redis import Redis, RedisError

from .db import Actor, audit, pool, scope, tenant

router = APIRouter(prefix="/auth", tags=["Authentication"])
COOKIE = "growthos_session"
DEMO_ENABLED = os.getenv("DEMO_ENABLED", "false").lower() == "true"
SECURE_COOKIE = os.getenv("COOKIE_SECURE", "true").lower() == "true"
SESSION_TTL = timedelta(hours=12)
PASSWORDS = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=2)
DUMMY_HASH = PASSWORDS.hash(secrets.token_urlsafe(24))
redis = Redis.from_url(os.getenv("REDIS_URL", "redis://127.0.0.1:6398/0"), socket_timeout=2)
COUNTER = """
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count
"""


class Form(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")


class Login(Form):
    email: EmailStr
    password: str = Field(min_length=1, max_length=256)

    @field_validator("password", mode="before")
    @classmethod
    def preserve_password(cls, value):
        if isinstance(value, str) and value != value.strip():
            raise ValueError("Passwords must not start or end with spaces")
        return value


class Signup(Login):
    password: str = Field(min_length=12, max_length=256)
    name: str = Field(min_length=2, max_length=100)
    organization: str = Field(min_length=2, max_length=120)


class Switch(Form):
    org_id: UUID


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def throttle(request: Request, bucket: str, count: int, window: int, subject: str = "") -> None:
    source = subject or (request.client.host if request.client else "local")
    try:
        current = redis.eval(COUNTER, 1, f"growthos:limit:{bucket}:{digest(source)}", window)
    except RedisError:
        raise HTTPException(503, "Rate limiter temporarily unavailable") from None
    if current > count:
        raise HTTPException(429, "Too many requests. Please try again later.", headers={"Retry-After": str(window)})


def issue(connection, response: Response, org_id, user_id, demo: bool = False) -> None:
    token = secrets.token_urlsafe(32)
    ttl = timedelta(hours=4) if demo else SESSION_TTL
    connection.execute(
        "INSERT INTO sessions(token_hash,org_id,user_id,expires_at) VALUES (%s,%s,%s,%s)",
        (digest(token), org_id, user_id, datetime.now(UTC) + ttl),
    )
    response.set_cookie(
        COOKIE, token, max_age=int(ttl.total_seconds()), httponly=True, secure=SECURE_COOKIE,
        samesite="lax", path="/",
    )


def actor(request: Request) -> Actor:
    token = request.cookies.get(COOKIE, "")
    if not token or len(token) > 100:
        raise HTTPException(401, "Sign in to access this workspace")
    with pool.connection() as connection:
        session = connection.execute("""
            SELECT s.org_id,s.user_id,u.full_name,u.email,u.mfa_required
            FROM sessions s JOIN users u ON u.id=s.user_id
            WHERE s.token_hash=%s AND s.expires_at > now()
        """, (digest(token),)).fetchone()
        if not session or session["mfa_required"]:
            raise HTTPException(401, "This session is unavailable. Sign in again.")
        scope(connection, session["org_id"], session["user_id"])
        member = connection.execute("""
            SELECT m.role,o.name,o.currency,o.is_demo,
                ARRAY(SELECT permission FROM role_permissions WHERE role=m.role) permissions
            FROM organization_members m JOIN organizations o ON o.id=m.org_id
            WHERE m.org_id=%s AND m.user_id=%s
        """, (session["org_id"], session["user_id"])).fetchone()
        if not member:
            raise HTTPException(401, "Workspace membership is unavailable")
        return Actor(
            session["org_id"], session["user_id"], member["role"], frozenset(member["permissions"]),
            session["full_name"], session["email"], member["name"], member["currency"], member["is_demo"],
        )


def need(permission: str):
    def check(user: Actor = Depends(actor)) -> Actor:
        if permission not in user.permissions:
            raise HTTPException(403, "Your workspace role does not allow this action")
        return user
    return check


def create_org(connection, user_id, name, demo=False):
    org_id = uuid4()
    scope(connection, org_id, user_id)
    connection.execute("INSERT INTO organizations(id,name,is_demo) VALUES (%s,%s,%s)", (org_id, name, demo))
    connection.execute("INSERT INTO organization_members(org_id,user_id,role) VALUES (%s,%s,'owner')", (org_id, user_id))
    connection.execute("INSERT INTO subscriptions(org_id) VALUES (%s)", (org_id,))
    connection.execute(
        "INSERT INTO workflows(org_id,slug,title) VALUES (%s,'reactivation','Customer reactivation')", (org_id,)
    )
    audit(connection, org_id, user_id, "workspace.created", org_id)
    return org_id


@router.get("/config")
def config():
    return {"demo_enabled": DEMO_ENABLED}


@router.post("/signup", status_code=201)
def signup(form: Signup, request: Request, response: Response):
    throttle(request, "signup", 30, 3600)
    password_hash = PASSWORDS.hash(form.password)
    try:
        with pool.connection() as connection:
            user = connection.execute(
                "INSERT INTO users(email,full_name,password_hash) VALUES (%s,%s,%s) RETURNING id",
                (form.email.lower(), form.name, password_hash),
            ).fetchone()
            org_id = create_org(connection, user["id"], form.organization)
            issue(connection, response, org_id, user["id"])
    except UniqueViolation:
        raise HTTPException(409, "An account already exists for this email") from None
    return {"org_id": org_id}


@router.post("/login")
def login(form: Login, request: Request, response: Response):
    email = form.email.lower()
    throttle(request, "login-ip", 50, 900)
    throttle(request, "login-account", 12, 900, email)
    with pool.connection() as connection:
        user = connection.execute("SELECT * FROM users WHERE email=%s", (email,)).fetchone()
        try:
            valid = PASSWORDS.verify(user["password_hash"] if user else DUMMY_HASH, form.password)
        except VerificationError:
            valid = False
        if not user or not valid:
            raise HTTPException(401, "Invalid email or password")
        if user["mfa_required"]:
            raise HTTPException(403, "This account requires a configured MFA provider")
        connection.execute("SELECT set_config('growth.actor_id', %s, true)", (str(user["id"]),))
        member = connection.execute(
            "SELECT org_id FROM organization_members WHERE user_id=%s ORDER BY created_at LIMIT 1", (user["id"],)
        ).fetchone()
        if not member:
            raise HTTPException(403, "This account has no workspace access")
        scope(connection, member["org_id"], user["id"])
        if PASSWORDS.check_needs_rehash(user["password_hash"]):
            connection.execute("UPDATE users SET password_hash=%s WHERE id=%s", (PASSWORDS.hash(form.password), user["id"]))
        issue(connection, response, member["org_id"], user["id"])
        audit(connection, member["org_id"], user["id"], "session.started", user["id"])
    return member


@router.post("/demo", status_code=201)
def demo(request: Request, response: Response):
    from .demo import seed
    if not DEMO_ENABLED:
        raise HTTPException(404, "Demo mode is disabled")
    throttle(request, "demo", 80, 3600)
    with pool.connection() as connection:
        user = connection.execute("INSERT INTO users(full_name) VALUES ('Alex Morgan') RETURNING id").fetchone()
        org_id = create_org(connection, user["id"], "Northstar Digital", demo=True)
        seed(connection, org_id, user["id"])
        issue(connection, response, org_id, user["id"], demo=True)
    return {"org_id": org_id}


@router.post("/logout")
def logout(request: Request, response: Response):
    token = request.cookies.get(COOKIE)
    if token and len(token) <= 100:
        with pool.connection() as connection:
            connection.execute("DELETE FROM sessions WHERE token_hash=%s", (digest(token),))
    response.delete_cookie(COOKIE, path="/", secure=SECURE_COOKIE, httponly=True, samesite="lax")
    return {"signed_out": True}


@router.get("/me")
def me(user: Actor = Depends(actor)):
    with tenant(user) as connection:
        memberships = connection.execute(
            "SELECT org_id,role FROM organization_members WHERE user_id=%s ORDER BY created_at", (user.user_id,)
        ).fetchall()
        workspaces = []
        for member in memberships:
            scope(connection, member["org_id"], user.user_id)
            organization = connection.execute("SELECT name FROM organizations WHERE id=%s", (member["org_id"],)).fetchone()
            if organization:
                workspaces.append({**member, **organization})
    return {
        "name": user.name, "email": user.email, "org_id": user.org_id, "organization": user.org_name,
        "role": user.role, "demo": user.demo, "permissions": sorted(user.permissions),
        "currency": user.currency, "workspaces": workspaces,
    }


@router.post("/switch")
def switch(form: Switch, request: Request, response: Response, user: Actor = Depends(actor)):
    with tenant(user) as connection:
        member = connection.execute(
            "SELECT 1 FROM organization_members WHERE org_id=%s AND user_id=%s", (form.org_id, user.user_id)
        ).fetchone()
        if not member:
            raise HTTPException(404, "Workspace not found")
        scope(connection, form.org_id, user.user_id)
        organization = connection.execute("SELECT is_demo FROM organizations WHERE id=%s", (form.org_id,)).fetchone()
        connection.execute("DELETE FROM sessions WHERE token_hash=%s", (digest(request.cookies[COOKIE]),))
        issue(connection, response, form.org_id, user.user_id, organization["is_demo"])
    return {"org_id": form.org_id}
