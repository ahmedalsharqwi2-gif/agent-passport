-- Audit rows carry the owning session, and an owner's read is filtered by it.
-- Existing rows keep session NULL: they stay in the hash chain (GET /api/chain still verifies them) but the
-- owner read no longer returns them, because no row can say which owner they belong to.
ALTER TABLE audit ADD COLUMN session TEXT;
CREATE INDEX IF NOT EXISTS audit_by_session ON audit (service, session, seq);

-- Claim recovery: the credential issued for an approval is kept on the row, so a claim whose response was lost
-- returns the same credential instead of 409, and a claim whose issuance failed goes back to 'approved'.
ALTER TABLE approvals ADD COLUMN credential TEXT;
ALTER TABLE approvals ADD COLUMN jti TEXT;
ALTER TABLE approvals ADD COLUMN cred_exp INTEGER;
ALTER TABLE approvals ADD COLUMN claim_started TEXT;
