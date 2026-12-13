# GrowthOS AI architecture

## Implementation sequence

| Phase | Outcome |
| --- | --- |
| 1 | Inspect the workspace and choose tenant, data, and execution boundaries |
| 2 | Establish Next.js, FastAPI, PostgreSQL roles and RLS, Redis, and sessions |
| 3 | Connect onboarding and the executive dashboard to deterministic metrics |
| 4 | Add atomic CSV imports, document search, pgvector support, and revenue rules |
| 5 | Add the bounded Business Brain agent, durable worker, and human approvals |
| 6 | Add CRM, follow-up tasks, and manual or scheduled reactivation |
| 7 | Add provider contracts, connection-state checks, customer and finance views, and usage |
| 8 | Exercise API and browser workflows, add container builds, CI, and deployment documentation |

## Request and data flow

```mermaid
flowchart LR
    Browser -->|Same-origin HTTP| Next[Next.js web]
    Next -->|Private API| API[FastAPI]
    API -->|Auth and request limits| Redis
    API -->|Scoped transaction| DB[(PostgreSQL and pgvector)]
    Worker -->|Claim lease and scope transaction| DB
    API -->|Explicit answer or indexing request| AI[OpenAI]
    Worker -->|Draft and audit transaction| DB
```

The application resolves an opaque HttpOnly cookie through a hashed session lookup. It verifies the active organization membership, role, and permission before application queries. Every business transaction sets the organization and actor through transaction-local settings. RLS restricts tenant tables, including reads issued without an organization predicate. Tenant-local foreign keys use the pair `(org_id, id)` to reject cross-tenant references. Membership discovery is limited to the current actor. Identity and session records are global and restricted to the private application service. Transaction-local scope protects pooled connections when they are reused.

PostgreSQL grants the API and worker separate login roles with RLS enforced. A privileged, one-shot runner applies migrations under an advisory lock. Worker-owned execution uses scoped queries. The worker can call narrow, search-path-pinned security-definer functions to find queued or scheduled jobs and prune expired demo data. API credentials cannot call those functions.

| Permission | Owner | Admin | Analyst | Viewer |
| --- | --- | --- | --- | --- |
| Read tenant records | Yes | Yes | Yes | Yes |
| Recommend, scan, or enqueue draft generation | Yes | Yes | Yes | |
| Write source records or complete CRM tasks | Yes | Yes | Yes | |
| Approve or reject drafts | Yes | Yes | | |
| Export approved drafts | Yes | Yes | | |
| Manage organization, invites, and schedules | Yes | | | |

Passwords use Argon2id. Sessions expire after 12 hours, and demo sessions expire after four. Production enables secure cookies at HTTPS ingress. Same-origin proxy requests require a custom mutation header and reject cross-site browser writes. Redis applies authentication, team, document, and AI rate limits. Expose the web tier only and apply trusted ingress rate limiting to public paths. The Redis request client visible behind the proxy is shared, while account and tenant limits use their own keys.

## Financial and revenue rules

The dashboard uses UTC dates and one workspace currency. Revenue equals paid invoices in the range, expenses equal recorded spending, and the cash-basis net profit is their difference. Lead totals count records by creation date. Previous-period totals use the same length as the selected range. Missing comparison baselines are displayed as unavailable. Chart points are date buckets, not projections.

Loss detection flags overdue unpaid invoices, open leads without contact in seven days, dormant customers with 45 days of inactivity, and pairs of expense records sharing vendor, date, and value. The app flags potential duplicates for review. The rules preserve dismissals and resolve open signals when the underlying condition changes. Estimated lead amounts and recorded receivables can overlap with other opportunity values.

CSV imports validate complete files before committing and upsert using a tenant-scoped external ID. Reimporting an ID replaces its record fields. Missing optional values take the documented defaults, including `false` outreach consent. Orders require an existing customer external ID. Blank invoice payment dates mean unpaid. A file cannot contain duplicate external IDs.

## Agent decisions and provenance

The Business Brain accepts a bounded question, retrieves up to six authorized passages, and uses a single allowlisted read tool. OpenAI receives a narrow catalog and must request known passage IDs. The app validates all arguments and enforces that final citations reference the excerpts returned by the tool. Successful answers store the model, prompt revision in audit, output, and evidence IDs.

When a user chooses **Generate answer**, the authorized excerpts may be sent to the configured OpenAI project. When a user checks **Create embeddings with OpenAI**, document passages are sent for embedding generation. Without live configuration the product offers lexical evidence search. Security evaluations cover unknown passage IDs, invalid citations, and a valid structured answer with provenance.

The growth, finance, and sales agents in the workforce catalog are deterministic services. The growth rules prioritize eligible customers by recorded order value. Drafts are generated from an explicit template and prepared for approval. Approval records contain the originating run, source activity date, reviewer, decision, and timestamp.

## Workflow durability and traceability

Manual runs accept an idempotency key. Scheduled runs use a schedule-specific key. The worker claims rows with `FOR UPDATE SKIP LOCKED`, a lease ID, and bounded attempts. The processing transaction holds the run row and uses the lease as a fencing token. Draft creation, usage metering, notification, and successful completion are committed together. Retry delays grow per attempt; expired leases are reclaimable. Approval requests are unique for a customer and last purchase date in an organization. Approvals and exports recheck consent and the most recent purchase.

The current workflow ends at an audited, approved draft export. The production connector contract reserves external delivery for a separately permissioned, explicitly authorized action. A future delivery adapter must use durable outbox records, a provider-supported idempotency contract or reconciliation, and independent outcome attribution.

## Integrations and billing

`ProviderAdapter` defines official-provider verification, scoped paginated reads, and webhook verification. Credentials are represented by secret-store references. A provider appears connected only when both a deployment adapter and a verified tenant record exist. The catalog links to Google Sheets, Gmail, Zoho CRM, Meta Ads, Google Ads, Shopify, WooCommerce, WhatsApp Business, and QuickBooks documentation.

Provider adapters should verify the OAuth callback state and expiry, use PKCE where supported, request narrow scopes, store encrypted tokens outside application logs, and verify provider-specific webhook signatures and replay windows before enqueueing data writes. The current catalog displays those providers as awaiting configuration.

Subscriptions and metering are stored independently. Current meters include imports, scans, documents, agent runs, and completed workflow runs. Payment collection, invoicing, and plan enforcement belong to the billing-provider adapter.
