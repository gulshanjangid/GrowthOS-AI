CREATE EXTENSION IF NOT EXISTS vector;
CREATE SCHEMA growth;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
SET search_path TO growth, public;

CREATE FUNCTION tenant_id() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('growth.tenant_id', true), '')::uuid $$;
CREATE FUNCTION actor_id() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('growth.actor_id', true), '')::uuid $$;

CREATE TABLE users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email text UNIQUE,
    full_name text NOT NULL,
    password_hash text,
    mfa_required boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE organizations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    currency char(3) NOT NULL DEFAULT 'USD',
    is_demo boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE roles (name text PRIMARY KEY);
CREATE TABLE permissions (name text PRIMARY KEY);
CREATE TABLE role_permissions (
    role text REFERENCES roles ON DELETE CASCADE,
    permission text REFERENCES permissions ON DELETE CASCADE,
    PRIMARY KEY (role, permission)
);
INSERT INTO roles VALUES ('owner'), ('admin'), ('analyst'), ('viewer');
INSERT INTO permissions VALUES ('read'), ('recommend'), ('write'), ('approve'), ('manage');
INSERT INTO role_permissions SELECT 'owner', name FROM permissions;
INSERT INTO role_permissions SELECT 'admin', name FROM permissions WHERE name <> 'manage';
INSERT INTO role_permissions VALUES
    ('analyst','read'), ('analyst','recommend'), ('analyst','write'), ('viewer','read');

CREATE TABLE organization_members (
    org_id uuid REFERENCES organizations ON DELETE CASCADE,
    user_id uuid REFERENCES users ON DELETE CASCADE,
    role text NOT NULL REFERENCES roles,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,user_id)
);
CREATE INDEX members_user_idx ON organization_members(user_id);
CREATE TABLE sessions (
    token_hash char(64) PRIMARY KEY,
    org_id uuid NOT NULL,
    user_id uuid NOT NULL,
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (org_id,user_id) REFERENCES organization_members ON DELETE CASCADE
);
CREATE INDEX session_expiry_idx ON sessions(expires_at);
CREATE TABLE invitation_keys (
    token_hash char(64) PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    invite_id uuid NOT NULL
);

CREATE TABLE invitations (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    email text NOT NULL,
    role text NOT NULL REFERENCES roles,
    expires_at timestamptz NOT NULL,
    redeemed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id)
);
ALTER TABLE invitation_keys ADD FOREIGN KEY (org_id,invite_id)
    REFERENCES invitations(org_id,id) ON DELETE CASCADE;

CREATE TABLE customers (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    external_id text,
    name text NOT NULL,
    email text,
    segment text NOT NULL DEFAULT 'Unassigned',
    contact_opt_in boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id),
    UNIQUE (org_id,external_id)
);
CREATE TABLE leads (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    external_id text,
    name text NOT NULL,
    email text,
    company text,
    source text,
    stage text NOT NULL DEFAULT 'New'
        CHECK (stage IN ('New','Qualified','Proposal','Won','Lost')),
    value_cents bigint NOT NULL DEFAULT 0 CHECK (value_cents >= 0),
    last_contact_at date,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id),
    UNIQUE (org_id,external_id)
);
CREATE TABLE deals (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    lead_id uuid NOT NULL,
    title text NOT NULL,
    value_cents bigint NOT NULL CHECK (value_cents >= 0),
    probability integer NOT NULL CHECK (probability BETWEEN 0 AND 100),
    expected_close date,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id),
    FOREIGN KEY (org_id,lead_id) REFERENCES leads ON DELETE CASCADE
);
CREATE TABLE products (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    sku text NOT NULL,
    name text NOT NULL,
    unit_price_cents bigint NOT NULL CHECK (unit_price_cents >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id), UNIQUE (org_id,sku)
);
CREATE TABLE orders (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    external_id text NOT NULL,
    customer_id uuid NOT NULL,
    amount_cents bigint NOT NULL CHECK (amount_cents >= 0),
    ordered_on date NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id),
    UNIQUE (org_id,external_id),
    FOREIGN KEY (org_id,customer_id) REFERENCES customers ON DELETE RESTRICT
);
CREATE INDEX orders_customer_date_idx ON orders(org_id,customer_id,ordered_on DESC);
CREATE TABLE invoices (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    external_id text NOT NULL,
    customer_id uuid,
    amount_cents bigint NOT NULL CHECK (amount_cents >= 0),
    issued_on date NOT NULL,
    due_on date NOT NULL CHECK (due_on >= issued_on),
    paid_on date CHECK (paid_on >= issued_on),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id),
    UNIQUE (org_id,external_id),
    FOREIGN KEY (org_id,customer_id) REFERENCES customers ON DELETE RESTRICT
);
CREATE INDEX invoices_paid_idx ON invoices(org_id,paid_on);
CREATE INDEX invoices_overdue_idx ON invoices(org_id,due_on) WHERE paid_on IS NULL;
CREATE TABLE expenses (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    external_id text NOT NULL,
    vendor text NOT NULL,
    category text NOT NULL,
    amount_cents bigint NOT NULL CHECK (amount_cents >= 0),
    spent_on date NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id),
    UNIQUE (org_id,external_id)
);
CREATE INDEX expenses_date_idx ON expenses(org_id,spent_on);
CREATE TABLE suppliers (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    name text NOT NULL,
    email text,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id)
);
CREATE TABLE inventory (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    product_id uuid NOT NULL,
    supplier_id uuid,
    quantity integer NOT NULL CHECK (quantity >= 0),
    reorder_point integer NOT NULL CHECK (reorder_point >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id),
    FOREIGN KEY (org_id,product_id) REFERENCES products ON DELETE CASCADE,
    FOREIGN KEY (org_id,supplier_id) REFERENCES suppliers ON DELETE RESTRICT
);
CREATE TABLE campaigns (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    name text NOT NULL,
    channel text NOT NULL,
    spend_cents bigint NOT NULL DEFAULT 0 CHECK (spend_cents >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id)
);
CREATE TABLE integrations (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    provider text NOT NULL,
    credential_reference text,
    verified_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id),
    UNIQUE (org_id,provider)
);
CREATE TABLE imports (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    kind text NOT NULL,
    filename text NOT NULL,
    row_count integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id)
);
CREATE TABLE documents (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    title text NOT NULL,
    digest char(64) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id),
    UNIQUE (org_id,digest)
);
CREATE TABLE document_chunks (
    org_id uuid NOT NULL,
    document_id uuid NOT NULL,
    ordinal integer NOT NULL,
    content text NOT NULL,
    embedding public.vector(1536),
    PRIMARY KEY (org_id,document_id,ordinal),
    FOREIGN KEY (org_id,document_id) REFERENCES documents ON DELETE CASCADE
);
CREATE INDEX document_text_idx ON document_chunks USING gin (to_tsvector('simple', content));

CREATE TABLE agents (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    slug text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id), UNIQUE(org_id,slug)
);
CREATE TABLE agent_runs (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    agent_id uuid NOT NULL,
    objective text NOT NULL,
    status text NOT NULL CHECK (status IN ('succeeded','failed')),
    provider text NOT NULL,
    output jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id),
    FOREIGN KEY (org_id,agent_id) REFERENCES agents ON DELETE RESTRICT
);
CREATE TABLE insights (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    agent_run_id uuid NOT NULL,
    content text NOT NULL,
    evidence jsonb NOT NULL DEFAULT '[]',
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id),
    FOREIGN KEY (org_id,agent_run_id) REFERENCES agent_runs ON DELETE CASCADE
);
CREATE TABLE opportunities (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    rule text NOT NULL,
    subject_id uuid NOT NULL,
    title text NOT NULL,
    detail text NOT NULL,
    priority text NOT NULL CHECK (priority IN ('high','medium','low')),
    amount_cents bigint,
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','dismissed','resolved')),
    observed_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id),
    UNIQUE (org_id,rule,subject_id)
);
CREATE INDEX opportunities_status_idx ON opportunities(org_id,status,observed_at DESC);

CREATE TABLE workflows (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    slug text NOT NULL CHECK (slug IN ('reactivation')),
    title text NOT NULL,
    interval_hours integer CHECK (interval_hours IN (24,168)),
    next_run_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id), UNIQUE (org_id,slug)
);
CREATE TABLE workflow_runs (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    workflow_id uuid NOT NULL,
    requested_by uuid REFERENCES users ON DELETE SET NULL,
    status text NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued','running','succeeded','failed')),
    idempotency_key text NOT NULL,
    attempts integer NOT NULL DEFAULT 0,
    lease_id uuid,
    eligible_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    finished_at timestamptz,
    summary jsonb,
    error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id),
    FOREIGN KEY (org_id,workflow_id) REFERENCES workflows ON DELETE CASCADE,
    UNIQUE (org_id,workflow_id,idempotency_key)
);
CREATE INDEX jobs_claim_idx ON workflow_runs(eligible_at) WHERE status IN ('queued','running');
CREATE TABLE approvals (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    workflow_run_id uuid,
    customer_id uuid NOT NULL,
    activity_on date NOT NULL,
    title text NOT NULL,
    draft text NOT NULL,
    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','approved','rejected')),
    decided_by uuid REFERENCES users ON DELETE SET NULL,
    decided_at timestamptz,
    decision_note text,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id),
    FOREIGN KEY (org_id,workflow_run_id) REFERENCES workflow_runs ON DELETE RESTRICT,
    FOREIGN KEY (org_id,customer_id) REFERENCES customers ON DELETE CASCADE,
    UNIQUE (org_id,customer_id,activity_on)
);
CREATE INDEX approvals_status_idx ON approvals(org_id,status,created_at DESC);
CREATE TABLE tasks (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    lead_id uuid NOT NULL,
    title text NOT NULL,
    due_on date NOT NULL,
    completed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id),
    FOREIGN KEY (org_id,lead_id) REFERENCES leads ON DELETE CASCADE
);
CREATE TABLE audit_logs (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    actor_id uuid REFERENCES users ON DELETE SET NULL,
    action text NOT NULL,
    subject text NOT NULL,
    details jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id)
);
CREATE INDEX audit_created_idx ON audit_logs(org_id,created_at DESC);
CREATE TABLE subscriptions (
    org_id uuid PRIMARY KEY REFERENCES organizations ON DELETE CASCADE,
    plan text NOT NULL DEFAULT 'starter',
    billing_customer_id text UNIQUE,
    billing_subscription_id text UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE usage_records (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    metric text NOT NULL,
    quantity integer NOT NULL CHECK (quantity > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id)
);
CREATE INDEX usage_date_idx ON usage_records(org_id,created_at DESC);
CREATE TABLE notifications (
    org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    title text NOT NULL,
    description text NOT NULL,
    target text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id,id)
);
CREATE TABLE notification_reads (
    org_id uuid NOT NULL,
    notification_id uuid NOT NULL,
    user_id uuid NOT NULL,
    PRIMARY KEY (org_id,notification_id,user_id),
    FOREIGN KEY (org_id,notification_id) REFERENCES notifications ON DELETE CASCADE,
    FOREIGN KEY (org_id,user_id) REFERENCES organization_members ON DELETE CASCADE
);

ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON organizations USING (id = tenant_id()) WITH CHECK (id = tenant_id());
DO $$
DECLARE name text;
BEGIN
    FOREACH name IN ARRAY ARRAY[
        'organization_members','invitations','customers','leads','deals','products','orders','invoices',
        'expenses','suppliers','inventory','campaigns','integrations','imports','documents','document_chunks',
        'agents','agent_runs','insights','opportunities','workflows','workflow_runs','approvals','tasks',
        'audit_logs','subscriptions','usage_records','notifications','notification_reads'
    ] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', name);
        EXECUTE format('CREATE POLICY tenant_boundary ON %I USING (org_id = tenant_id()) WITH CHECK (org_id = tenant_id())', name);
    END LOOP;
END $$;
DROP POLICY tenant_boundary ON notification_reads;
CREATE POLICY tenant_actor_boundary ON notification_reads
    USING (org_id = tenant_id() AND user_id = actor_id())
    WITH CHECK (org_id = tenant_id() AND user_id = actor_id());
CREATE POLICY member_discovery ON organization_members FOR SELECT USING (user_id = actor_id());

GRANT USAGE ON SCHEMA growth, public TO growth_app, growth_worker;
GRANT SELECT ON roles, permissions, role_permissions TO growth_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON users, sessions, invitation_keys TO growth_app;
GRANT SELECT, INSERT, UPDATE ON organizations TO growth_app;
GRANT SELECT, INSERT ON organization_members, imports, agent_runs, insights, approvals,
    audit_logs, subscriptions, usage_records, notifications, notification_reads TO growth_app;
GRANT SELECT, INSERT, UPDATE ON invitations, customers, leads, deals, products, orders, invoices, expenses,
    suppliers, inventory, campaigns, integrations, agents, opportunities, workflows, workflow_runs, tasks TO growth_app;
GRANT SELECT, INSERT, DELETE ON documents, document_chunks TO growth_app;
GRANT UPDATE (status,decided_by,decided_at,decision_note) ON approvals TO growth_app;
GRANT SELECT ON organizations, customers, orders, workflows, workflow_runs, approvals TO growth_worker;
GRANT INSERT ON approvals, notifications, audit_logs, usage_records TO growth_worker;
GRANT UPDATE ON workflow_runs TO growth_worker;
