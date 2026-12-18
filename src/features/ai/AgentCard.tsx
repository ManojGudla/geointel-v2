import { useAiStore } from "@/stores/aiStore";
import { useLocationStore } from "@/stores/locationStore";
import { runAgent } from "@/services/ai";
import { aiAttribution } from "@/lib/formatAiMeta";
import { agentSubject, stalenessNotice } from "./agentSubject";
import { readinessNotice } from "./agentReadiness";
import type { ContextPending } from "./useCopilotContext";
import type { AgentDefinition } from "@/types/ai";
import "./AgentCard.css";
import { describeAiFailure } from "./aiErrors";
import { useAgentAnchor } from "./agentAnchor";
import { AgentEvidence } from "./AgentEvidence";
import { formatAiText } from "@/lib/formatAiText";
import { PlaceDirections, placesNamedIn } from "@/features/routing/PlaceDirections";
import { FOLLOW_UPS } from "./agentFollowUps";

const NOTHING_PENDING: ContextPending = { gis: false, weather: false, nearby: false, route: false, officials: false };

export function AgentCard({
  definition,
  pending = NOTHING_PENDING,
}: {
  definition: AgentDefinition;
  pending?: ContextPending;
}) {
  const run = useAiStore((s) => s.agentRuns[definition.kind]);
  const setAgentRun = useAiStore((s) => s.setAgentRun);
  const askInChat = useAiStore((s) => s.askInChat);
  const location = useLocationStore((s) => s.selectedLocation);
  // Where to look, never what to say: the server fetches the facts itself.
  const anchor = useAgentAnchor();

  const subject = agentSubject(location);
  const stale = run.status === "done" ? stalenessNotice(run.subject, subject) : null;
  // Null once this agent's own sources have landed. See agentReadiness.ts
  // for why it is per-agent rather than "wait for everything".
  const waiting = location ? readinessNotice(definition.kind, pending) : null;

  const handleRun = async () => {
    if (!anchor) return;
    // Queued until the AI request gate actually lets this one out - see
    // src/services/aiRequestQueue.ts. onStart is what flips it to "running",
    // so the card never claims to be running while it's really still waiting.
    setAgentRun(definition.kind, { status: "queued", subject });
    try {
      const result = await runAgent(definition.kind, anchor, undefined, () =>
        setAgentRun(definition.kind, { status: "running", subject })
      );
      // `subject` is the one captured above, at click time - the place this
      // request was actually about. See aiStore.ts.
      setAgentRun(definition.kind, { status: "done", result, subject });
    } catch (error) {
      setAgentRun(definition.kind, { status: "error", error: describeAiFailure(error), subject });
    }
  };

  return (
    <div className={`agent-card agent-card--${run.status}`}>
      <div className="agent-card__head">
        <span className="agent-card__icon" aria-hidden="true">
          {definition.icon}
        </span>
        <strong>{definition.label}</strong>
      </div>
      <p className="agent-card__description">{definition.description}</p>

      {run.status === "idle" &&
        (waiting ? (
          /*
            Asking now would spend a request on a half-empty context and
            leave the "I wasn't given that data" answer sitting on the card
            after the data arrived. Named, not a bare "Loading…", because a
            spinner with no subject is indistinguishable from a broken card.
          */
          <span className="agent-card__status">
            <span className="async-panel__spinner" aria-hidden="true" /> {waiting}
          </span>
        ) : location ? (
          <button type="button" onClick={handleRun}>
            Run
          </button>
        ) : (
          /*
            Every agent reads the same "current location data" block, and with
            nothing selected that block is the single line "No location is
            currently selected in the app." So the button used to spend a
            provider request - out of a budget of 15 a minute shared by all
            six cards and Ask maNOWj - to be told what the card can say for
            free. Say it here instead.
          */
          <span className="agent-card__status">Pick a place on the map first.</span>
        ))}
      {run.status === "queued" && (
        <span className="agent-card__status">
          <span className="async-panel__spinner" aria-hidden="true" /> Queued…
        </span>
      )}
      {run.status === "running" && (
        <span className="agent-card__status">
          <span className="async-panel__spinner" aria-hidden="true" /> Running…
        </span>
      )}
      {run.status === "error" && (
        <>
          <p className="agent-card__error">{run.error}</p>
          <button type="button" onClick={handleRun} disabled={!location || !!waiting}>
            Retry
          </button>
        </>
      )}
      {run.status === "done" && run.result && (
        <>
          {/*
            The answer is kept, not discarded - you may still want to read it.
            It is just no longer allowed to present itself as a description of
            what is on screen.
          */}
          {stale && <p className="agent-card__stale">{stale}</p>}
          {run.result.evidence ? (
            <AgentEvidence result={run.result} />
          ) : (
            <p className="agent-card__result">{formatAiText(run.result.summary)}</p>
          )}
          {/* The places the answer names, with directions there: a suggestion should not be a dead end. */}
          {!stale && (
            <PlaceDirections
              places={placesNamedIn([run.result.summary, ...(run.result.findings ?? []).map((f) => f.text)].join(" "), run.result.evidence)}
            />
          )}
          {/* What to ask next: one tap asks it in the chat, about this place (17 December 2026). */}
          {!stale && (
            <div className="agent-card__next" role="group" aria-label="Ask next">
              <span>Ask next</span>
              {FOLLOW_UPS[definition.kind].map((question) => (
                <button key={question} type="button" onClick={() => askInChat(question)}>
                  {question}
                </button>
              ))}
            </div>
          )}
          {run.result.sources.length > 0 && <span className="agent-card__sources">Based on: {run.result.sources.join(", ")}</span>}
          {/*
            Who wrote this, and when. The server used to report the model slug
            it REQUESTED, and no component rendered even that - so an AI answer
            was the only thing in this product that arrived with no source and
            no date, in the one place a reader can least check it themselves.
          */}
          <span className="agent-card__attribution">{aiAttribution(run.result.model, run.result.generatedAt)}</span>
          {/*
            A stale notice with no way to act on it is just a complaint, so
            the button names the fix. "Run for <name>" was the first version
            and it read well until a place was called "Chhatrapati Shivaji
            Maharaj International Airport", which truncated to "Run for
            Chhatra…" in a 160px card - a label that says less than nothing.
            The notice directly above already names the place, so the button
            only has to supply the verb. Disabled with nothing selected, for
            the same reason the idle card has no Run button at all.
          */}
          <button type="button" className="agent-card__rerun" onClick={handleRun} disabled={!location || !!waiting}>
            {/* Re-running mid-load would reproduce the original bug exactly.
                A radius change makes a new query key, so the evidence really
                is absent again rather than merely refreshing. */}
            {waiting ? waiting : stale && location ? "Run for this place" : "Run again"}
          </button>
        </>
      )}
    </div>
  );
}
