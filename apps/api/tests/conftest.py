import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("COOKIE_SECURE", "false")
os.environ.setdefault("DEMO_ENABLED", "true")

from growthos.main import app  # noqa: E402

HEADERS = {"X-GrowthOS-Request": "1"}
PASSWORD = "TestWorkspace!Passphrase"


@pytest.fixture(scope="session", autouse=True)
def lifespan():
    with TestClient(app):
        yield


@pytest.fixture
def client():
    api = make_client()
    try:
        yield api
    finally:
        api.close()


def make_client():
    # The session fixture owns FastAPI's lifespan and database pool.
    return TestClient(app, headers=HEADERS)


def signup(client, email=None, org="Test workspace"):
    email = email or f"{uuid4().hex}@example.com"
    response = client.post("/auth/signup", json={
        "name": "Workspace Owner", "organization": org, "email": email, "password": PASSWORD,
    })
    assert response.status_code == 201, response.text
    return response.json()["org_id"]


def send_csv(client, kind, text):
    return client.post(f"/imports/{kind}", files={"file": (f"{kind}.csv", text, "text/csv")})
