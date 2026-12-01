-- D1 schema shared by the issuer and both demo services (free tier).
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, owner_hash TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS approvals (id TEXT PRIMARY KEY, session TEXT NOT NULL, agent_id TEXT NOT NULL, agent_thumb TEXT NOT NULL, audience TEXT NOT NULL, caps TEXT NOT NULL, ttl INTEGER NOT NULL, status TEXT NOT NULL, created TEXT NOT NULL, decided TEXT);
CREATE TABLE IF NOT EXISTS credentials (jti TEXT PRIMARY KEY, session TEXT NOT NULL, sub TEXT NOT NULL, aud TEXT NOT NULL, caps TEXT NOT NULL, exp INTEGER NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS revocations (jti TEXT PRIMARY KEY, session TEXT NOT NULL, revoked_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS nonces (service TEXT NOT NULL, jti TEXT NOT NULL, exp INTEGER NOT NULL, PRIMARY KEY (service, jti));
CREATE TABLE IF NOT EXISTS audit (service TEXT NOT NULL, seq INTEGER NOT NULL, ts TEXT NOT NULL, event TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (service, seq));
