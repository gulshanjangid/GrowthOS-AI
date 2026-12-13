SET search_path TO growth, public;

INSERT INTO permissions VALUES ('execute');
INSERT INTO role_permissions VALUES ('owner','execute'), ('admin','execute');

-- This entry point only prunes expired sessions and disposable demo data.
CREATE FUNCTION prune_demo_data() RETURNS TABLE(sessions_deleted bigint, organizations_deleted bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,growth AS $$
DECLARE demo_orgs uuid[];
DECLARE demo_users uuid[];
BEGIN
    WITH expired AS (
        SELECT token_hash FROM sessions WHERE expires_at < now() ORDER BY expires_at LIMIT 5000
    )
    DELETE FROM sessions s USING expired e WHERE s.token_hash=e.token_hash;
    GET DIAGNOSTICS sessions_deleted = ROW_COUNT;

    SELECT array_agg(id) INTO demo_orgs FROM (
        SELECT id FROM organizations WHERE is_demo AND created_at < now()-interval '24 hours'
        ORDER BY created_at LIMIT 25 FOR UPDATE SKIP LOCKED
    ) expired;
    SELECT array_agg(DISTINCT m.user_id) INTO demo_users
    FROM organization_members m WHERE m.org_id=ANY(demo_orgs);

    DELETE FROM approvals WHERE org_id=ANY(demo_orgs);
    DELETE FROM insights WHERE org_id=ANY(demo_orgs);
    DELETE FROM agent_runs WHERE org_id=ANY(demo_orgs);
    DELETE FROM inventory WHERE org_id=ANY(demo_orgs);
    DELETE FROM invoices WHERE org_id=ANY(demo_orgs);
    DELETE FROM orders WHERE org_id=ANY(demo_orgs);
    DELETE FROM organizations WHERE id=ANY(demo_orgs) AND is_demo;
    GET DIAGNOSTICS organizations_deleted = ROW_COUNT;

    DELETE FROM users u WHERE u.id=ANY(demo_users) AND u.email IS NULL
        AND NOT EXISTS (SELECT 1 FROM organization_members m WHERE m.user_id=u.id);
    RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION prune_demo_data() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prune_demo_data() TO growth_worker;
