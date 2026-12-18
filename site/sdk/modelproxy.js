// Publisher-funded model router (spec §4, "Default inference").
//
// The site pays: the page calls this same-origin endpoint with no key, and this adds the
// project's key on the server. A visitor who adds their own key never reaches this code,
// because the runtime switches to llm_router.byok_router when a key is set. Nothing here
// ever echoes, logs or returns a key, and the request body is passed through unchanged
// except for the model, which stays the site's.
import { json } from "./http.js";

const DEFAULT_CAP = 300;
const DEFAULT_MODEL = "openai/gpt-oss-120b";
const dayKey = (now) => new Date(now).toISOString().slice(0, 10);

// A 200 with a chat answer, not an error: the FAQ says replying in chat to ask for the
// visitor's own key is fine, and a clear sentence beats a 500 in the middle of a demo.
export function askForKey(reason) {
  const why = reason === "cap"
    ? "This site's shared model quota for today is used up."
    : "This site's shared model is not configured right now.";
  return {
    id: "agentpassport-router-" + reason,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: "agentpassport-router",
    choices: [{
      index: 0,
      message: {
        role: "assistant",
        content: `${why} Open ⚙ AI model settings and add your own provider key (Connect with Otari or Connect with OpenRouter, or paste a key), then ask again. Your key goes straight to that provider, never to this site.`,
      },
      finish_reason: "stop",
    }],
  };
}

function log(entry) {
  try { console.log(JSON.stringify({ evt: "llm_router", ...entry })); } catch { /* logging never fails a request */ }
}

export function createModelProxy({ fetchImpl = fetch, now = Date.now } = {}) {
  async function callsToday(db, day) {
    const row = await db.prepare("SELECT calls FROM llm_usage WHERE day = ?").bind(day).first();
    return (row && Number(row.calls)) || 0;
  }

  async function countCall(db, day) {
    await db.prepare("INSERT INTO llm_usage (day, calls) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET calls = calls + 1").bind(day).run();
  }

  return async function route({ request, env, db, raw, reply, cors }) {
    const started = now();
    const day = dayKey(started);
    const reqBytes = raw ? raw.length : 0;
    const origin = request.headers.get("origin") || "";
    // A browser sends Origin on a POST. A cross-site page must not spend the site's quota.
    const allowed = new Set((env.APP_ORIGINS || "").split(",").map((x) => x.trim()).filter(Boolean));
    const self = new URL(request.url).origin;
    if (origin && origin !== self && !allowed.has(origin)) {
      log({ day, status: 403, ms: now() - started, reqBytes, reason: "foreign_origin" });
      return reply({ error: { message: "This endpoint serves the AgentPassport page only." } }, 403);
    }

    const cap = Number(env.LLM_DAILY_CAP) > 0 ? Number(env.LLM_DAILY_CAP) : DEFAULT_CAP;
    let calls = 0;
    try { calls = await callsToday(db, day); } catch { calls = 0; }
    if (calls >= cap) {
      log({ day, status: 200, capped: true, calls, cap, ms: now() - started, reqBytes, reason: "cap" });
      return reply(askForKey("cap"));
    }
    if (!env.OTARI_API_KEY) {
      log({ day, status: 200, capped: false, calls, cap, ms: now() - started, reqBytes, reason: "no_key" });
      return reply(askForKey("unconfigured"));
    }

    let body;
    try { body = JSON.parse(raw || "{}"); } catch {
      log({ day, status: 400, calls, cap, ms: now() - started, reqBytes, reason: "bad_json" });
      return reply({ error: { message: "The request body is not JSON." } }, 400);
    }
    const model = env.OTARI_MODEL || DEFAULT_MODEL;
    const upstream = (env.OTARI_BASE_URL || "https://eu.api.otari.ai/api/v1").replace(/\/+$/, "") + "/chat/completions";
    const outbound = { ...body, model, stream: body.stream === true };
    delete outbound.api_key;
    delete outbound.key;

    try { await countCall(db, day); } catch { /* the call still runs; the cap is best effort like the rest of the free tier */ }
    let r;
    try {
      r = await fetchImpl(upstream, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + env.OTARI_API_KEY },
        body: JSON.stringify(outbound),
      });
    } catch (e) {
      log({ day, status: 502, calls: calls + 1, cap, ms: now() - started, reqBytes, stream: outbound.stream, reason: "unreachable", detail: String(e && e.message || e).slice(0, 80) });
      return reply({ error: { message: "The site's model provider could not be reached. Try again, or add your own key in AI model settings." } }, 502);
    }
    if (!r.ok) {
      const text = await r.text().catch(() => "");
      log({ day, status: 502, calls: calls + 1, cap, ms: now() - started, reqBytes, stream: outbound.stream, reason: "provider", providerStatus: r.status, providerBody: text.slice(0, 120) });
      return reply({ error: { message: `The site's model provider refused the request (HTTP ${r.status}). Add your own key in AI model settings to keep going.` } }, 502);
    }

    const headers = new Headers(cors);
    headers.set("content-type", r.headers.get("content-type") || (outbound.stream ? "text/event-stream" : "application/json"));
    headers.set("cache-control", "no-store");
    if (outbound.stream) {
      // Pass the stream through as it arrives. Logging the outcome of a stream cannot wait
      // for its body, so this records the call and its setup only.
      log({ day, status: 200, calls: calls + 1, cap, ms: now() - started, reqBytes, stream: true, model });
      return new Response(r.body, { status: 200, headers });
    }
    const text = await r.text();
    log({ day, status: 200, calls: calls + 1, cap, ms: now() - started, reqBytes, resBytes: text.length, stream: false, model });
    return new Response(text, { status: 200, headers });
  };
}

export function modelsReply(env) {
  return { object: "list", data: [{ id: env.OTARI_MODEL || DEFAULT_MODEL, object: "model", owned_by: "agentpassport" }] };
}

export { json };
