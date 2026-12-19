import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeReqRes } from "./testUtils";

/*
  Audit, 20 December 2026. The feedback form, the team application and the
  Copilot trimmed their text fields as if they were always strings:
  `(body.message || "").trim()`. A field sent as a number, an array or an
  object (any client, not ours) threw "trim is not a function", which the
  catch-all turned into a 500 and an error in the logs, where it should be
  a 400 that says what's wrong with the request (or the field is ignored).
*/
afterEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function post(route: string, body: unknown) {
  vi.resetModules();
  // No storage and no AI keys: the request must be answered on its merits before either is needed.
  vi.stubEnv("SUPABASE_URL", "");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  const { default: handler } = await import(`../../api/_routes/${route}`);
  const r = fakeReqRes({});
  r.req.method = "POST";
  r.req.body = body;
  await handler(r.req, r.res);
  return r;
}

describe("text fields that aren't text", () => {
  it("feedback: a message that is a number is not a crash", async () => {
    const r = await post("feedback", { deviceId: "device-1", rating: 5, message: 12345 });
    expect(r.statusCode).not.toBe(500);
  });

  it("feedback: a device id that is an object is refused, not a crash", async () => {
    const r = await post("feedback", { deviceId: { a: 1 }, rating: 5 });
    expect(r.statusCode).toBe(400);
  });

  it("team application: a name that is a number is refused as missing, not a crash", async () => {
    const r = await post("team-apply", { name: 42, email: "a@example.com" });
    expect(r.statusCode).toBe(400);
  });

  it("team application: an email that is an array is refused, not a crash", async () => {
    const r = await post("team-apply", { name: "Asha", email: ["a@example.com"] });
    expect(r.statusCode).toBe(400);
  });

  it("Copilot: a question that is a number is refused, not a crash", async () => {
    const r = await post("ai/copilot", { question: 7 });
    expect(r.statusCode).toBe(400);
  });
});
