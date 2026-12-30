// Team roles: the business owner and the people who configure the owner's agents.
//
// The owner holds the session key and owns the business, its data and its agents. An operator is a
// team member with their own key and a ceiling the owner set: the capabilities and scopes that
// operator may configure an agent for. The rules this module supports, enforced in the issuer:
//   - only the owner adds or changes members, roles and ceilings;
//   - an operator can configure an agent only inside the ceiling the owner gave them;
//   - an operator can raise a sensitive request, but only the owner can approve or reject it;
//   - an operator cannot widen their own permissions, so the person who set the agent up is never
//     the person who signs off on it.
export const ROLES = Object.freeze({ OWNER: "owner", OPERATOR: "operator" });
export const MEMBER_ROLES = Object.freeze([ROLES.OPERATOR]);

// Every requested (capability, scope) pair must appear in the ceiling. Anything else is a widening,
// and the first pair that is missing is named so the refusal can say exactly what was asked for.
export function withinCeiling(caps, ceiling) {
  const allowed = new Set();
  for (const c of ceiling || []) for (const s of c.scopes || []) allowed.add(`${c.name}:${s}`);
  for (const c of caps || []) for (const s of c.scopes || []) if (!allowed.has(`${c.name}:${s}`)) return { ok: false, capability: c.name, scope: s };
  return { ok: true };
}

export const capsSummary = (caps) => (caps || []).map((c) => `${c.name} on ${c.scopes.join(", ")}`).join("; ") || "nothing";

const ready = new WeakSet();
// The members table and the requester columns are created on first use, so a deployment that has not
// run the migration still works. migrations/0006_team_roles.sql does the same on a fresh database.
export async function ensureTeamSchema(db) {
  if (ready.has(db)) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS members (id TEXT NOT NULL, session TEXT NOT NULL, role TEXT NOT NULL, jwk TEXT NOT NULL, ceiling TEXT NOT NULL, created TEXT NOT NULL, PRIMARY KEY (session, id))").run();
  for (const [table, column] of [["approvals", "requested_by"], ["credentials", "requested_by"], ["hosted_runs", "requested_by"]]) {
    try { await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`).run(); } catch { /* column already present */ }
  }
  ready.add(db);
}

export async function getMember(db, session, id) {
  await ensureTeamSchema(db);
  return (await db.prepare("SELECT id, session, role, jwk, ceiling, created FROM members WHERE session = ? AND id = ?").bind(session, id).first()) || null;
}

export async function listMembers(db, session) {
  await ensureTeamSchema(db);
  const { results } = await db.prepare("SELECT id, role, ceiling, created FROM members WHERE session = ? ORDER BY created ASC LIMIT 50").bind(session).all();
  return results.map((m) => ({ id: m.id, role: m.role, ceiling: JSON.parse(m.ceiling), created: m.created }));
}

// Add an operator, or change the role and ceiling of an existing one. The owner is the only caller.
// A member's key is locked once added: replacing it would let a stale key keep acting under the same
// name, so the owner has to pick a new member id instead.
export async function putMember(db, session, { id, role = ROLES.OPERATOR, jwk, ceiling }, now = Date.now()) {
  await ensureTeamSchema(db);
  const jwkJson = JSON.stringify(jwk), ceilingJson = JSON.stringify(ceiling);
  const existing = await getMember(db, session, id);
  if (existing) {
    // Compare the public key itself, not its JSON spelling, so re-posting the same key with a different
    // property order still updates the ceiling instead of failing.
    const same = JSON.parse(existing.jwk).x === jwk.x && JSON.parse(existing.jwk).crv === jwk.crv;
    if (!same) return { ok: false, reason: "member_key_locked" };
    await db.prepare("UPDATE members SET role = ?, ceiling = ? WHERE session = ? AND id = ?").bind(role, ceilingJson, session, id).run();
    return { ok: true, created: false, member: { id, role, ceiling, created: existing.created } };
  }
  const created = new Date(now).toISOString();
  await db.prepare("INSERT INTO members (id, session, role, jwk, ceiling, created) VALUES (?, ?, ?, ?, ?, ?)").bind(id, session, role, jwkJson, ceilingJson, created).run();
  return { ok: true, created: true, member: { id, role, ceiling, created } };
}
