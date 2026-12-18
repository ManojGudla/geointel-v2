import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useAiStore } from "@/stores/aiStore";
import { useLocationStore } from "@/stores/locationStore";
import { askCopilot } from "@/services/ai";
import { useAgentAnchor } from "./agentAnchor";
import { useMotionPreference } from "@/hooks/useMotionPreference";
import { panelRiseFromBottom } from "@/lib/motionVariants";
import { formatAiText } from "@/lib/formatAiText";
import { ChatAnswer } from "./ChatAnswer";
import { contextSummary, copilotSuggestions } from "./copilotSuggestions";
import { useGisUiStore } from "@/stores/gisUiStore";
import { useMapStore } from "@/stores/mapStore";
import { useAnalysisStore } from "@/stores/analysisStore";
import type { GISLayerId } from "@/types/gis";
import { BUILT_IN_HELP_MODEL, MAP_SEARCH_MODEL } from "@/types/ai";
import { useShellStore } from "@/stores/shellStore";
import "./CopilotPanel.css";
import { describeAiFailure } from "./aiErrors";
import { placeKeyOf, useMapQuestions } from "./useMapQuestions";
import { placesNamedIn, startPoint } from "@/features/routing/PlaceDirections";

export function CopilotPanel() {
  const isOpen = useAiStore((s) => s.isCopilotOpen);
  const close = useAiStore((s) => s.closeCopilot);
  const messages = useAiStore((s) => s.messages);
  const isAsking = useAiStore((s) => s.isAsking);
  const radiusMeters = useLocationStore((s) => s.radiusMeters);
  const layerVisibility = useGisUiStore((s) => s.visibility);
  const is3D = useMapStore((s) => s.is3D);
  const analysisResult = useAnalysisStore((s) => s.result);
  const addMessage = useAiStore((s) => s.addMessage);
  const setAsking = useAiStore((s) => s.setAsking);
  const clearConversation = useAiStore((s) => s.clearConversation);
  const location = useLocationStore((s) => s.selectedLocation);
  // Where to look, never what to say: the server fetches the facts itself.
  const anchor = useAgentAnchor();
  const [draft, setDraft] = useState("");
  const motionEnabled = useMotionPreference();
  /** Which place the conversation so far was about. */
  const historyPlace = useRef<string | null>(null);
  /** Where in the thread the conversation about that place starts. */
  const historyStart = useRef(0);
  // Set when an answer arrives in this session, so only that answer types out.
  const justAnswered = useRef(false);
  /** What the chat is doing while it answers, when there is more to say than dots: "Finding Charminar on the map…". */
  const [pending, setPending] = useState<string | null>(null);
  const mapQuestions = useMapQuestions();
  const openSection = useShellStore((s) => s.openSection);

  const clearThread = () => {
    clearConversation();
    historyPlace.current = null;
    historyStart.current = 0;
  };

  const ask = async (question: string) => {
    const trimmed = question.trim();
    if (!trimmed || isAsking) return;

    // Offline, say so without sending a request that cannot arrive, and keep
    // what they typed.
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      addMessage({ role: "assistant", content: describeAiFailure(null, false), isError: true });
      return;
    }

    /*
      A question that says where ("hospitals near Charminar", coordinates, a
      Plus Code, "near me") or asks what is nearby is read here first: the
      map moves there, and a nearby question is answered from the map search
      itself (see useMapQuestions.ts). Read now, before anything is awaited,
      so "near me" asks for the location inside the tap.
    */
    const started = mapQuestions.start(trimmed);
    const threadLength = messages.length;

    /*
      Earlier turns go with the question so a follow-up ("and schools?") is
      understood, but only the turns about the same place. After moving to
      another place, the old turns describe somewhere else, and sending them
      would invite the model to answer with the previous place's numbers.
      Failed attempts are left out; they carry no information. So are
      facts-only replies: their text is a notice, not an answer to follow.
    */
    const historyFor = (placeKey: string) => {
      if (historyPlace.current !== placeKey) {
        historyPlace.current = placeKey;
        historyStart.current = threadLength;
      }
      return messages
        .slice(Math.min(historyStart.current, threadLength))
        .filter((m) => !m.isError && !m.aiUnavailable)
        .map((m) => ({ role: m.role, content: m.content }));
    };

    addMessage({ role: "user", content: trimmed });
    setDraft("");
    setAsking(true);

    try {
      let question = trimmed;
      let askAnchor = anchor;
      let placeKey = placeKeyOf(location);
      if (started) {
        const outcome = await started.finish(setPending);
        for (const notice of outcome.notices) addMessage({ role: "assistant", content: notice, model: MAP_SEARCH_MODEL });
        placeKey = outcome.placeKey;
        if (outcome.reply) {
          historyFor(placeKey);
          justAnswered.current = true;
          addMessage({
            role: "assistant",
            content: outcome.reply.content,
            model: MAP_SEARCH_MODEL,
            mapResult: outcome.reply.mapResult,
            isError: outcome.reply.isError,
            ...(outcome.reply.places?.length ? { places: outcome.reply.places, placesFrom: outcome.reply.placesFrom } : {}),
          });
          if (outcome.reply.isError) setDraft((current) => current || trimmed);
          return;
        }
        if (outcome.ask) {
          question = outcome.ask.question;
          askAnchor = outcome.ask.anchor;
        }
      }
      setPending(null);
      const history = historyFor(placeKey);
      const { answer, sources, model, generatedAt, evidence, removedSentences, aiUnavailable } = await askCopilot(question, askAnchor, undefined, history);
      justAnswered.current = true;
      addMessage({ role: "assistant", content: answer, sources, model, generatedAt, evidence, removedSentences, aiUnavailable });
    } catch (error) {
      addMessage({ role: "assistant", content: describeAiFailure(error), isError: true });
      // Put the question back, so trying again is one press rather than
      // retyping it.
      setDraft((current) => current || trimmed);
    } finally {
      setAsking(false);
      setPending(null);
    }
  };

  /** Only the newest map answer gets the map buttons: the map and Analyse show its result, not an older one's. */
  const lastMapAnswer = analysisResult ? messages.reduce((last, m, i) => (m.mapResult ? i : last), -1) : -1;

  const copilotContext = {
    placeName: location?.name ?? null,
    radiusMeters,
    activeLayers: (Object.entries(layerVisibility) as Array<[GISLayerId, boolean]>).filter(([, on]) => on).map(([id]) => id),
    hasAnalysis: !!analysisResult,
    analysisTitle: analysisResult?.title ?? null,
    is3D,
  };
  const suggestions = copilotSuggestions(copilotContext);

  // A follow-up tapped under an agent's answer: asked here, once, as soon as the chat is free.
  const queuedQuestion = useAiStore((s) => s.queuedQuestion);
  useEffect(() => {
    if (!isOpen || isAsking || !queuedQuestion) return;
    const question = useAiStore.getState().takeQueuedQuestion();
    if (question) void ask(question);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, isAsking, queuedQuestion]);

  const content = (
    <>
      <div className="copilot-panel__head">
        <h2>✨ Ask maNOWj</h2>
        <div className="copilot-panel__headactions">
          {messages.length > 0 && (
            <button type="button" className="copilot-panel__clear" onClick={clearThread}>
              Clear
            </button>
          )}
          <button type="button" onClick={close} aria-label="Close Ask maNOWj">
            ✕
          </button>
        </div>
      </div>

      {/* States what it is looking at, always. An assistant whose
          context is invisible is one the user has to guess at - and guessing
          wrong is how you get an answer about the wrong place. */}
      <p className="copilot-panel__context">{contextSummary(copilotContext)}</p>

      <div className="copilot-panel__thread" aria-live="polite">
        {messages.length === 0 && (
          <div className="copilot-panel__intro">
            <p>Ask anything about {location ? location.name : "GeoIntel"}.</p>
            <div className="copilot-panel__suggestions">
              {suggestions.map((suggestion) => (
                <button key={suggestion} type="button" onClick={() => ask(suggestion)} disabled={isAsking}>
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) =>
          m.role === "assistant" && !m.isError ? (
            // Only the newest answer types itself out; earlier ones (and the
            // whole thread when the panel reopens) appear complete.
            <ChatAnswer
              key={i}
              // The app's own help text is already clean, and formatAiText
              // would join its paragraphs into one block.
              text={m.model === BUILT_IN_HELP_MODEL || m.model === MAP_SEARCH_MODEL ? m.content : formatAiText(m.content)}
              sources={m.sources}
              evidence={m.evidence}
              removedSentences={m.removedSentences}
              animate={i === messages.length - 1 && !!justAnswered.current}
              factsOnly={!!m.aiUnavailable}
              places={{
                // A map answer's own places; an AI answer's, the places in its evidence that it names.
                items: m.places ?? placesNamedIn(m.content, m.evidence),
                from: m.placesFrom ? startPoint(m.placesFrom) : null,
                // On a phone the chat covers the route: close it so the route shows.
                onGo: close,
              }}
              mapActions={
                i === lastMapAnswer
                  ? {
                      // The chat covers much of the map on a phone: closing it shows the marked places.
                      onShowMap: close,
                      onShowList: () => {
                        openSection("tools");
                        close();
                      },
                    }
                  : undefined
              }
            />
          ) : (
            <div key={i} className={`copilot-panel__message copilot-panel__message--${m.role}${m.isError ? " copilot-panel__message--error" : ""}`}>
              <p>{m.content}</p>
            </div>
          )
        )}
        {isAsking && (
          <div className="chat-answer chat-answer--pending" aria-label={pending ?? "Thinking"}>
            <span className="chat-answer__mark" aria-hidden="true">
              ✨
            </span>
            <span className="chat-answer__dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            {pending && <span className="chat-answer__pending-label">{pending}</span>}
          </div>
        )}
      </div>

      {/* Once a conversation is under way the suggestions shrink to one
          scrollable row above the box. As a full list they used to fill most
          of the panel and squeeze the answers into a few lines. */}
      {messages.length > 0 && (
        <div className="copilot-panel__chips" role="group" aria-label="Suggested questions">
          {suggestions.map((q) => (
            <button key={q} type="button" onClick={() => ask(q)} disabled={isAsking}>
              {q}
            </button>
          ))}
        </div>
      )}

      <form
        className="copilot-panel__form"
        onSubmit={(e) => {
          e.preventDefault();
          ask(draft);
        }}
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={location ? `Ask about ${location.name}…` : "Ask a question…"}
          maxLength={500}
          aria-label="Ask maNOWj a question"
        />
        <button type="submit" disabled={isAsking || !draft.trim()}>
          Ask
        </button>
      </form>

    </>
  );

  if (!motionEnabled) {
    if (!isOpen) return null;
    return (
      <div className={`copilot-panel${messages.length > 0 ? " copilot-panel--chatting" : ""}`} role="dialog" aria-label="Ask maNOWj">
        {content}
      </div>
    );
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div className={`copilot-panel${messages.length > 0 ? " copilot-panel--chatting" : ""}`} role="dialog" aria-label="Ask maNOWj" {...panelRiseFromBottom}>
          {content}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
