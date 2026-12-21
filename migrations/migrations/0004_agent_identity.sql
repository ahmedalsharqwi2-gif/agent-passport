-- Agent identity binding. An agent id is bound to exactly one key thumbprint; the owner session that bound it may
-- rotate the key, any other session is refused. Created lazily by the issuer too, so a deployment without this
-- migration applied still runs; applying it keeps a fresh database in step with schema.sql.
CREATE TABLE IF NOT EXISTS agents (id TEXT PRIMARY KEY, session TEXT NOT NULL, thumb TEXT NOT NULL, created TEXT NOT NULL);
