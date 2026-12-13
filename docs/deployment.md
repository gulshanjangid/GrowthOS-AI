# Deployment and operations

## Build and release

Use a supported container platform with private service networking, PostgreSQL 16 with pgvector, and Redis 7. The Compose topology expresses the same service boundaries for a single-host deployment.

1. Build the API and web images from a reviewed revision. Run the API and Playwright tests against a disposable database and Redis instance.
2. Provision a private PostgreSQL database, enable pgvector, and create distinct URL-safe credentials for the admin migration runner, web API database login, and worker login. Keep credential values in the platform secret manager. For encrypted PostgreSQL transport, configure the client with the provider trust roots and an appropriate verification mode such as `sslmode=verify-full`.
3. Run `python db/migrate.py` once from the API image with `DATABASE_ADMIN_URL`, `DATABASE_APP_PASSWORD`, and `DATABASE_WORKER_PASSWORD`. The migration principal must support the extension, role creation, and the narrowly scoped worker functions. A managed database may require an initial extension or admin-role bootstrap.
4. Deploy FastAPI privately on port 8100. Provide only `DATABASE_URL` for the application role and `REDIS_URL`. Add the OpenAI key and model only if live agent runs are enabled.
5. Deploy at least one long-running worker using the API image and `python -m growthos.worker`. Provide only `DATABASE_WORKER_URL`. The worker updates schedule and lease state in PostgreSQL.
6. Deploy the standalone Next.js image with `INTERNAL_API_URL` pointing to the private FastAPI endpoint. Terminate TLS at the web ingress and configure `COOKIE_SECURE=true`, `DEMO_ENABLED=false`, and HTTP Strict Transport Security in the ingress. Set `API_DOCS=false` if the interactive FastAPI docs are undesired.
7. Verify `GET /api/health`, sign in with an authorized test organization, confirm its baseline is empty, and run a bounded test workflow with explicitly designated test records.

To build behind a managed TLS proxy that uses a private CA, pass that CA to BuildKit as an ephemeral secret named `package_ca`:

```sh
docker build --secret id=package_ca,src=/path/to/proxy-ca.pem -f apps/api/Dockerfile -t growthos-api .
docker build --secret id=package_ca,src=/path/to/proxy-ca.pem -t growthos-web apps/web
```

The proxy CA is used only for build-time package retrieval. Configure platform trust separately for consistent runtime provider TLS verification.

## Production dependencies

Use encryption at rest on managed PostgreSQL, backup storage, log storage and the secret manager. Restrict ingress to the web server and egress to required data providers. Keep PostgreSQL, Redis, FastAPI, and the worker on private networks. Configure edge authentication abuse limits and body limits in addition to the application checks. The web proxy accepts up to 1.2 MB of request body, and CSV payloads are capped at 1 MB.

The application has an MFA-required account state. An identity-provider integration or interactive enrollment and recovery implementation is a separate release gate for production tenants that mandate MFA. The provider connector and billing subsystems require audited implementations and verified credentials before connecting customer accounts.

## Monitoring, retention, and recovery

- Monitor web/API errors, database saturation, worker heartbeats or recent run completion, queued job age, Redis availability, and provider error rates. The API readiness endpoint verifies PostgreSQL connectivity. A worker without claims is normal for an idle workspace.
- Set platform log retention and protect logs from general user access. Avoid logging request payloads, session cookies, or authorization headers at ingress.
- The worker prunes expired sessions and demo organizations older than 24 hours in bounded batches. Organization owners can remove source documents in the product. Live record retention, legal holds, exports, and full organization deletion need an operator-approved policy before onboarding production customers.
- Enable encrypted PostgreSQL point-in-time recovery and recurring snapshots. Test restores in an isolated environment regularly. PostgreSQL backs both workspace state and jobs; Redis can rebuild its ephemeral limiter counters. Preserve pgvector availability when restoring.
- To take an additional logical backup using the approved admin policy, run `pg_dump --format=custom --file=growthos.dump "$DATABASE_ADMIN_URL"`. Restore with `pg_restore --exit-on-error --no-owner --dbname="$RESTORE_DATABASE_URL" growthos.dump` into an isolated database pre-provisioned with required roles and extensions. A global role/configuration backup is separate from the database dump.
- If a release fails, redeploy the previous images when they are compatible with the active schema. Prefer a tested forward migration for schema fixes. Revert data only through an approved recovery plan and a validated snapshot.

## Run the application services directly

For development or container-build diagnosis, run PostgreSQL and Redis with private host ports 5544 and 6398. The API and worker use those local ports when their connection variables are unset. Use the example database passwords only for this local topology.

After installing the Python and Node dependencies:

```sh
DATABASE_ADMIN_URL=postgresql://postgres:local-postgres-demo@127.0.0.1:5544/growthos \
DATABASE_APP_PASSWORD=local-app-demo \
DATABASE_WORKER_PASSWORD=local-worker-demo \
apps/api/.venv/bin/python db/migrate.py
```

Run the following in three terminals from the project root:

```sh
DEMO_ENABLED=true COOKIE_SECURE=false apps/api/.venv/bin/uvicorn \
  growthos.main:app --app-dir apps/api --host 127.0.0.1 --port 8100
```

```sh
cd apps/api
.venv/bin/python -m growthos.worker
```

```sh
cd apps/web
npm run dev -- --hostname 127.0.0.1 --port 3000
```
