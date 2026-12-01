// What this site shares with other agent sites through its action bridge: one read of the
// public agent registry (declared agents and capabilities, public key ids). It runs in a
// hidden frame with no page, on a fresh DemoWorld, so it can never see credentials, pending
// consents or the audit log of a visitor's session. No writes are shared.
import { DemoWorld } from "../demo.js";

class BridgeActions {
  // Exact origins allowed to call this read. The owner has not approved "*", so only this
  // site's own production origin is listed. Add more origins here only with the owner's approval.
  static CALLERS = ["https://agent-passport-7aa.pages.dev"];

  static registerActions(actions) {
    actions.register(BridgeActions.listAgentsAction());
  }

  static listAgentsAction() {
    return {
      name: "get_passport_state",
      description: "Read the public registry of demo agents: ids, names, declared capabilities and public key ids. Shows no credentials and no visitor activity. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: BridgeActions.readState,
    };
  }

  static async readState() {
    const world = await DemoWorld.create();
    const s = world.getState();
    return { gateway: s.gateway, note: s.note, agents: s.agents.map((a) => ({ id: a.id, name: a.name, publicKeyId: a.publicKeyId, declaredCapabilities: a.declaredCapabilities })) };
  }
}

export const registerActions = BridgeActions.registerActions;
