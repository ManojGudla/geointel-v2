import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeReqRes } from "./testUtils";
import handler, { bearingsParam, describeStep } from "../../api/_routes/route";
import {
  TOMTOM_ROUTE_SOURCE,
  instructionOf,
  manoeuvreOf,
  optionsFromTomTom,
  resetTomTomPause,
  stepsOf,
  tomtomPaused,
  tomtomRouteUrl,
  type TomTomInstruction,
  type TomTomRoute,
} from "../../api/_lib/tomtomRoute";

/*
  Driving directions with live traffic (2 January 2027: "directions and
  navigation need to be accurate"). The free routers' times are free-flow,
  as if the roads were empty; with the site's TomTom key a driving route now
  comes with the traffic on the roads, and falls back to the free routers
  whenever TomTom cannot give one.

  MOCK: every router here is a fake, answering by host name. These tests
  prove what the app does with TomTom's answers and its refusals, not what
  TomTom's real routes are.
*/

const KEY = "test-key-not-real-0123";

/** A TomTom answer: Hyderabad, HITEC City to Punjagutta, two routes. */
function tomtomAnswer() {
  const points = [
    { latitude: 17.4435, longitude: 78.3772 },
    { latitude: 17.44, longitude: 78.39 },
    { latitude: 17.43, longitude: 78.42 },
    { latitude: 17.4262, longitude: 78.4508 },
  ];
  const instructions: TomTomInstruction[] = [
    { routeOffsetInMeters: 0, travelTimeInSeconds: 0, point: points[0]!, maneuver: "DEPART", message: "Leave from Mindspace Road", street: "Mindspace Road" },
    { routeOffsetInMeters: 1200, travelTimeInSeconds: 240, point: points[1]!, maneuver: "TURN_RIGHT", message: "Turn right onto Road No. 36", street: "Road No. 36", turnAngleInDecimalDegrees: 88 },
    { routeOffsetInMeters: 5200, travelTimeInSeconds: 1140, point: points[2]!, maneuver: "ROUNDABOUT_LEFT", roundaboutExitNumber: 3, street: "", roadNumbers: ["NH65"] },
    { routeOffsetInMeters: 9000, travelTimeInSeconds: 2100, point: points[3]!, maneuver: "ARRIVE_LEFT", message: "You have arrived at your destination, on the left" },
  ];
  return {
    routes: [
      {
        summary: { lengthInMeters: 9000, travelTimeInSeconds: 2100, trafficDelayInSeconds: 780, noTrafficTravelTimeInSeconds: 1320 },
        legs: [{ points }],
        guidance: { instructions },
      },
      {
        summary: { lengthInMeters: 10400, travelTimeInSeconds: 2400, trafficDelayInSeconds: 300, noTrafficTravelTimeInSeconds: 2100 },
        legs: [{ points: [points[0]!, points[3]!] }],
        guidance: { instructions: [instructions[0]!, instructions[3]!] },
      },
    ],
  };
}

const OSRM = {
  code: "Ok",
  routes: [{ distance: 9100, duration: 1260, geometry: { coordinates: [[78.3772, 17.4435], [78.4508, 17.4262]] }, legs: [{ steps: [{ distance: 9100, duration: 1260, name: "Old Mumbai Highway", maneuver: { type: "depart", location: [78.3772, 17.4435] } }] }] }],
};

const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });

let seed = 0;
/** A new pair of points each test: the route answers are cached by their coordinates. */
function query(extra: Record<string, string> = {}) {
  seed += 0.0011;
  return { fromLat: `${17.4435 + seed}`, fromLon: `${78.3772 + seed}`, toLat: `${17.4262 + seed}`, toLon: `${78.4508 + seed}`, mode: "car", ...extra };
}

beforeEach(() => {
  resetTomTomPause();
  vi.stubEnv("TOMTOM_API_KEY", KEY);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a driving route with live traffic (MOCK TomTom)", () => {
  it("asks TomTom first, with the traffic now, and says the times include it", async () => {
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        asked.push(url);
        return url.startsWith("https://api.tomtom.com/") ? reply(tomtomAnswer()) : reply(OSRM);
      })
    );
    const r = fakeReqRes(query());
    await handler(r.req, r.res);
    expect(r.statusCode).toBe(200);
    expect(asked).toHaveLength(1);
    const asking = new URL(asked[0]!);
    expect(asking.pathname).toMatch(/^\/routing\/1\/calculateRoute\/17\.\d+,78\.\d+:17\.\d+,78\.\d+\/json$/);
    expect(asking.searchParams.get("traffic")).toBe("true");
    expect(asking.searchParams.get("travelMode")).toBe("car");
    expect(asking.searchParams.get("computeTravelTimeFor")).toBe("all");
    expect(asking.searchParams.get("instructionsType")).toBe("text");

    const route = (r.body as { route: Record<string, unknown> & { options: Array<Record<string, unknown>>; steps: Array<Record<string, unknown>> } }).route;
    expect(route.source).toBe(TOMTOM_ROUTE_SOURCE);
    expect(route.durationSeconds).toBe(2100);
    expect(route.distanceMeters).toBe(9000);
    expect(route.liveTraffic).toMatchObject({ delaySeconds: 780, withoutTrafficSeconds: 1320 });
    expect(Number.isNaN(Date.parse((route.liveTraffic as { checkedAt: string }).checkedAt))).toBe(false);
    expect(route.alternatives).toBe(1);
    expect(route.options.map((o) => [o.summary, o.trafficDelaySeconds, o.withoutTrafficSeconds])).toEqual([
      ["Fastest", 780, 1320],
      ["5 min slower · 1.4 km longer", 300, 2100],
    ]);
    // Each step: from this manoeuvre to the next, with its own point, in the words and arrows the app uses.
    expect(route.steps).toEqual([
      { instruction: "Leave from Mindspace Road", distanceMeters: 1200, durationSeconds: 240, location: [78.3772, 17.4435], type: "depart" },
      { instruction: "Turn right onto Road No. 36", distanceMeters: 4000, durationSeconds: 900, location: [78.39, 17.44], type: "turn", modifier: "right" },
      { instruction: "At the roundabout, take exit 3 onto NH65", distanceMeters: 3800, durationSeconds: 960, location: [78.42, 17.43], type: "roundabout", modifier: "left" },
      { instruction: "You have arrived at your destination, on the left", distanceMeters: 0, durationSeconds: 0, location: [78.4508, 17.4262], type: "arrive", modifier: "left" },
    ]);
    // The key is in TomTom's address only: never in what the visitor gets back.
    expect(JSON.stringify(r.body)).not.toContain(KEY);
  });

  it("starts a route on the move the way the car is going", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (asked.push(url), reply(tomtomAnswer()))));
    const r = fakeReqRes(query({ heading: "271.6" }));
    await handler(r.req, r.res);
    expect(new URL(asked[0]!).searchParams.get("vehicleHeading")).toBe("272");
  });

  it("goes to the free routers when TomTom refuses (the day's free routes used up), says the times are free-flow, and stops asking TomTom for a while", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const hosts: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        hosts.push(new URL(url).hostname);
        return url.startsWith("https://api.tomtom.com/") ? reply({ error: "quota" }, 429) : reply(OSRM);
      })
    );
    const first = fakeReqRes(query());
    await handler(first.req, first.res);
    expect(first.statusCode).toBe(200);
    const route = (first.body as { route: { source: string; liveTraffic?: unknown; durationSeconds: number } }).route;
    expect(route.source).toBe("routing.openstreetmap.de");
    expect(route.liveTraffic).toBeUndefined();
    expect(route.durationSeconds).toBe(1260);
    expect(hosts).toEqual(["api.tomtom.com", "routing.openstreetmap.de"]);
    expect(tomtomPaused()).toBe(true);
    // Nothing logged carries the key.
    expect(JSON.stringify(warn.mock.calls)).not.toContain(KEY);

    const second = fakeReqRes(query());
    await handler(second.req, second.res);
    expect(hosts.slice(2)).toEqual(["routing.openstreetmap.de"]);
  });

  it("a TomTom 'no route' still lets the free routers try, and pauses nothing", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.startsWith("https://api.tomtom.com/") ? reply({ detailedError: { code: "NO_ROUTE_FOUND" } }, 400) : reply(OSRM))));
    const r = fakeReqRes(query());
    await handler(r.req, r.res);
    expect(r.statusCode).toBe(200);
    expect((r.body as { route: { source: string } }).route.source).toBe("routing.openstreetmap.de");
    expect(tomtomPaused()).toBe(false);
  });

  it("falls back the same way when TomTom is unreachable", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.startsWith("https://api.tomtom.com/")) throw new TypeError(`fetch failed for ${url}`);
        return reply(OSRM);
      })
    );
    const r = fakeReqRes(query());
    await handler(r.req, r.res);
    expect(r.statusCode).toBe(200);
    expect((r.body as { route: { liveTraffic?: unknown } }).route.liveTraffic).toBeUndefined();
  });

  it("never for walking or cycling: traffic does not change them, and their routers know the footpaths", async () => {
    const hosts: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (hosts.push(new URL(url).hostname), reply(OSRM))));
    for (const mode of ["walk", "bike"]) {
      const r = fakeReqRes(query({ mode }));
      await handler(r.req, r.res);
    }
    expect(hosts).not.toContain("api.tomtom.com");
  });

  it("without the key, exactly as before: the free routers", async () => {
    vi.stubEnv("TOMTOM_API_KEY", "");
    const hosts: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (hosts.push(new URL(url).hostname), reply(OSRM))));
    const r = fakeReqRes(query());
    await handler(r.req, r.res);
    expect(hosts).toEqual(["routing.openstreetmap.de"]);
  });
});

describe("the free routers and which way you are going", () => {
  beforeEach(() => vi.stubEnv("TOMTOM_API_KEY", ""));

  it("asks for a start in the direction of travel, give or take 60 degrees", async () => {
    expect(bearingsParam(null)).toBe("");
    expect(bearingsParam(359.7)).toBe("&bearings=0,60;");
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (asked.push(url), reply(OSRM))));
    const r = fakeReqRes(query({ heading: "90" }));
    await handler(r.req, r.res);
    expect(asked[0]).toContain("&bearings=90,60;");
  });

  it("asks again without it when no road near the start goes that way", async () => {
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        asked.push(url);
        return url.includes("bearings=") ? reply({ code: "NoSegment", message: "Could not find a matching segment" }) : reply(OSRM);
      })
    );
    const r = fakeReqRes(query({ heading: "180" }));
    await handler(r.req, r.res);
    expect(r.statusCode).toBe(200);
    expect(asked.some((u) => u.includes("bearings="))).toBe(true);
    expect(asked.at(-1)).not.toContain("bearings=");
  });

  it("ignores a heading that is not a compass bearing", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (asked.push(url), reply(OSRM))));
    const r = fakeReqRes(query({ heading: "400" }));
    await handler(r.req, r.res);
    expect(asked[0]).not.toContain("bearings=");
  });
});

describe("the free routers' instructions", () => {
  const step = (maneuver: { type: string; modifier?: string; exit?: number }, extra: Record<string, string> = {}) => describeStep({ distance: 100, maneuver, ...extra });

  it("name the road by its number when it has no name", () => {
    expect(step({ type: "turn", modifier: "right" }, { name: "", ref: "NH65" })).toBe("Turn right onto NH65");
    expect(step({ type: "turn", modifier: "right" }, { name: "Tank Bund Road", ref: "SH1" })).toBe("Turn right onto Tank Bund Road");
  });

  it("say which side a ramp or an exit is on, and where it is signposted to", () => {
    expect(step({ type: "on ramp", modifier: "slight left" }, { name: "Outer Ring Road", destinations: "Gachibowli" })).toBe("Take the ramp on the left onto Outer Ring Road towards Gachibowli");
    expect(step({ type: "off ramp", modifier: "slight right" }, { exits: "12", destinations: "Kokapet" })).toBe("Take the exit 12 on the right towards Kokapet");
  });

  it("keep left or right at a fork, not 'slightly right'", () => {
    expect(step({ type: "fork", modifier: "slight right" }, { name: "Cyber Towers Road" })).toBe("Keep right onto Cyber Towers Road");
  });

  it("name a large roundabout when it has a name", () => {
    expect(step({ type: "rotary", exit: 2 }, { name: "Road No. 1", rotary_name: "Punjagutta circle" })).toBe("At Punjagutta circle, take exit 2 onto Road No. 1");
    expect(step({ type: "roundabout", exit: 3 }, { name: "Road No. 1" })).toBe("At the roundabout, take exit 3 onto Road No. 1");
  });

  it("say the end of the road, and which way", () => {
    expect(step({ type: "end of road", modifier: "left" }, { name: "Necklace Road" })).toBe("At the end of the road, turn left onto Necklace Road");
  });
});

describe("reading TomTom's answer", () => {
  it("turns its manoeuvre codes into the app's arrows, ramps by their turn angle", () => {
    expect(manoeuvreOf({ routeOffsetInMeters: 0, travelTimeInSeconds: 0, point: { latitude: 0, longitude: 0 }, maneuver: "KEEP_LEFT" })).toEqual({ type: "fork", modifier: "slight left" });
    expect(manoeuvreOf({ routeOffsetInMeters: 0, travelTimeInSeconds: 0, point: { latitude: 0, longitude: 0 }, maneuver: "TAKE_EXIT", turnAngleInDecimalDegrees: -30 })).toEqual({ type: "off ramp", modifier: "slight left" });
    expect(manoeuvreOf({ routeOffsetInMeters: 0, travelTimeInSeconds: 0, point: { latitude: 0, longitude: 0 }, maneuver: "ENTER_MOTORWAY", turnAngleInDecimalDegrees: 25 })).toEqual({ type: "on ramp", modifier: "slight right" });
    expect(manoeuvreOf({ routeOffsetInMeters: 0, travelTimeInSeconds: 0, point: { latitude: 0, longitude: 0 }, maneuver: "MAKE_UTURN" })).toEqual({ type: "turn", modifier: "uturn" });
    expect(manoeuvreOf({ routeOffsetInMeters: 0, travelTimeInSeconds: 0, point: { latitude: 0, longitude: 0 }, maneuver: "SOMETHING_NEW" })).toEqual({ type: "continue", modifier: "straight" });
  });

  it("uses TomTom's own sentence, and writes one only from what TomTom said", () => {
    const at = { routeOffsetInMeters: 0, travelTimeInSeconds: 0, point: { latitude: 0, longitude: 0 } };
    expect(instructionOf({ ...at, maneuver: "TURN_LEFT", message: "Turn left onto Road No. 12" }, { type: "turn", modifier: "left" })).toBe("Turn left onto Road No. 12");
    expect(instructionOf({ ...at, maneuver: "TURN_LEFT", street: "Road No. 12" }, { type: "turn", modifier: "left" })).toBe("Turn left onto Road No. 12");
    expect(instructionOf({ ...at, maneuver: "BEAR_RIGHT", roadNumbers: ["NH44"] }, { type: "turn", modifier: "slight right" })).toBe("Turn slightly right onto NH44");
    expect(instructionOf({ ...at, maneuver: "TAKE_EXIT", exitNumber: "4" }, { type: "off ramp", modifier: "slight left" })).toBe("Take the exit 4");
    expect(instructionOf({ ...at, maneuver: "MAKE_UTURN" }, { type: "turn", modifier: "uturn" })).toBe("Make a U-turn");
  });

  it("leaves out a route with no line or no turns, rather than drawing half of one", () => {
    const answer = tomtomAnswer();
    const broken: TomTomRoute = { summary: { lengthInMeters: 1, travelTimeInSeconds: 1 }, legs: [{ points: [] }], guidance: { instructions: [] } };
    expect(optionsFromTomTom({ routes: [broken, ...answer.routes] })).toHaveLength(2);
    expect(optionsFromTomTom({})).toEqual([]);
  });

  it("measures each step from its own manoeuvre to the next", () => {
    const steps = stepsOf(tomtomAnswer().routes[0]!);
    expect(steps.map((s) => s.distanceMeters)).toEqual([1200, 4000, 3800, 0]);
    expect(steps.reduce((sum, s) => sum + s.distanceMeters, 0)).toBe(9000);
    expect(steps.reduce((sum, s) => sum + s.durationSeconds, 0)).toBe(2100);
  });

  it("puts the heading in as a whole compass degree", () => {
    expect(new URL(tomtomRouteUrl({ lat: 1, lon: 2 }, { lat: 3, lon: 4 }, "k", 359.6)).searchParams.get("vehicleHeading")).toBe("0");
    expect(new URL(tomtomRouteUrl({ lat: 1, lon: 2 }, { lat: 3, lon: 4 }, "k", -90)).searchParams.get("vehicleHeading")).toBe("270");
    expect(new URL(tomtomRouteUrl({ lat: 1, lon: 2 }, { lat: 3, lon: 4 }, "k")).searchParams.has("vehicleHeading")).toBe(false);
  });
});
