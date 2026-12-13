"""Apply versioned migrations with an isolated privileged database connection."""
import os
from pathlib import Path

import psycopg
from psycopg import sql


def migrate() -> None:
    with psycopg.connect(os.environ["DATABASE_ADMIN_URL"]) as connection:
        connection.execute("SELECT pg_advisory_xact_lock(152427101)")
        connection.execute("""
            CREATE TABLE IF NOT EXISTS public.growth_migrations (
                name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
            )
        """)
        for role, variable in (
            ("growth_app", "DATABASE_APP_PASSWORD"),
            ("growth_worker", "DATABASE_WORKER_PASSWORD"),
        ):
            password = os.environ[variable]
            if not connection.execute("SELECT 1 FROM pg_roles WHERE rolname=%s", (role,)).fetchone():
                connection.execute(
                    sql.SQL("CREATE ROLE {} LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD {}")
                    .format(sql.Identifier(role), sql.Literal(password))
                )
        applied = {row[0] for row in connection.execute("SELECT name FROM public.growth_migrations")}
        for migration in sorted((Path(__file__).parent / "migrations").glob("*.sql")):
            if migration.name in applied:
                continue
            connection.execute(migration.read_text(), prepare=False)
            connection.execute("INSERT INTO public.growth_migrations(name) VALUES (%s)", (migration.name,))
            print(f"Applied {migration.name}")


if __name__ == "__main__":
    migrate()
