# GrowthOS AI

GrowthOS AI is a multi-tenant operating workspace for financial visibility, revenue recovery, document-backed business questions, and human-reviewed automation.

The MVP connects CSV data, business metrics, revenue signals, a sales pipeline, and a durable customer reactivation workflow. Every live workspace starts empty. Demo mode uses a separate, short-lived organization per browser session with sample records for Northstar Digital.

## Quick start

Requires Docker with Compose v2.22 or later.

```sh
cp .env.example .env
docker compose up -d --build --wait
```

Open <http://localhost:3000>. The example enables the demo. Use **Create a workspace** in the account menu to register a private organization. Change the example database passwords before exposing the stack outside a local development machine.

For the first live workflow:

1. Open **Data Imports** and download the customer template. Upload customers with a unique external ID and explicit outreach consent.
2. Import purchase history using the orders template. Reference the customer external IDs. An opted-in customer with a most recent purchase at least 45 days ago qualifies.
3. Open **Workflows**, run **Customer reactivation**, and wait for the execution log to show the draft count.
4. Open **Approvals**, review a proposed draft, and approve or reject it. A permitted user can download an approved draft after the server rechecks consent and purchase history. The export is audited.
5. Import subsequent orders to see the number recorded after approval. This measure reflects timing and does not attribute orders to outreach.

Workflow recommendations and drafts use deterministic rules. Business Brain searches text or Markdown files in every workspace. A live workspace with a server-side OpenAI key can explicitly request grounded answers and opt into semantic indexing. The key is never forwarded to the browser.

## Project layout

| Directory | Contents |
| --- | --- |
| `apps/web` | Next.js App Router, React, TypeScript, Tailwind, shadcn-style UI components, Recharts, Playwright |
| `apps/api/growthos` | FastAPI routes, session and role authorization, import and detection services, AI agent, durable worker |
| `apps/api/tests` | Real PostgreSQL and Redis integration tests and mocked-provider agent boundary tests |
| `db` | PostgreSQL migrations, normalized schema, pgvector, row-level security, migration runner |
| `docs` | Architecture, operational deployment, roles, and provider contracts |
| `.github/workflows` | API, production frontend, Playwright, and container CI checks |

## API and configuration

The **API reference** is available from Workspace Settings. The OpenAPI document is served at `/api/openapi.json`. The web server proxies only application API traffic to the private FastAPI service. Authenticate through `/api/auth/login`, retain its session cookie, and send `X-GrowthOS-Request: 1` on mutations. The API authenticates and sets tenant scope independently for every protected request.

The complete local configuration is in `.env.example`. Compose supplies separate application, worker, and migration database credentials. Set `DEMO_ENABLED=false` and `COOKIE_SECURE=true` for HTTPS deployments. Set `OPENAI_API_KEY` only where live answer generation is authorized.

## Verification

Run Python tests against an isolated PostgreSQL database with migrations applied and Redis available. Set `DATABASE_URL`, `DATABASE_WORKER_URL`, and `REDIS_URL` for that environment. Tests create organization and business records.

```sh
cd apps/api
python -m venv .venv
.venv/bin/python -m pip install --upgrade pip==26.3.1
.venv/bin/python -m pip install -r requirements-dev.txt
.venv/bin/python -m pytest -q
```

For browser verification, run the app with demo enabled and a running worker:

```sh
cd apps/web
npm ci
npm run check
npm run build
npx playwright install chromium
npm run test:e2e
```

Set `E2E_BASE_URL` for a different app URL. Set `E2E_CHROMIUM` to use an installed Chromium executable.

## MVP coverage

- **Operational:** onboarding, isolated demo sessions, invitations, role checks, workspace settings, usage meters, activity notifications, audit history, deterministic executive metrics, CSV imports, source-backed search, revenue scans, customer and finance views, lead pipeline, scheduled follow-ups, durable workflow runs, approval and audited draft export.
- **Credential-dependent:** OpenAI structured answers and pgvector embedding generation. Provider-output validation has mocked contract tests.
- **Foundations:** integration catalog and adapter interface, subscription records, MFA-required account state, and normalized inventory, product, campaign, supplier, and deal schemas.
- **Later phases:** verified OAuth connectors and message delivery; billing checkout and subscription webhooks; interactive MFA enrollment; configurable visual workflow editor; sales quotes; and dedicated marketing, supply chain, procurement, competitor, crisis, and business-network modules.

See `docs/architecture.md` for trust boundaries and workflow behavior, and `docs/deployment.md` for deployment and recovery.
