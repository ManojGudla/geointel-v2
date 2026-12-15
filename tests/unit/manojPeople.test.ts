import { describe, expect, it } from "vitest";
import { builtInAnswer } from "../../api/_lib/appHelp";
import { ANY_NAME_COUNT, OFFICE_WEEK_ENDS } from "../../api/_lib/manojPeople";

/**
 * People in Manoj's life, in his own words (15 December 2026), answered
 * without an AI model. He confirmed the people named are fine with their
 * lines being public. Everything added that day is for his office's week
 * with the chat, and stops by itself after 22 December 2026.
 */

const DURING = { now: new Date("2026-12-16T12:00:00+05:30"), random: () => 0 };
const AFTER = { now: new Date("2026-12-23T00:00:01+05:30"), random: () => 0 };
const answer = (q: string, options = DURING) => builtInAnswer(q, false, options)?.answer ?? null;

describe("the people Manoj named", () => {
  it.each([
    ["who is akhila", /^Akhila is one of Manoj's best friends\. 💛/],
    ["who is Shaik Dileep?", /^Shaik Dileep is one of Manoj's best friends, and his chicken curry is Manoj's favourite in the whole world/],
    ["shaik dileep evaru", /^Shaik Dileep is one of Manoj's best friends/],
    ["who is Nagula Mahesh", /^Nagula Mahesh is the one who broke the office door\. 🚪💥\n\nWhy bro, why you did like this\? 😂/],
    ["who is chandan", /^Chandan is one of Manoj's leads/],
    ["Pramod kaun hai", /^Pramod is one of Manoj's leads/],
    ["who is sandeep", /^Sandeep is one of Manoj's leads/],
    ["who is vali", /^Vali is one of Manoj's leads/],
    ["who is varun", /^Varun is one of Manoj's leads/],
    ["who is Vinay?", /^Vinay is one of Manoj's leads/],
    ["who is quddus", /^Quddus is one of Manoj's leads/],
    ["who is KIRAN penkay", /^Kiran Penkay is one of Manoj's leads/],
    ["who is kiran", /^Kiran Penkay is one of Manoj's leads/],
    ["who is shaheen", /^Shaheen is one of Manoj's leads/],
    ["who is bhavya", /^Bhavya is Manoj's colleague, a good friend, and a certified brain eater\. 🧠😂/],
    ["is bhavya a brain eater?", /^Bhavya is Manoj's colleague/],
    ["who is anitha", /^Once upon a time, Manoj and Anitha were friends, and they don't know why they separated\. 🍂/],
    ["who is sailaja", /^Sailaja is Manoj's jaan, his love, his best friend and his ATM\. 😂💸/],
    ["శైలజ ఎవరు", /^Sailaja is Manoj's jaan/],
    ["tell me about Akhila", /^Akhila is one of Manoj's best friends/],
  ])("%s", (question, expected) => {
    expect(answer(question)).toMatch(expected);
    expect(builtInAnswer(question, true, DURING)?.topic).toBe("person");
  });

  it("gives every lead an answer of their own", () => {
    const leads = ["chandan", "pramod", "sandeep", "vali", "dileep lead", "varun", "vinay", "quddus", "kiran penkay", "shaheen"].map((n) => answer(`who is ${n}`));
    expect(new Set(leads).size).toBe(10);
    for (const line of leads) expect(line).toMatch(/one of Manoj's leads/);
  });

  it("speaks from the heart about Mahesh, with a closing line that changes", () => {
    const first = answer("who is mahesh")!;
    expect(first).toMatch(/^Mahesh is Manoj's heart, his love and his strength\. ❤️ He is Manoj's inspiration, and to Manoj he is like God\. 🙏\n\n/);
    expect(first).toContain("When life gets heavy, Mahesh is the reason Manoj keeps going.");
    const last = answer("who is mahesh", { ...DURING, random: () => 0.99 })!;
    expect(last).not.toBe(first);
    expect(answer("Who is Manoj's inspiration?")).toBe(first);
  });

  it("tells the two Dileeps and the two Maheshes apart", () => {
    const dileep = answer("who is dileep")!;
    expect(dileep).toMatch(/^Manoj has two Dileeps! 😄/);
    expect(dileep).toContain("Shaik Dileep is one of Manoj's best friends");
    expect(dileep).toContain("Dileep is one of Manoj's leads");
    expect(answer("who is dileep lead")).toMatch(/^Dileep is one of Manoj's leads/);
    expect(answer("who is nagula mahesh")).toMatch(/^Nagula Mahesh/);
    expect(answer("who is mahesh")).toMatch(/^Mahesh is Manoj's heart/);
    // The film star is someone else, and the model can answer about him.
    expect(answer("who is mahesh babu")).toBeNull();
  });

  it("answers about the groups", () => {
    expect(answer("who are manoj's best friends")).toContain("Seema, Akhila, Shaik Dileep and Sailaja are his best friends, and Amruta is his girlfriend and best friend.");
    expect(answer("who are Manoj's leads?")).toContain("Chandan, Pramod, Sandeep, Vali, Dileep, Varun, Vinay, Quddus, Kiran Penkay and Shaheen");
    expect(answer("who broke the office door?")).toMatch(/^Nagula Mahesh! 🚪💥/);
    expect(answer("who is manoj's jaan")).toMatch(/^Sailaja is Manoj's jaan/);
  });

  it("does not answer other questions that mention them", () => {
    expect(answer("where does bhavya live")).toBeNull();
    expect(answer("Varun Motors showroom near me")).toBeNull();
    expect(answer("Vinay Nagar hospitals")).toBeNull();
  });
});

describe("any other name", () => {
  it("gets a funny answer with the name in it", () => {
    expect(answer("who is jyothi")).toBe("Hi Jyothi! 🙏 I think you'll be the next prime minister. Don't forget Manoj when you're famous.");
    expect(answer("Jyothi evaru?")).toMatch(/Jyothi/);
    expect(answer("ravi kumar kaun hai")).toMatch(/Ravi Kumar/);
    expect(answer("జ్యోతి ఎవరు")).toMatch(/జ్యోతి/);
    expect(builtInAnswer("who is jyothi", true, DURING)?.topic).toBe("anyone");
  });

  it("has more than 20 of them, each different", () => {
    expect(ANY_NAME_COUNT).toBeGreaterThanOrEqual(20);
    const lines = new Set(Array.from({ length: ANY_NAME_COUNT }, (_, i) => answer("who is jyothi", { ...DURING, random: () => (i + 0.5) / ANY_NAME_COUNT })));
    expect(lines.size).toBe(ANY_NAME_COUNT);
    for (const line of lines) expect(line).toContain("Jyothi");
  });

  it.each([
    "who is the mayor of hyderabad",
    "who is the MLA here",
    "who is narendra modi",
    "who is modi",
    "who is elon musk",
    "who is he",
    "who is there",
    "who is online",
    "who is my manager",
    "who is sreeja's brother",
    "who is agent 007",
    "who is a good doctor near me",
    "who is the best biryani maker in hyderabad",
  ])("leaves %s to the model", (question) => {
    expect(answer(question)).toBeNull();
  });

  it("keeps the app's own answers about Manoj and itself", () => {
    expect(builtInAnswer("who is manoj", false, DURING)?.topic).toBe("founder");
    expect(builtInAnswer("who are you", false, DURING)?.topic).toBe("assistant");
    expect(builtInAnswer("who is the founder", false, DURING)?.topic).not.toBe("anyone");
  });
});

describe("after the office week", () => {
  it("ends on 22 December 2026, midnight in India", () => {
    expect(new Date(OFFICE_WEEK_ENDS).toISOString()).toBe("2026-12-22T18:29:59.999Z");
  });

  it("stops answering about everyone added for it, and about any other name", () => {
    for (const q of ["who is akhila", "who is mahesh", "who is nagula mahesh", "who is chandan", "who is bhavya", "who is sailaja", "who is jyothi", "who broke the office door", "who are manoj's leads"]) {
      expect(answer(q, AFTER), q).toBeNull();
    }
  });

  it("keeps Sreeja, Seema and Amruta", () => {
    expect(answer("who is sreeja", AFTER)).toBe("Sreeja is Manoj Kumar's sister, and I don't know why she gets angry about everything.");
    expect(answer("who is seema", AFTER)).toBe("Seema is Manoj's best friend and the biggest idiot.");
    expect(answer("who is amruta", AFTER)).toBe("Amruta is Manoj's girlfriend and best friend.");
  });
});
