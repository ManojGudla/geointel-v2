import type { ApiHandler } from "../../_lib/http.js";
import { withMaintenanceGuard } from "../../_lib/maintenance.js";
import { ok, err, getClientIp } from "../../_lib/http.js";
import { checkDurableLimit } from "../../_lib/rateLimit.js";
import { TtlCache } from "../../_lib/cache.js";
import { AI_UNAVAILABLE, getAiCompletion, type AiMessage } from "../../_lib/ai.js";
import { fenceRules, makeFence } from "../../_lib/untrusted.js";
import { GROUNDING_RULES } from "../../_lib/aiGrounding.js";
import { gatherForAgent } from "../../_lib/evidence/gather.js";
import { FACTS_ONLY_MODEL, INSUFFICIENT, checkAnswer, confidenceFor, evidenceTable, sourcesOf } from "../../_lib/evidence/grounding.js";
import { parseAnchor } from "../../_lib/evidence/anchor.js";
import type { AgentKind, AgentResult, AgentStep } from "../../../src/types/ai.js";

const VALID_KINDS: AgentKind[] = ["search", "gis", "property", "navigation", "travel", "makeMyTrip"];

/**
 * What each agent explains. The facts come only from the evidence table;
 * these sentences say which of them matter to this agent.
 */
const AGENT_FOCUS: Record<AgentKind, string> = {
  search:
    "Explain what the search found: the best match, whether the selected place is that match, and whether other matches make the search ambiguous. If nothing was searched, describe the selected place from the evidence and suggest searching.",
  gis:
    "Explain what the mapped features around this point show: which kinds dominate, which are absent, how strong or thin the evidence is, and what the population figures say about the wider place. Point out data gaps (zero counts can mean unmapped).",
  property:
    "Explain the property classification in plain language: what it is based on, how confident it is and why, and what evidence would make it stronger. Never discuss value, ownership, zoning or legal status.",
  navigation:
    "Explain the planned route: how far and how long by the chosen mode, how it compares with the straight-line distance, and whether other routes were offered. Never mention traffic, closures or delays: there is no live traffic data.",
  travel:
    "Explain this place for a visitor right now: the weather and forecast, and what is nearby (food, stays, transport, parks, health). For booking flights, trains, buses or hotels, point to the Travel tab, which opens real booking sites. Never state prices, schedules, availability or opening hours.",
  makeMyTrip:
    "Suggest a short same-day plan around this place using only the nearby places and weather in the evidence, naming a place only if its name appears there, in a sensible order by distance. For tickets, stays or getting here, point to the Travel tab. Never state prices, opening hours or bookings.",
};

/** What to say, without asking the model, when the evidence cannot carry an answer. */
const INSUFFICIENT_FOR: Partial<Record<AgentKind, string>> = {
  navigation: "No route is planned yet. Choose a start and an end in Directions, then run this agent again.",
};

/** The client gives up at 40 s; everything here has to fit inside that. */
const REQUEST_BUDGET_MS = 37_000;

/*
  A written answer, kept for 15 minutes per agent and place. In a demo the
  same place is opened again and again; asking the model each time spent
  the free allowance and made every repeat as slow as the first. Only real
  answers are kept: a failure is always asked again. The evidence behind an
  answer (weather, nearby places) does not change meaningfully in 15
  minutes, and the card shows when it was written.
*/
const answers = new TtlCache<AgentResult>(15 * 60_000);
/*
  The last written answer for each agent and place, kept for 6 hours as a
  stand-in (6 December 2026: "it should not fail"). When every AI provider is
  out of its free allowance or down, the card shows that answer, which says
  when it was written, instead of only the facts. Its evidence is the
  evidence it was written from, kept with it, so nothing in it is unchecked.
*/
const lastGood = new TtlCache<AgentResult>(6 * 60 * 60_000);

/** Forget kept answers. For tests, which ask about one place with different model replies. */
export function resetAgentAnswers(): void {
  answers.clear();
  lastGood.clear();
}

const handler: ApiHandler = async (req, res) => {
  if (req.method !== "POST") return err(res, 405, "Use POST.");

  // Same durable counter and the same "ai" scope as the Copilot route, so the
  // two cannot be alternated to get twice the budget.
  const ip = getClientIp(req);
  const rate = await checkDurableLimit("ai", ip, 60_000, 15);
  if (!rate.allowed) return err(res, 429, "Too many agent requests. Please slow down.", "RATE_LIMITED");

  const body = (req.body ?? {}) as { kind?: AgentKind; anchor?: unknown };
  const kind = body.kind;
  if (!kind || !VALID_KINDS.includes(kind)) {
    return err(res, 400, `'kind' must be one of: ${VALID_KINDS.join(", ")}.`);
  }
  if (JSON.stringify(body).length > 20_000) {
    return err(res, 413, "Too much data sent with this request.");
  }
  /*
    The browser used to send the facts themselves ("context"), and the
    answer repeated them as verified. Now it sends only where to look; a
    request without that is from a page loaded before the change.
  */
  const anchor = parseAnchor(body.anchor);
  if (!anchor) {
    return err(res, 400, "Reload the page to use the agents: they now check every fact on the server, and need the selected place to do it.", "ANCHOR_REQUIRED");
  }

  const cacheKey = `${kind}|${JSON.stringify(anchor)}`;
  const kept = answers.get(cacheKey);
  if (kept) return ok(res, { result: kept });

  const started = Date.now();
  const gathered = await gatherForAgent(kind, anchor, req);
  const confidence = confidenceFor(kind, gathered.outcomes);
  const steps: AgentStep[] = [...gathered.steps];
  const base = { kind, evidence: gathered.items, confidence, sources: sourcesOf(gathered.items) };

  if (confidence.level === "insufficient") {
    // Nothing to explain, so no model call: it would only spend the day's quota.
    const result: AgentResult = {
      ...base,
      summary: INSUFFICIENT_FOR[kind] ?? `${INSUFFICIENT} ${confidence.reason}`.trim(),
      findings: [],
      steps,
      generatedAt: new Date().toISOString(),
      model: "none: not enough evidence to ask a model",
      removedSentences: 0,
    };
    return ok(res, { result });
  }

  const fence = makeFence("EVIDENCE");
  const messages: AiMessage[] = [
    {
      role: "system",
      content:
        `You are the ${kind} intelligence agent inside maNOWj GeoIntel, writing a short result card for a real person. ${AGENT_FOCUS[kind]} ` +
        "Write 3 to 5 plain sentences. No markdown, no lists, no headings, no em dashes. " +
        "Never show your reasoning or narrate what you are doing; give only the final answer. " +
        "Match the person's language only if the evidence signals one (Telugu, Hindi, Tamil, Kannada, Tenglish or Hinglish); otherwise write plain English. " +
        "Use ONLY the EVIDENCE table below. After every sentence that states a fact, cite the ids of the evidence it uses in square brackets, like [E2] or [E2, E5]. " +
        "Copy numbers exactly as the evidence writes them: never convert units, add up, average or estimate, because any sentence with a number that is not in the evidence is deleted before anyone sees it. " +
        "Items marked 'unavailable' were not obtained: say so plainly where it matters, and never fill them in. " +
        "When you give your own reading of the facts, say so ('this suggests'), and give no citation for it. " +
        `If the evidence does not cover what this agent explains, write exactly: ${INSUFFICIENT} ` +
        `${GROUNDING_RULES} ` +
        "If asked who built this app, say Manoj Kumar Gudla built it; decline personal questions about him.\n\n" +
        `${fenceRules(fence)}\n\nEVIDENCE (id | what | value | kind | source | as of | note):\n${fence.wrap(evidenceTable(gathered.items))}`,
    },
    { role: "user", content: `Run the ${kind} intelligence agent on the evidence.` },
  ];

  const aiStarted = Date.now();
  const remaining = REQUEST_BUDGET_MS - (aiStarted - started);
  const completion = await getAiCompletion(messages, { maxTokens: 1600, deadlineMs: Math.max(12_000, Math.min(30_000, remaining)) });
  steps.push({ step: "Writing the explanation (AI model)", status: completion.ok ? "ok" : "failed", ms: Date.now() - aiStarted });
  if (!completion.ok) {
    // An answer written earlier for this agent and place, with its own evidence and time, beats facts alone.
    const earlier = lastGood.get(cacheKey);
    if (earlier) return ok(res, { result: { ...earlier, reusedBecause: completion.error } });
    // The facts stand without the model: show them, and say why there is
    // no summary. See FACTS_ONLY_MODEL.
    const result: AgentResult = {
      ...base,
      // The visitor reads that the facts follow; why the model did not write is for the log.
      summary: AI_UNAVAILABLE,
      findings: [],
      steps,
      generatedAt: new Date().toISOString(),
      model: FACTS_ONLY_MODEL,
      removedSentences: 0,
      aiUnavailable: completion.error,
    };
    return ok(res, { result });
  }

  const checked = checkAnswer(completion.content, gathered.items);
  steps.push({ step: "Checking every number against the evidence", status: checked.removed ? "partial" : "ok", ms: 0 });

  const result: AgentResult = {
    ...base,
    summary: checked.findings.length ? checked.summary : INSUFFICIENT,
    findings: checked.findings,
    steps,
    generatedAt: new Date().toISOString(),
    model: completion.model,
    removedSentences: checked.removed,
  };
  if (checked.findings.length) {
    answers.set(cacheKey, result);
    lastGood.set(cacheKey, result);
  }
  ok(res, { result });
};

export default withMaintenanceGuard(handler);
