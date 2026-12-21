// Registers Passport Documents's read-only operations with the agent runtime.
import { App } from "./service-page.js";
class SiteActions {
  static registerActions(actions) {
    actions.register({
      name: "get_service_info",
      description: "Read what Passport Documents offers (capabilities and scopes, which scopes need human approval) and a public proof that its decision log is intact. Read only. It cannot grant access.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: async () => { await App.ready; return { info: await App.page.getInfo(), chain: await App.page.getChain() }; },
    });
  }
}
export const registerActions = SiteActions.registerActions;
