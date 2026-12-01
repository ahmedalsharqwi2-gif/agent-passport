-- Hosted real-model agent: runs, agent grants and the daily model-call counter.
CREATE TABLE IF NOT EXISTS agent_grants (thumb TEXT PRIMARY KEY, session TEXT NOT NULL, agent_id TEXT NOT NULL, agent_jwk TEXT NOT NULL, auto TEXT NOT NULL, askable TEXT NOT NULL, expires INTEGER NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS hosted_runs (id TEXT PRIMARY KEY, session TEXT NOT NULL, agent_id TEXT NOT NULL, agent_private_jwk TEXT NOT NULL, state TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL, updated TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS llm_usage (day TEXT PRIMARY KEY, calls INTEGER NOT NULL);
