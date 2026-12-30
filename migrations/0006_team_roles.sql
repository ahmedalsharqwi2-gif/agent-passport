-- Team roles: the business owner and the operators who configure the owner's agents.
-- An operator is a team member of one owner session with their own key and a ceiling the owner set.
-- Existing rows keep requested_by NULL: no row can say which team member asked, so the owner's own
-- request is the only reading that is safe, and only the owner's session reads them.
CREATE TABLE IF NOT EXISTS members (id TEXT NOT NULL, session TEXT NOT NULL, role TEXT NOT NULL, jwk TEXT NOT NULL, ceiling TEXT NOT NULL, created TEXT NOT NULL, PRIMARY KEY (session, id));

ALTER TABLE approvals ADD COLUMN requested_by TEXT;
ALTER TABLE credentials ADD COLUMN requested_by TEXT;
ALTER TABLE hosted_runs ADD COLUMN requested_by TEXT;
