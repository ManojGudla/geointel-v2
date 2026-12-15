import { describe, expect, it } from "vitest";
import { asksNothingElse, findCoordinates, findPlaceInQuestion, planQuestion, withoutPlace } from "../../src/features/ai/placeInQuestion";

/**
 * Asked for 14 December 2026: "if the person ask near by places … it need
 * to show and chat bot also if i ask about any thing by using adress or
 * coordinates or with any type it need to provide answer".
 *
 * Ask maNOWj reads the place in a question itself, before any AI: the map
 * has to move there anyway.
 */

const near = (lat: number, lon: number) => ({ lat: expect.closeTo(lat, 4), lon: expect.closeTo(lon, 4) });

describe("coordinates, in every way people paste them", () => {
  it.each([
    ["17.385, 78.4867", 17.385, 78.4867],
    ["what is near 17.3850,78.4867?", 17.385, 78.4867],
    ["17.4,78.5", 17.4, 78.5],
    ["17.385 N, 78.4867 E", 17.385, 78.4867],
    ["N 17.385 E 78.4867", 17.385, 78.4867],
    ["-33.8688, 151.2093", -33.8688, 151.2093],
    [`17°23'06.2"N 78°29'12.0"E`, 17.385056, 78.486667],
    ["lat 17.385 lon 78.4867", 17.385, 78.4867],
    ["latitude: 17.385, longitude: 78.4867", 17.385, 78.4867],
    ["https://www.google.com/maps/place/Charminar/@17.3616,78.4747,17z", 17.3616, 78.4747],
    ["https://maps.google.com/?q=17.385,78.4867", 17.385, 78.4867],
    ["https://www.google.com/maps/search/?api=1&query=17.385%2C78.4867", 17.385, 78.4867],
    ["geo:17.385,78.4867", 17.385, 78.4867],
    ["https://www.openstreetmap.org/?mlat=17.385&mlon=78.4867#map=18/17.385/78.4867", 17.385, 78.4867],
    ["https://www.openstreetmap.org/#map=18/17.3850/78.4867", 17.385, 78.4867],
  ])("%s", (question, lat, lon) => {
    expect(findCoordinates(question)?.point).toEqual(near(lat, lon));
    expect(findPlaceInQuestion(question)?.kind).toBe("coordinates");
  });

  it("does not read distances, prices or versions as a point", () => {
    expect(findCoordinates("hospitals within 1.5 km, 2 km or 3 km")).toBeNull();
    expect(findCoordinates("between 1.5, 2.5 km")).toBeNull();
    expect(findCoordinates("rent is 25000")).toBeNull();
    expect(findCoordinates("version 3.7")).toBeNull();
    expect(findCoordinates("0, 0")).toBeNull();
    expect(findCoordinates("95.1, 200.2")).toBeNull();
  });

  it("takes the coordinates out of the question, leaving what is asked", () => {
    const plan = planQuestion("hospitals within 2 km of 17.3850, 78.4867");
    expect(plan.rest).toBe("hospitals within 2 km of");
    expect(plan.command).toEqual({ operation: "within", category: "hospitals", radiusMeters: 2000 });
  });
});

describe("Plus Codes", () => {
  it("reads a short code with the place after it as one location", () => {
    expect(findPlaceInQuestion("CF7Q+2V Hyderabad")).toEqual({ kind: "plus-code", query: "CF7Q+2V Hyderabad", text: "CF7Q+2V Hyderabad" });
    expect(findPlaceInQuestion("CF7Q+2V Hyderabad what is here")).toMatchObject({ query: "CF7Q+2V Hyderabad" });
  });

  it("reads a full code alone", () => {
    expect(findPlaceInQuestion("what is at 7J9WCF7Q+2V")).toMatchObject({ kind: "plus-code", query: "7J9WCF7Q+2V" });
  });
});

describe("the person's own position", () => {
  it.each(["hospitals near me", "nearest atm around me", "what's my location", "Where am I?", "naa daggara hospitals", "mere paas ATM kahan hai", "coffee near me"])("%s", (q) => {
    expect(findPlaceInQuestion(q)?.kind).toBe("my-location");
  });

  it("turns a nearby question about it into a map search", () => {
    expect(planQuestion("coffee near me").command).toEqual({ operation: "within", category: "cafes", radiusMeters: 2000 });
    expect(planQuestion("mere paas ATM kahan hai").command).toMatchObject({ operation: "within", category: "atms" });
    expect(planQuestion("what's near me").command).toEqual({ operation: "buffer", radiusMeters: 1000 });
  });
});

describe("place names and addresses", () => {
  it.each([
    ["hospitals near Charminar", "Charminar"],
    ["metro stations near Hitech City", "Hitech City"],
    ["hospitals near IT corridor", "IT corridor"],
    ["petrol bunk near Gachibowli flyover", "Gachibowli flyover"],
    ["restaurants near the bus stand in Kukatpally", "bus stand, Kukatpally"],
    ["weather in Gachibowli today", "Gachibowli"],
    ["what is the rent in Kondapur for 2BHK", "Kondapur"],
    ["I live in Kukatpally, is it good for kids?", "Kukatpally"],
    ["tell me about Hyderabad in Telugu", "Hyderabad"],
    ["where is charminar", "charminar"],
    ["take me to Golconda Fort", "Golconda Fort"],
    ["is Gachibowli safe at night?", "Gachibowli"],
    ["how is Kondapur for living", "Kondapur"],
    ["what is Charminar famous for", "Charminar"],
    ["population of Hyderabad", "Hyderabad"],
    // Telugu and Hindi put the place first.
    ["Ameerpet lo restaurants", "Ameerpet"],
    ["Charminar daggara hospitals", "Charminar"],
    ["Banjara Hills ke paas ATM", "Banjara Hills"],
    ["Kukatpally mein schools", "Kukatpally"],
    ["Ameerpet paas kya hai", "Ameerpet"],
  ])("%s -> %s", (question, query) => {
    const place = findPlaceInQuestion(question);
    expect(place).toMatchObject({ kind: "place", query, strong: true });
  });

  it("reads a question that is only an address, or only a name, as a weaker guess", () => {
    expect(findPlaceInQuestion("Plot 12, Road No 3, Banjara Hills")).toMatchObject({ kind: "place", strong: false });
    expect(findPlaceInQuestion("Golconda Fort")).toMatchObject({ kind: "place", query: "Golconda Fort", strong: false });
    expect(findPlaceInQuestion("500081")).toMatchObject({ kind: "place", query: "500081", strong: false });
  });

  it("reads Telugu and Hindi nearby questions as map searches", () => {
    expect(planQuestion("Ameerpet lo restaurants").command).toEqual({ operation: "within", category: "restaurants", radiusMeters: 2000 });
    expect(planQuestion("Banjara Hills ke paas ATM").command).toMatchObject({ operation: "within", category: "atms" });
    expect(planQuestion("Charminar daggara emunnayi").command).toEqual({ operation: "buffer", radiusMeters: 1000 });
  });
});

describe("what is not a place, so the selected place still answers it", () => {
  it.each([
    "schools in 2 km",
    "hospitals in this area",
    "is it safe at night",
    "near here",
    "what is nearby?",
    "show me 3D buildings",
    "explain the property score",
    'Explain the "Hospitals & clinics within 2.0 km" result',
    "how accurate is the data in OpenStreetMap",
    "find directions to Charminar",
    "go to settings",
    "how do I turn on 3D",
    "What can this app do?",
    "What kind of area is Koti?",
    "Good Morning",
    "Good morning Claude",
    "Thank you so much",
    "Help",
    "hi",
    "ok",
    "charminar",
    "tell me a joke",
    "who is manoj",
    "Manoj Kumar",
    "who is sreeja",
    "who is Seema",
    "what about ATMs",
    "and schools?",
    // People Ask maNOWj answers about (15 December 2026), typed on their own or asked about.
    "Nagula Mahesh",
    "Shaik Dileep",
    "Kiran Penkay",
    "Mahesh",
    "Bhavya",
    "who is Jyothi",
    "tell me about Sailaja",
  ])("%s", (question) => {
    expect(findPlaceInQuestion(question)).toBeNull();
  });

  it("still finds places named after people", () => {
    expect(findPlaceInQuestion("hospitals near Mahesh Nagar")).toMatchObject({ kind: "place", query: "Mahesh Nagar" });
    expect(findPlaceInQuestion("schools in Vinay Nagar")).toMatchObject({ kind: "place", query: "Vinay Nagar" });
  });
});

describe("which questions are map searches", () => {
  it.each([
    ["hospitals near Charminar", { operation: "within", category: "hospitals", radiusMeters: 2000 }],
    ["Hospitals near Charminar within 3 km?", { operation: "within", category: "hospitals", radiusMeters: 3000 }],
    ["how many hospitals in Ameerpet", { operation: "within", category: "hospitals", radiusMeters: 2000 }],
    ["What schools are in this area?", { operation: "within", category: "schools", radiusMeters: 2000 }],
    ["schools in 2 km", { operation: "within", category: "schools", radiusMeters: 2000 }],
    ["nearest metro station", { operation: "nearest", category: "publicTransport" }],
    ["show me the nearest ATM", { operation: "nearest", category: "atms" }],
    ["what is nearby?", { operation: "buffer", radiusMeters: 1000 }],
    ["places near Charminar", { operation: "buffer", radiusMeters: 1000 }],
    ["what's around Hitech City", { operation: "buffer", radiusMeters: 1000 }],
    ["What's within 1 km of here?", { operation: "buffer", radiusMeters: 1000 }],
    ["what is near 17.4,78.5", { operation: "buffer", radiusMeters: 1000 }],
  ])("%s", (question, command) => {
    expect(planQuestion(question).command).toEqual(command);
  });

  it.each([
    // Better answered in words, by the AI, with the facts.
    "Is Koti a good place for a coffee shop?",
    "is this a good place for a hospital",
    'Explain the "Hospitals & clinics within 2.0 km" result',
    "why are there so few schools nearby?",
    "is Gachibowli safe at night?",
    "what is the weather like in Hyderabad?",
    "tell me about Banjara Hills",
    "who is the MLA in Serilingampally",
    "How well served is this area by healthcare?",
    "17.385, 78.4867",
  ])("%s is for the AI", (question) => {
    expect(planQuestion(question).command).toBeNull();
  });
});

describe("what is left of the question", () => {
  it("says when the question was only the place", () => {
    for (const q of ["17.385, 78.4867", "where is Charminar", "tell me about Banjara Hills", "CF7Q+2V Hyderabad what is here", "what's my location", "Golconda Fort"]) {
      const place = findPlaceInQuestion(q);
      expect(asksNothingElse(withoutPlace(q, place))).toBe(true);
    }
    for (const q of ["is Gachibowli safe?", "how is Kondapur for living", "tell me about Hyderabad in Telugu"]) {
      expect(asksNothingElse(withoutPlace(q, findPlaceInQuestion(q)))).toBe(false);
    }
  });
});
