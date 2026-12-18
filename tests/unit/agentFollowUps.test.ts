import { describe, expect, it } from "vitest";
import { FOLLOW_UPS } from "../../src/features/ai/agentFollowUps";
import { planQuestion } from "../../src/features/ai/placeInQuestion";

/*
  "Ask next" under each agent (17 December 2026: "more interactive ai
  agents"). Every follow-up must be one the chat answers from the map, with
  real places and Directions, never one left to a second AI guess.
*/
describe("the agents' follow-up questions", () => {
  it("are all answered by a map search, about the place on screen", () => {
    for (const [kind, questions] of Object.entries(FOLLOW_UPS)) {
      expect(questions.length, kind).toBeGreaterThanOrEqual(2);
      for (const question of questions) {
        const plan = planQuestion(question);
        expect(plan.command, `${kind}: ${question}`).not.toBeNull();
        expect(plan.place, `${kind}: ${question}`).toBeNull();
        expect(["within", "nearest"], `${kind}: ${question}`).toContain(plan.command!.operation);
      }
    }
  });
});

describe("Ask next, under an agent's answer", () => {
  it("asks the tapped question in the chat, about the place on screen", async () => {
    const { render, screen, fireEvent, cleanup } = await import("@testing-library/react");
    const { createElement } = await import("react");
    const { useAiStore } = await import("../../src/stores/aiStore");
    const { useLocationStore } = await import("../../src/stores/locationStore");
    const { agentSubject } = await import("../../src/features/ai/agentSubject");
    const { AgentCard } = await import("../../src/features/ai/AgentCard");
    const KOTI = { lat: 17.3857, lon: 78.4867, name: "Koti", displayName: "Koti, Hyderabad", address: {}, source: "test" };
    useLocationStore.setState({ selectedLocation: KOTI as never });
    useAiStore.setState({
      isCopilotOpen: false,
      queuedQuestion: null,
      agentRuns: {
        ...useAiStore.getState().agentRuns,
        travel: {
          status: "done",
          subject: agentSubject(KOTI),
          result: { kind: "travel", summary: "Koti is a busy market area.", sources: [], generatedAt: new Date().toISOString(), model: "test" },
        },
      },
    });
    render(createElement(AgentCard, { definition: { kind: "travel", label: "Travel", icon: "✈️", description: "Getting around." } }));
    const group = screen.getByRole("group", { name: "Ask next" });
    fireEvent.click(screen.getByRole("button", { name: "Hotels near here" }));
    expect(useAiStore.getState()).toMatchObject({ isCopilotOpen: true, queuedQuestion: "Hotels near here" });
    expect(group.querySelectorAll("button").length).toBe(FOLLOW_UPS.travel.length);
    cleanup();
  });
});
