// What this site shares with other agent sites through its action bridge: the public agent registry
// (declared agents and capabilities). It runs in a hidden frame with no page state, so it never sees
// credentials, approvals or the audit log of a visitor. No writes are shared.
import { SERVICES } from "../sdk/catalog.js";

class BridgeActions {
  // Exact origins allowed to call this read. The owner has not approved "*", so only this site's own origin is listed.
  static CALLERS = ["https://agent-passport-7aa.pages.dev"];

  static registerActions(actions) {
    actions.register({
      name: "get_passport_state",
      description: "Read the public registry: the demo services and the capabilities and scopes they offer. Shows no credentials and no visitor activity. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: async () => ({ note: "Synthetic demo. Each service verifies requests itself.", services: Object.fromEntries(Object.entries(SERVICES).map(([k, v]) => [k, { name: v.name, capabilities: v.capabilities }])) }),
    });
  }
}

export const registerActions = BridgeActions.registerActions;
