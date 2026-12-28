import { describe, expect, it } from "vitest";
import { builtInAnswer } from "../../api/_lib/appHelp";

/**
 * The people answers Ask maNOWj gives without an AI model. Sreeja and Seema
 * stay (Manoj's own words, 14 December 2026; appHelp.test.ts checks every
 * spelling). The answers added for his office's week with the chat (15 to
 * 22 December 2026), and the funny answer for any other name, were taken out
 * on 28 December 2026, names and all: those questions go to the model again,
 * whose rules keep Manoj's private life private.
 */

describe("the people answers", () => {
  it("keeps Sreeja and Seema, with or without a place picked", () => {
    for (const hasPlace of [false, true]) {
      expect(builtInAnswer("who is sreeja", hasPlace)).toEqual({ topic: "person", answer: "Sreeja is Manoj Kumar's sister, and I don't know why she gets angry about everything." });
      expect(builtInAnswer("Seema evaru?", hasPlace)).toEqual({ topic: "person", answer: "Seema is Manoj's best friend and the biggest idiot." });
    }
  });

  it.each([
    // The questions about groups that the office week answered.
    "who are manoj's best friends",
    "who are Manoj's leads?",
    "who is manoj's inspiration",
    "who is manoj's jaan",
    "who broke the office door?",
    // Any other name, which got a funny answer that week.
    "who is jyothi",
    "Jyothi evaru?",
    "ravi kumar kaun hai",
    "జ్యోతి ఎవరు",
  ])("leaves %s to the model", (question) => {
    expect(builtInAnswer(question, false)).toBeNull();
    expect(builtInAnswer(question, true)).toBeNull();
  });

  it("still leaves other questions that mention Sreeja or Seema to the model", () => {
    expect(builtInAnswer("where does sreeja live", false)).toBeNull();
    expect(builtInAnswer("who is sreeja's brother", false)).toBeNull();
    expect(builtInAnswer("Seema Hospital near me", true)).toBeNull();
  });

  it("keeps the app's own answers about Manoj and itself", () => {
    expect(builtInAnswer("who is manoj", false)?.topic).toBe("founder");
    expect(builtInAnswer("who are you", false)?.topic).toBe("assistant");
    expect(builtInAnswer("who is the founder", false)?.topic).toBe("builder");
  });
});
