// Registers AgentPassport's operations with the agent runtime. Only the names in
// agent-manifest.json "actions.agentTools" become model tools (website_<name>).
// The assistant can read state and ask for access. It cannot approve, reject, issue or
// revoke: those stay with the human on the page. The receiving service decides every request.
import { App } from "./app.js";

class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.readStateAction());
    actions.register(SiteActions.requestAccessAction());
  }

  static readStateAction() {
    return {
      name: "get_passport_state",
      description: "Read the registered demo agents, their declared capabilities, their credentials (with scopes and whether revoked) and the requests waiting for the human. Call it before answering about who may do what, and again each turn that needs it: the visitor can also use the page. Changes nothing.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: SiteActions.readState,
    };
  }

  static async readState() {
    await App.ready;
    return App.page.getState();
  }

  static requestAccessAction() {
    return {
      name: "request_access",
      description: "Make one demo agent ask a partner service for a capability on a scope, signed with that agent's own key. The receiving service (not a language model) decides: allowed, denied (with the reason), or waiting for the human to approve on the page. You cannot approve it yourself and must not claim a request was allowed unless the result says allowed. Use only agent ids from website_get_passport_state.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["agentId", "capability", "scope"],
        properties: {
          agentId: { type: "string", enum: ["travel-planner", "doc-analyst", "untrusted-agent"], description: "Which demo agent makes the request." },
          capability: { type: "string", enum: ["trip.search", "doc.read", "mail.send"], description: "Capability name. mail.send is not granted to any agent, so asking for it shows a denial." },
          scope: { type: "string", maxLength: 60, description: "Scope such as eu, mena, synthetic:reports or synthetic:contracts." },
        },
      },
      execute: SiteActions.requestAccess,
    };
  }

  static async requestAccess(args) {
    await App.ready;
    return App.page.requestAccess(args.agentId, args.capability, args.scope);
  }
}

export const registerActions = SiteActions.registerActions;
