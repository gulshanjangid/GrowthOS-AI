import os
from contextlib import contextmanager
from dataclasses import dataclass
from uuid import UUID

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool

pool = ConnectionPool(
    conninfo=os.getenv("DATABASE_URL", "postgresql://growth_app:local-app-demo@127.0.0.1:5544/growthos"),
    open=False,
    min_size=1,
    max_size=12,
    timeout=5,
    kwargs={"row_factory": dict_row, "options": "-c search_path=growth,public -c timezone=UTC -c statement_timeout=10000"},
)


@dataclass(frozen=True)
class Actor:
    org_id: UUID
    user_id: UUID
    role: str
    permissions: frozenset[str]
    name: str
    email: str | None
    org_name: str
    currency: str
    demo: bool


def scope(connection, org_id: UUID, user_id: UUID | None = None) -> None:
    connection.execute("SELECT set_config('growth.tenant_id', %s, true)", (str(org_id),))
    connection.execute("SELECT set_config('growth.actor_id', %s, true)", (str(user_id) if user_id else "",))


@contextmanager
def tenant(actor: Actor):
    with pool.connection() as connection:
        scope(connection, actor.org_id, actor.user_id)
        yield connection


def audit(connection, org_id, actor_id, action: str, subject, details=None) -> None:
    connection.execute(
        "INSERT INTO audit_logs(org_id,actor_id,action,subject,details) VALUES (%s,%s,%s,%s,%s)",
        (org_id, actor_id, action, str(subject), Jsonb(details or {})),
    )


def usage(connection, org_id, metric: str, quantity: int = 1) -> None:
    connection.execute(
        "INSERT INTO usage_records(org_id,metric,quantity) VALUES (%s,%s,%s)", (org_id, metric, quantity)
    )


def notify(connection, org_id, title: str, description: str, target: str) -> None:
    connection.execute(
        "INSERT INTO notifications(org_id,title,description,target) VALUES (%s,%s,%s,%s)",
        (org_id, title, description, target),
    )
