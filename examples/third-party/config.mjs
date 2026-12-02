// The only shared configuration. In production the issuer is a deployed AgentPassport and SERVICE_ORIGIN is your public https origin.
export const ISSUER = process.env.ISSUER_URL || "http://127.0.0.1:8790";
export const SERVICE = process.env.SERVICE_ORIGIN || "http://127.0.0.1:8791";
// 1. Scope declaration: what this service offers. "sensitive" scopes only work with a credential issued after a human approved.
export const CATALOG = { "note.read": { scopes: ["public", "private"], sensitive: ["private"] } };
// Synthetic data for the example.
export const NOTES = { public: [{ id: 1, text: "Opening hours are 9 to 5." }], private: [{ id: 2, text: "Synthetic private note." }] };
