// What each demo service offers. Sensitive scopes need a credential issued after human approval.
export const SERVICES = {
  travel: {
    name: "Passport Travel",
    capabilities: {
      "trip.search": { scopes: ["eu", "mena"], sensitive: [] },
      // Synthetic booking: creates a fake reference only. One scope per trip, all need a human.
      "trip.book": { scopes: ["T-1", "T-2", "T-3"], sensitive: ["T-1", "T-2", "T-3"] },
    },
  },
  documents: {
    name: "Passport Documents",
    capabilities: {
      "doc.read": { scopes: ["synthetic:reports", "synthetic:contracts"], sensitive: ["synthetic:contracts"] },
      "doc.analyze": { scopes: ["synthetic:reports"], sensitive: [] },
    },
  },
};
export const ALL_CAPABILITIES = Object.fromEntries(Object.values(SERVICES).flatMap((s) => Object.entries(s.capabilities)));
export const MAX_TTL_SECONDS = 900;
