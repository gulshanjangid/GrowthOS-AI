import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from . import admin, analytics, auth, automation, brain, crm, imports, integrations
from .db import pool


@asynccontextmanager
async def lifespan(app):
    pool.open(wait=True)
    try:
        yield
    finally:
        pool.close()


app = FastAPI(
    title="GrowthOS API",
    version="0.1.0",
    description="Tenant-scoped business intelligence, workflow orchestration and human approvals.",
    lifespan=lifespan,
    docs_url=None if os.getenv("API_DOCS", "true").lower() == "false" else "/docs",
    redoc_url=None,
)


@app.middleware("http")
async def protect_browser_mutations(request: Request, call_next):
    if request.method not in {"GET", "HEAD", "OPTIONS"} and request.headers.get("x-growthos-request") != "1":
        return JSONResponse({"detail": "Missing request protection header"}, status_code=403)
    response = await call_next(request)
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@app.get("/health", tags=["Operations"])
def health():
    with pool.connection() as connection:
        connection.execute("SELECT 1")
    return {"status": "ok"}


for module in (auth, analytics, imports, brain, automation, crm, integrations, admin):
    app.include_router(module.router)
