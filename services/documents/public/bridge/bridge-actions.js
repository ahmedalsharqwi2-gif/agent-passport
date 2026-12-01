// What Passport Documents shares with other agent sites: its public capability list only. No writes, no audit.
class BridgeActions {
  // Exact caller origins. The owner has not approved "*", so only the AgentPassport site is listed.
  static CALLERS = ["https://agent-passport-7aa.pages.dev"];
  static registerActions(actions) {
    actions.register({
      name: "get_service_info",
      description: "Read the public capability list of Passport Documents: capability names, scopes, and which scopes need human approval. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: async () => ({ service: "Passport Documents", synthetic: true, capabilities: {"doc.read":{"scopes":["synthetic:reports","synthetic:contracts"],"sensitive":["synthetic:contracts"]},"doc.analyze":{"scopes":["synthetic:reports"],"sensitive":[]}} }),
    });
  }
}
export const registerActions = BridgeActions.registerActions;
