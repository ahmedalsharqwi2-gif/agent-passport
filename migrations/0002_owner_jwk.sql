-- Owner authentication moved from a shared secret hash to an owner public key (signed proofs).
-- Safe on the demo database: sessions are throwaway, and existing owner_hash sessions cannot be used any more.
DROP TABLE IF EXISTS sessions;
CREATE TABLE sessions (id TEXT PRIMARY KEY, owner_jwk TEXT NOT NULL, created TEXT NOT NULL);
