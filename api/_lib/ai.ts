import { fetchWithTimeout } from "./cache.js";

export interface AiMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export type AiResult =
  | {
      ok: true;
      content: string;
      /**
       * The model that ACTUALLY answered, as the provider reported it - not
       * the slug we asked for. Those are routinely different: the default
       * `openrouter/free` is a router, not a model, and OpenRouter picks a
       * free model at random from what is available at that moment. So two
       * runs of the same agent, a minute apart, can be answered by two
       * different models of very different quality, and reporting the
       * requested slug would have told the reader "openrouter/free" both
       * times - a label that names no model at all.
       */
      model: string;
      /** What we asked for. Kept apart from `model` so the two can differ. */
      requestedModel: string;
    }
  | { ok: false; error: string; reason: AiFailureReason };

/** Why no answer came back, for callers and tests; `error` is what a person reads. */
export type AiFailureReason =
  /** No OPENROUTER_API_KEY on the server. */
  | "not-configured"
  /** 401/403: the key was refused. */
  | "key-rejected"
  /** 402: the OpenRouter account itself needs attention (for example a negative balance). */
  | "account"
  /** This account's free-model requests per minute, shared by every free model. */
  | "minute-limit"
  /** This account's free-model requests per day, shared by every free model. */
  | "daily-limit"
  /** Every model tried was busy at its provider. */
  | "busy"
  /** 404: a model name, or a request, that no endpoint serves. */
  | "no-endpoint"
  /** Every model tried answered with nothing. */
  | "empty"
  /** A 5xx, a timeout or a failed connection. */
  | "unavailable";

/**
 * What a visitor reads when no answer came. Plain words: the earlier "busy
 * (rate limited)" was shown for an account-wide limit as well as for a busy
 * model, and it told nobody which.
 */
/*
  Reworded on 28 November 2026 at the owner's request: a visitor (in that
  case a client, in a meeting) must never read "the free AI is busy, try
  again later". Every route that uses these shows the checked facts with
  them, so the sentence only has to say that the written part is missing,
  not why. Why is in `reason` and in the server log.
*/
export const AI_UNAVAILABLE = "A written summary wasn't available for this one, so here are the facts maNOWj checked.";
export const AI_MESSAGES = {
  minuteLimit: AI_UNAVAILABLE,
  dailyLimit: AI_UNAVAILABLE,
  busy: AI_UNAVAILABLE,
} as const;

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

/**
 * Not a model - a router that picks a free model at random per request.
 * That randomness is why a retry against it is worth making: a bad roll
 * (a reasoning model that spends its whole budget thinking and returns
 * nothing) is not repeated, it is re-rolled.
 */
const FREE_ROUTER = "openrouter/free";

/**
 * The free models to ask, in order, before falling back to the random router.
 *
 * Reported (November 2026): Ask maNOWj "sometimes gives random answers".
 * It did, structurally: `openrouter/free` hands every question to a
 * different free model chosen at random, so the same question got a sharp
 * answer from one model and a rambling or wrong one from the next. Pinning a
 * strong instruction-following model makes answers consistent; the router
 * stays as the last resort so a model being withdrawn never means no answer.
 *
 * Chosen from OpenRouter's live free list on 2026-11-06:
 *  - Gemma 4 31B: strong at following instructions, and at Telugu, Hindi and
 *    mixed-language replies, which the system prompt asks for.
 *  - Nemotron 3.5 Lightning: second, and from a DIFFERENT provider on
 *    purpose. Both Gemma models are served by the same provider and get
 *    busy together; on 2026-11-06 both were rate-limited at once and the
 *    question fell through to a 2.6B model from the random router.
 *    "Lightning" is NVIDIA's speed-tuned variant, so the fallback is fast.
 *  - Gemma 4 26B-A4B: third. A mixture-of-experts model that only runs
 *    about 4B parameters per word, so it answers in a few seconds. (Nemotron
 *    3 Ultra was the backup first; on 2026-11-06 it took 36 seconds for one
 *    short answer, right at the chat's 35-second limit.)
 * A model slug that disappears answers 404, which the loop below treats as
 * "try the next one". OPENROUTER_MODEL, when set to a real model, goes first.
 */
const PREFERRED_FREE_MODELS = ["google/gemma-4-31b-it:free", "nvidia/nemotron-3.5-lightning:free", "google/gemma-4-26b-a4b-it:free"];

/**
 * Whose limit a 429 is.
 *
 * OpenRouter answers 429 for two very different reasons (its limits page,
 * checked 2026-11-25):
 *  - this ACCOUNT hit a free-model limit: 20 requests a minute, and 50 a day
 *    (1,000 once 10 dollars of credits have been bought). One limiter covers
 *    every free model, so asking another free model gets the same 429, and
 *    failed attempts count towards the day's 50. Its error says
 *    "free-models-per-min" or "free-models-per-day", with a `limit_source`
 *    and an X-RateLimit-Reset time.
 *  - ONE MODEL's provider is busy ("temporarily rate-limited upstream"),
 *    which says nothing about the other models.
 *
 * The earlier check only knew "per day". A per-minute 429 was taken for a
 * busy model, so each question went on to ask three more models, all of
 * which refused for the same reason, and the visitor was told the models
 * were busy. Only the message and the limit source are read when the body
 * is JSON: a provider's own raw text (Google's says "check quota") is not
 * this account's quota.
 */
export function rateLimitScope(body: string): { scope: "minute" | "day" | "upstream"; resetAt: number | null } {
  let said = body;
  let resetAt: number | null = null;
  try {
    const parsed = JSON.parse(body) as {
      error?: { message?: unknown; metadata?: { limit_source?: unknown; headers?: Record<string, unknown> } };
    };
    const message = typeof parsed.error?.message === "string" ? parsed.error.message : "";
    const source = typeof parsed.error?.metadata?.limit_source === "string" ? parsed.error.metadata.limit_source : "";
    said = `${source} ${message}`;
    const reset = Number(parsed.error?.metadata?.headers?.["X-RateLimit-Reset"]);
    if (Number.isFinite(reset) && reset > 0) resetAt = reset;
  } catch {
    // Not JSON: classify the text as it is.
  }
  // The explicit markers first: a per-minute message that also suggested
  // buying credits must not be taken for the day's limit.
  if (/per[_ -]?min/i.test(said)) return { scope: "minute", resetAt };
  if (/per[_ -]?day|daily|credits|quota/i.test(said)) return { scope: "day", resetAt };
  return { scope: "upstream", resetAt: null };
}

/*
  After an account-wide limit, stop asking for a while.

  Every request that reaches OpenRouter during a limit fails, and failed
  requests count towards the day's allowance, so a burst (six agent cards
  and a chat question) could spend a good part of the day's 50 on refusals.
  This remembers the limit inside this server instance and answers at once
  until it lifts. Per instance only, so it can never stop the whole site:
  a new instance simply asks once and learns again.

  A day's limit is re-checked every 10 minutes rather than held until
  midnight, so buying credits (which raises the limit at once) is noticed
  within minutes.
*/
const MINUTE_PAUSE_MS = 60_000;
const DAILY_RECHECK_MS = 10 * 60_000;
let accountPause: { until: number; reason: "minute-limit" | "daily-limit" } | null = null;

function pauseFor(scope: "minute" | "day", resetAt: number | null, now: number): void {
  const longest = scope === "minute" ? MINUTE_PAUSE_MS + 5_000 : DAILY_RECHECK_MS;
  const fallback = scope === "minute" ? MINUTE_PAUSE_MS : DAILY_RECHECK_MS;
  const wait = resetAt !== null && resetAt > now ? Math.min(resetAt - now, longest) : fallback;
  accountPause = { until: now + wait, reason: scope === "minute" ? "minute-limit" : "daily-limit" };
}

/** Forget a remembered account limit. For tests; nothing in the app needs it. */
export function resetAiPause(): void {
  accountPause = null;
}

/** Free models share the account's free-model limits; a paid model does not. */
const isFreeModel = (model: string) => model.endsWith(":free") || model === "openrouter/free";

/**
 * Some models leak their private reasoning into the answer as <think>…</think>.
 * The person asked a question, not for a transcript of the model's thoughts.
 */
export function stripReasoning(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/^[\s\S]*?<\/think>/i, "").trim();
}

// ── Fast providers, asked before OpenRouter ──────────────────────────────

/*
  Why there is more than one provider.

  Reported on 28 November 2026 from a client meeting: Ask maNOWj did not
  answer, and the AI agents took a long time and then said the servers were
  busy. Every answer came from OpenRouter's free models: shared by everyone
  on OpenRouter, capped at 50 requests a day for the whole site (1,000 once
  $10 of credits has been bought), and mostly models that think for ten or
  twenty seconds before writing a word. A demo in front of a client is the
  worst possible moment to depend on that.

  So providers with their own free allowance, and much faster hardware, are
  asked first, each only when its key is set in the server's environment:

  - Groq (GROQ_API_KEY): open models on Groq's own chips, typically a whole
    answer in one to three seconds. Free plan limits are per model (about
    30 a minute and 1,000 a day each), so a busy model moves on to the next.
  - Google Gemini (GEMINI_API_KEY), through Google's OpenAI-compatible
    endpoint. Note that Google's free tier may use requests to improve its
    products; Groq says it does not train on API data.

  OpenRouter stays as the last resort, exactly as before. With none of the
  new keys set, nothing changes. Model names drift, so each provider has a
  short list, a 404 or a decommissioned model moves to the next, and
  GROQ_MODEL / GEMINI_MODEL can put a different one first.
*/
interface FastProvider {
  id: "groq" | "gemini";
  label: string;
  url: string;
  keyEnv: "GROQ_API_KEY" | "GEMINI_API_KEY";
  modelEnv: "GROQ_MODEL" | "GEMINI_MODEL";
  models: string[];
  /** A fast provider that has not answered in this long is not going to be fast. */
  perAttemptMs: number;
}

export const FAST_PROVIDERS: readonly FastProvider[] = [
  {
    id: "groq",
    label: "Groq",
    url: "https://api.groq.com/openai/v1/chat/completions",
    keyEnv: "GROQ_API_KEY",
    modelEnv: "GROQ_MODEL",
    // A general model that answers without a long think first, then a
    // reasoning model, then the smallest and fastest.
    models: ["llama-3.3-70b-versatile", "openai/gpt-oss-120b", "llama-3.1-8b-instant"],
    perAttemptMs: 12_000,
  },
  {
    id: "gemini",
    label: "Google Gemini",
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    keyEnv: "GEMINI_API_KEY",
    modelEnv: "GEMINI_MODEL",
    /*
      The two that answer today come first. The "-latest" aliases after them
      always point at Google's newest Flash and Flash-Lite (Google moves them
      with two weeks' notice), so when a pinned model is retired the answers
      keep coming without anyone editing this file (6 December 2026: "I don't
      want to modify anything for the next 4 months").
    */
    models: ["gemini-3.1-flash-lite", "gemini-2.5-flash", "gemini-flash-lite-latest", "gemini-flash-latest"],
    perAttemptMs: 15_000,
  },
];

/** A provider that refused (rate limit, rejected key) is skipped until this time. */
const providerPause = new Map<string, number>();
const MAX_PROVIDER_PAUSE_MS = 10 * 60_000;

/** Forget remembered provider pauses. For tests. */
export function resetProviderPauses(): void {
  providerPause.clear();
}

/** Which providers have a key set, in the order they are asked. Names only, never keys. */
export function configuredAiProviders(env: NodeJS.ProcessEnv = process.env): string[] {
  return [...FAST_PROVIDERS.filter((p) => env[p.keyEnv]).map((p) => p.id), ...(env.OPENROUTER_API_KEY ? ["openrouter"] : [])];
}

function retryAfterMs(response: Response): number | null {
  const header = typeof response.headers?.get === "function" ? response.headers.get("retry-after") : null;
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const at = Date.parse(header);
  return Number.isNaN(at) ? null : at - Date.now();
}

type FastOutcome = { result: AiResult & { ok: true } } | { tried: boolean };

async function askFastProviders(
  messages: AiMessage[],
  opts: { maxTokens?: number; temperature?: number },
  deadline: number
): Promise<FastOutcome> {
  let tried = false;
  for (const provider of FAST_PROVIDERS) {
    const key = process.env[provider.keyEnv];
    if (!key) continue;
    const pausedUntil = providerPause.get(provider.id) ?? 0;
    if (Date.now() < pausedUntil) continue;
    const preferred = process.env[provider.modelEnv]?.trim();
    const models = [...new Set([preferred, ...provider.models].filter((m): m is string => Boolean(m)))];

    for (const model of models) {
      const remaining = deadline - Date.now();
      if (remaining < 3_000) return { tried };
      tried = true;
      const send = (withTemperature: boolean) =>
        fetchWithTimeout(
          provider.url,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
            body: JSON.stringify({
              model,
              messages,
              max_tokens: opts.maxTokens ?? 1200,
              ...(withTemperature ? { temperature: opts.temperature ?? 0.3 } : {}),
            }),
          },
          Math.min(provider.perAttemptMs, Math.max(1_000, deadline - Date.now()))
        );
      let response: Response;
      // The body of a refusal already read, so it is not read twice.
      let refusal: string | null = null;
      try {
        response = await send(true);
        /*
          Newer models refuse the sampling settings older ones need (Google's
          note for Gemini 3.5 and 3.6: "remove temperature"). A 400 that names
          the temperature is asked once more without it, so a "-latest" alias
          moving to such a model does not cost the answer.
        */
        if (response.status === 400) {
          refusal = await response.text().catch(() => "");
          if (/temperature|sampling/i.test(refusal) && deadline - Date.now() > 3_000) {
            response = await send(false);
            refusal = null;
          }
        }
      } catch (error) {
        // Slow or unreachable: the next provider, not the next model here.
        console.error("[ai] provider request failed", provider.id, model, error);
        break;
      }

      if (!response.ok) {
        const text = refusal ?? (await response.text().catch(() => ""));
        console.error("[ai] provider error", provider.id, model, response.status, text.slice(0, 200));
        // A model with no free allowance at all ("limit: 0") says nothing about the others: try the next.
        if (response.status === 429 && /limit:\s*0\b/.test(text)) continue;
        if (response.status === 429) {
          // Groq's limits are per model: another model may well have room.
          // Gemini's free limits are per project, so the provider waits.
          if (provider.id === "groq") continue;
          providerPause.set(provider.id, Date.now() + Math.min(MAX_PROVIDER_PAUSE_MS, Math.max(15_000, retryAfterMs(response) ?? 60_000)));
          break;
        }
        if (response.status === 401 || response.status === 403) {
          // A wrong or revoked key: say so in the log, and stop asking for a while.
          providerPause.set(provider.id, Date.now() + MAX_PROVIDER_PAUSE_MS);
          break;
        }
        // 400 and 404 are how a retired or misspelt model answers; 5xx is one model's trouble.
        continue;
      }

      const data = (await response.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: string } }>; model?: string };
      const content = stripReasoning(data.choices?.[0]?.message?.content ?? "");
      if (!content) continue;
      const served = typeof data.model === "string" && data.model.trim() ? data.model.trim() : model;
      return { result: { ok: true, content, model: `${served} (${provider.label})`, requestedModel: model } };
    }
  }
  return { tried };
}

/**
 * Asks for a completion: the fast providers first (when configured), then
 * OpenRouter. Never throws: a missing key or a provider failure comes back
 * as {ok:false, error}, the same graceful-degradation discipline as every
 * other external-data handler in this project.
 */
export async function getAiCompletion(
  messages: AiMessage[],
  opts: { model?: string; maxTokens?: number; temperature?: number; deadlineMs?: number } = {}
): Promise<AiResult> {
  const deadline = Date.now() + (opts.deadlineMs ?? 30_000);
  // A specific model asked for by name is an OpenRouter model.
  if (!opts.model) {
    const fast = await askFastProviders(messages, opts, deadline);
    if ("result" in fast) return fast.result;
    if (!process.env.OPENROUTER_API_KEY && fast.tried) {
      return { ok: false, error: AI_MESSAGES.busy, reason: "busy" };
    }
  }
  return openRouterCompletion(messages, { ...opts, deadlineMs: Math.max(0, deadline - Date.now()) });
}

/**
 * OpenRouter's free models, as the app used them before the fast providers.
 * Thin abstraction over the AI provider so swapping providers later is a
 * config change, not a rewrite.
 */
async function openRouterCompletion(
  messages: AiMessage[],
  opts: {
    model?: string;
    maxTokens?: number;
    temperature?: number;
    /**
     * Total time for every attempt together. Defaults to 30 s, inside the
     * client's 40 s. Callers that spend time before asking (the agents fetch
     * their evidence first) pass what is left, so a retry never lands after
     * the visitor's browser has given up.
     */
    deadlineMs?: number;
  } = {}
): Promise<AiResult> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  // A configured OPENROUTER_MODEL of "openrouter/free" (the old default in
  // .env.example) means "no preference", not "random every time".
  const configured = opts.model || process.env.OPENROUTER_MODEL;
  const requestedModel = configured && configured !== FREE_ROUTER ? configured : PREFERRED_FREE_MODELS[0]!;

  if (!apiKey) {
    return {
      ok: false,
      error: "AI features aren't configured yet. A GROQ_API_KEY (fast, free) or an OPENROUTER_API_KEY is needed on the server.",
      reason: "not-configured",
    };
  }

  /*
    NOTHING OPTIONAL GOES IN THIS BODY.

    A `reasoning: { exclude: true }` was added here once and had to come
    straight back out. OpenRouter does not ignore a parameter no endpoint
    supports and it does not answer 400 - it answers *404, "No endpoints
    found that support the provided ... value"*. With the free router picking
    a different model per request, an optional flag became a coin-flip on
    whether any answer came back at all.

    So: model, messages, max_tokens, temperature. Every one is supported by
    every chat endpoint. Anything beyond them has to be worth losing every
    answer from a model that doesn't implement it.
  */
  const send = (model: string, timeoutMs: number) =>
    fetchWithTimeout(
      OPENROUTER_URL,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          "HTTP-Referer": process.env.PUBLIC_APP_URL || "http://localhost:5173",
          "X-Title": "maNOWj GeoIntel",
        },
        body: JSON.stringify({
          model,
          messages,
          max_tokens: opts.maxTokens ?? 1200,
          temperature: opts.temperature ?? 0.3,
        }),
      },
      timeoutMs
    );

  /*
    Two attempts, and the second is the point.

    Reported live: Travel Intelligence and Make My Trip both showed "The AI
    provider returned an empty response", while the Navigation agent - same
    location, same moment - returned a genuinely good paragraph written by
    poolside/laguna-xs-2.1. Nothing was down. The free router had handed
    those two requests to a reasoning model, which spent its whole token
    budget thinking and returned an empty `content`.

    The router picks a model at RANDOM per request, so the single most
    effective response to a bad roll is to roll again. That is what this
    loop is: one retry, with the free router, which lands on a different
    model. It covers the three failures that a different model genuinely
    fixes - empty content, a 404 for a model slug that no longer exists, and
    a 5xx from one provider - and deliberately does not cover the two it
    cannot: a rejected API key and a rate limit, where a second request only
    wastes quota or makes the limit worse.
  */
  // Pinned models first, the random router last. Up to four, but every
  // attempt has to fit inside the client's 35-second budget - see `deadline`.
  const attempts = [...new Set([requestedModel, ...PREFERRED_FREE_MODELS, FREE_ROUTER])].slice(0, 4);
  /*
    The client aborts at 40 s (AGENT_REQUEST_TIMEOUT_MS in src/services/ai.ts).
    Two attempts have to finish inside that, so each gets half the old 25s
    budget plus a little. A retry that arrives after the client has already
    given up is worse than no retry - it burns free-tier quota for nobody.
  */
  // 20s each, capped by the overall deadline below. Current free models think
  // before they answer, which takes longer than the old 11s allowed for; a
  // model that is merely busy refuses in under a second, so a long allowance
  // for each attempt costs nothing when the first one is unavailable.
  const perAttemptMs = 20_000;
  // The whole answer must arrive before the client gives up at 35s. A busy
  // model usually refuses in under a second, so four attempts normally fit;
  // when time is short the remaining ones get what is left, and an attempt
  // with under 4 seconds left is not started at all.
  const deadline = Date.now() + (opts.deadlineMs ?? 30_000);
  let lastError = AI_UNAVAILABLE;
  let lastReason: AiFailureReason = "unavailable";

  // During a remembered account limit (see accountPause), free models are
  // not asked at all: the answer is already known, and asking costs quota.
  if (accountPause && Date.now() >= accountPause.until) accountPause = null;
  const paused = accountPause;
  const toTry = paused ? attempts.filter((model) => !isFreeModel(model)) : attempts;
  if (paused && toTry.length === 0) {
    return { ok: false, error: paused.reason === "minute-limit" ? AI_MESSAGES.minuteLimit : AI_MESSAGES.dailyLimit, reason: paused.reason };
  }

  for (let i = 0; i < toTry.length; i += 1) {
    const model = toTry[i]!;
    const remaining = deadline - Date.now();
    const isLast = i === toTry.length - 1 || remaining - Math.min(perAttemptMs, remaining) < 4_000;
    if (i > 0 && remaining < 4_000) return { ok: false, error: lastError, reason: lastReason };

    try {
      const response = await send(model, Math.min(perAttemptMs, remaining));

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        console.error("[ai] provider error", model, response.status, text.slice(0, 300));

        // A flat "temporarily unavailable" for every non-2xx status hid the
        // difference between "this will pass in a minute" and "this will
        // never work until you fix something".
        if (response.status === 401 || response.status === 403) {
          return { ok: false, error: "The AI provider rejected the configured API key (unauthorized). Check OPENROUTER_API_KEY.", reason: "key-rejected" };
        }
        if (response.status === 402) {
          // A negative balance blocks free models too, so no other model helps.
          return { ok: false, error: "The AI service's account needs attention, so Ask maNOWj can't answer right now.", reason: "account" };
        }
        if (response.status === 429) {
          /*
            Two different things answer 429, and only one of them is final.

            This account's free-model limit (per minute or per day) applies
            to every free model, so trying another only spends more of the
            day's allowance; see rateLimitScope. But a single popular free
            model being "temporarily rate-limited upstream" is common and
            says nothing about the others - and this used to give up on the
            first one, so Ask maNOWj reported "quota hit" while the backup
            model was sitting idle. Seen live on 2026-11-06.
          */
          const { scope, resetAt } = rateLimitScope(text);
          if (scope !== "upstream" && isFreeModel(model)) {
            pauseFor(scope, resetAt, Date.now());
            return scope === "minute"
              ? { ok: false, error: AI_MESSAGES.minuteLimit, reason: "minute-limit" }
              : { ok: false, error: AI_MESSAGES.dailyLimit, reason: "daily-limit" };
          }
          lastError = AI_MESSAGES.busy;
          lastReason = "busy";
          if (isLast) return { ok: false, error: lastError, reason: lastReason };
          continue;
        }
        if (response.status === 404) {
          /*
            A model slug that no longer exists, or a request no endpoint can
            serve as asked. Neither is temporary and neither is fixed by
            waiting, so if this is the last word it points at the setting.

            It names `requestedModel`, not `model`: by the time this is the
            final error the loop may have fallen through to the free router,
            and naming that would send the reader to change a value they
            never set. The configured slug is the one they can act on.
          */
          lastError = `No AI endpoint matched this request. Check the OPENROUTER_MODEL setting ("${requestedModel}"). This is a configuration problem, not an outage.`;
          lastReason = "no-endpoint";
        } else {
          lastError = AI_UNAVAILABLE;
          lastReason = "unavailable";
        }
        if (isLast) return { ok: false, error: lastError, reason: lastReason };
        continue;
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        /*
          Parsed away and thrown out in an earlier version, which is why
          every answer used to be labelled with the slug we ASKED for.
          OpenRouter names the model that actually served the request here,
          and with a router slug this is the only place it appears.
        */
        model?: string;
      };
      const content = stripReasoning(data.choices?.[0]?.message?.content ?? "");

      if (!content) {
        console.warn("[ai] empty content from", model, "(rolling for a different model)");
        lastError = AI_UNAVAILABLE;
        lastReason = "empty";
        if (isLast) return { ok: false, error: lastError, reason: lastReason };
        continue;
      }

      const served = typeof data.model === "string" && data.model.trim() ? data.model.trim() : model;
      return { ok: true, content, model: served, requestedModel };
    } catch (error) {
      console.error("[ai] request failed", model, error);
      lastError = AI_UNAVAILABLE;
      lastReason = "unavailable";
      if (isLast) return { ok: false, error: lastError, reason: lastReason };
    }
  }

  return { ok: false, error: lastError, reason: lastReason };
}
