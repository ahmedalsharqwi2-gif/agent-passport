-- D1 schema shared by the issuer and both demo services (free tier).
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, owner_jwk TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS approvals (id TEXT PRIMARY KEY, session TEXT NOT NULL, agent_id TEXT NOT NULL, agent_thumb TEXT NOT NULL, audience TEXT NOT NULL, caps TEXT NOT NULL, ttl INTEGER NOT NULL, status TEXT NOT NULL, created TEXT NOT NULL, decided TEXT, credential TEXT, jti TEXT, cred_exp INTEGER, claim_started TEXT, requested_by TEXT);
CREATE TABLE IF NOT EXISTS credentials (jti TEXT PRIMARY KEY, session TEXT NOT NULL, sub TEXT NOT NULL, aud TEXT NOT NULL, caps TEXT NOT NULL, exp INTEGER NOT NULL, created TEXT NOT NULL, requested_by TEXT);
CREATE TABLE IF NOT EXISTS revocations (jti TEXT PRIMARY KEY, session TEXT NOT NULL, revoked_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS nonces (service TEXT NOT NULL, jti TEXT NOT NULL, exp INTEGER NOT NULL, PRIMARY KEY (service, jti));
CREATE TABLE IF NOT EXISTS audit (service TEXT NOT NULL, seq INTEGER NOT NULL, ts TEXT NOT NULL, event TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL, session TEXT, PRIMARY KEY (service, seq));
CREATE INDEX IF NOT EXISTS audit_by_session ON audit (service, session, seq);
CREATE TABLE IF NOT EXISTS agent_grants (thumb TEXT PRIMARY KEY, session TEXT NOT NULL, agent_id TEXT NOT NULL, agent_jwk TEXT NOT NULL, auto TEXT NOT NULL, askable TEXT NOT NULL, expires INTEGER NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS hosted_runs (id TEXT PRIMARY KEY, session TEXT NOT NULL, agent_id TEXT NOT NULL, agent_private_jwk TEXT NOT NULL, state TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL, updated TEXT NOT NULL, requested_by TEXT);
CREATE TABLE IF NOT EXISTS llm_usage (day TEXT PRIMARY KEY, calls INTEGER NOT NULL);
-- Agent identity: one agent id maps to one key thumbprint, bound by the owner session that created it.
CREATE TABLE IF NOT EXISTS agents (id TEXT PRIMARY KEY, session TEXT NOT NULL, thumb TEXT NOT NULL, created TEXT NOT NULL);
-- Team roles: an operator is a team member of one owner session with a ceiling the owner set.
CREATE TABLE IF NOT EXISTS members (id TEXT NOT NULL, session TEXT NOT NULL, role TEXT NOT NULL, jwk TEXT NOT NULL, ceiling TEXT NOT NULL, created TEXT NOT NULL, PRIMARY KEY (session, id));
