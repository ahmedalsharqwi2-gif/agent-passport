// D1-compatible adapter over node:sqlite for tests and local dev.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export function createD1(schemaPath = new URL("../../schema.sql", import.meta.url)) {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(schemaPath, "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
  });
  return { prepare: (sql) => stmt(sql), raw: db };
}
