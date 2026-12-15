/**
 * People in Manoj's life, in his own words, answered by Ask maNOWj without
 * an AI model: the model is told to keep Manoj's private life private, and
 * declines ("Personal information is private").
 *
 *  - Sreeja, Seema and Amruta: added 14 December 2026, after Manoj
 *    confirmed they are fine with anyone on the site reading them.
 *  - Everyone else, and a funny answer for any other name: added 15
 *    December 2026 for a week, while his office tries the chat ("my office
 *    people start using this soo I will remove this after a week"). He
 *    confirmed the people named are fine with their lines being public.
 *    They stop by themselves when that week ends (OFFICE_WEEK_ENDS), with
 *    no deploy needed.
 *
 * A question matches a person when it is the name, in any of its spellings
 * or scripts, with nothing around it but question words ("who is", "tell me
 * about", Telugu "evaru", Hindi "kaun hai", "Manoj's", "best friend"...). So
 * "Seema Hospital", "Mahesh Babu" or "where does Sreeja live" do not match.
 */

import { OFFICE_WEEK_ENDS, inOfficeWeek } from "../../src/lib/officeWeek.js";

export { OFFICE_WEEK_ENDS };

export interface PeopleOptions {
  /** Now, for the office week. */
  now?: Date;
  /** 0 ≤ n < 1, for the lines that change each time. */
  random?: () => number;
}

type Pick = <T>(items: readonly T[]) => T;

interface Person {
  /** Every way of writing the name, lower case; two-word names as "shaik dileep". */
  names: string[];
  answer: (pick: Pick) => string;
  /** Part of the office week, not kept after it. */
  officeWeek?: boolean;
}

const LEADS_LIST = "Chandan, Pramod, Sandeep, Vali, Dileep, Varun, Vinay, Quddus, Kiran Penkay and Shaheen";

const MAHESH_CLOSING = [
  "Some people are part of your life. Mahesh is part of Manoj's soul.",
  "If Manoj ever stands tall, it's because Mahesh stood behind him first.",
  "Mahesh doesn't just inspire Manoj. He gives him a reason to be better every single day.",
  "Ask Manoj who his hero is and he won't even stop to think. It's Mahesh. Always.",
  "They say God can't be everywhere, so he sends people like Mahesh.",
  "For Manoj, Mahesh isn't just a person. He's home.",
] as const;

const mahesh = (pick: Pick) =>
  [
    "Mahesh is Manoj's heart, his love and his strength. ❤️ He is Manoj's inspiration, and to Manoj he is like God. 🙏",
    "When life gets heavy, Mahesh is the reason Manoj keeps going. Every dream Manoj chases carries a little of Mahesh in it, and every win Manoj celebrates is Mahesh's win too.",
    pick(MAHESH_CLOSING),
  ].join("\n\n");

const SHAIK_DILEEP =
  "Shaik Dileep is one of Manoj's best friends, and his chicken curry is Manoj's favourite in the whole world. 🍗🔥\n\nOne plate of it and Manoj forgets every problem he has. Friendship and chicken curry: Shaik Dileep serves both, and both are top class.";
const DILEEP_LEAD = "Dileep is one of Manoj's leads: always encouraging, always supportive, and always pushing the team to do its best. A lead who turns work into teamwork. 👏";
const NAGULA_MAHESH =
  "Nagula Mahesh is the one who broke the office door. 🚪💥\n\nWhy bro, why you did like this? 😂\n\nThe door is still recovering, the office still remembers, and the story gets bigger every time someone tells it.";
const SAILAJA =
  "Sailaja is Manoj's jaan, his love, his best friend and his ATM. 😂💸\n\nThe heart of a best friend, the love of a jaan and the balance of an ATM: Sailaja has it all. Manoj, at least say thank you once in a while!";

/** Spellings of Dileep. */
const DILEEPS = ["dileep", "dilip", "dilep", "deelip", "dhileep", "దిలీప్", "दिलीप"];
const SHAIKS = ["shaik", "shaikh", "sheikh", "షేక్", "शेख"];

const PEOPLE: Person[] = [
  {
    names: ["sreeja", "srija", "shreeja", "sreja", "sreejaa", "శ్రీజ", "श्रीजा"],
    answer: () => "Sreeja is Manoj Kumar's sister, and I don't know why she gets angry about everything.",
  },
  {
    names: ["seema", "sima", "seemaa", "సీమ", "सीमा"],
    answer: () => "Seema is Manoj's best friend and the biggest idiot.",
  },
  {
    names: ["amruta", "amrutha", "amrita", "amritha", "అమృత", "అమృతా", "अमृता"],
    answer: () => "Amruta is Manoj's girlfriend and best friend.",
  },

  // The office week.
  {
    officeWeek: true,
    names: ["akhila", "akila", "akhilaa", "అఖిల", "अखिला"],
    answer: () =>
      "Akhila is one of Manoj's best friends. 💛\n\nThe kind of friend who turns a bad day into a funny story and a good day into a celebration. Manoj is lucky to have Akhila, and he knows it.",
  },
  { officeWeek: true, names: SHAIKS.flatMap((s) => DILEEPS.map((d) => `${s} ${d}`)).concat(DILEEPS.map((d) => `${d} shaik`)), answer: () => SHAIK_DILEEP },
  {
    officeWeek: true,
    names: DILEEPS,
    answer: () =>
      `Manoj has two Dileeps! 😄\n\n${SHAIK_DILEEP.split("\n\n")[0]}\n\n${DILEEP_LEAD}`,
  },
  { officeWeek: true, names: DILEEPS.flatMap((d) => [`${d} lead`, `lead ${d}`]), answer: () => DILEEP_LEAD },
  { officeWeek: true, names: ["mahesh", "mahes", "maheshh", "మహేష్", "महेश"], answer: mahesh },
  {
    officeWeek: true,
    names: ["nagula mahesh", "mahesh nagula", "nagula", "నాగుల మహేష్", "नागुला महेश"],
    answer: () => NAGULA_MAHESH,
  },
  {
    officeWeek: true,
    names: ["chandan", "chandhan", "చందన్", "चंदन"],
    answer: () =>
      "Chandan is one of Manoj's leads, and a lead in the truest sense: guiding the team, backing every person in it, and making sure no one is left behind. 🙌 Manoj counts himself lucky to learn from Chandan.",
  },
  {
    officeWeek: true,
    names: ["pramod", "pramodh", "ప్రమోద్", "प्रमोद"],
    answer: () =>
      "Pramod is one of Manoj's leads, the steady support the team leans on through tight deadlines and long days. 💪 Manoj is grateful for every bit of Pramod's guidance.",
  },
  {
    officeWeek: true,
    names: ["sandeep", "sandip", "sundeep", "సందీప్", "संदीप"],
    answer: () =>
      "Sandeep is one of Manoj's leads, the kind who believes in people before they believe in themselves. 🌟 With Sandeep in his corner, Manoj has grown more than he ever expected.",
  },
  {
    officeWeek: true,
    names: ["vali", "wali", "వలి", "वली"],
    answer: () => "Vali is one of Manoj's leads: always ready to help, always patient, always there when the team needs it. 🤝 Manoj looks up to Vali a lot.",
  },
  {
    officeWeek: true,
    names: ["varun", "varoon", "వరుణ్", "वरुण"],
    answer: () => "Varun is one of Manoj's leads, leading by example and lifting everyone around. 🚀 Manoj is thankful to have Varun on his side.",
  },
  {
    officeWeek: true,
    names: ["vinay", "vinai", "వినయ్", "विनय"],
    answer: () =>
      "Vinay is one of Manoj's leads, the kind of lead who listens, supports, and makes every person on the team feel valued. 🙏 Manoj respects Vinay a lot.",
  },
  {
    officeWeek: true,
    names: ["quddus", "kuddus", "quddoos", "qudus", "quddhus", "కుద్దూస్", "कुद्दूस"],
    answer: () => "Quddus is one of Manoj's leads and a true support system for the team. ⭐ Quddus's encouragement means more to Manoj than words can say.",
  },
  {
    officeWeek: true,
    names: ["kiran penkay", "kiran penke", "kiran penkey", "penkay kiran", "penkay", "kiran", "కిరణ్", "किरण"],
    answer: () => "Kiran Penkay is one of Manoj's leads, always there to guide, support and cheer the team on. 🌱 Manoj has learned so much from Kiran.",
  },
  {
    officeWeek: true,
    names: ["shaheen", "shahin", "షాహీన్", "शाहीन"],
    answer: () =>
      "Shaheen is one of Manoj's leads, with a big heart for the team and an even bigger belief in every person on it. 💫 Manoj is grateful for Shaheen's support, every single day.",
  },
  {
    officeWeek: true,
    names: ["bhavya", "bavya", "bhavyaa", "భవ్య", "भव्या", "भव्य"],
    answer: () =>
      "Bhavya is Manoj's colleague, a good friend, and a certified brain eater. 🧠😂\n\nOne conversation with Bhavya and Manoj's brain needs a holiday, but somehow he still comes back for more. Every office needs a Bhavya, and Manoj's office is lucky to have the original.",
  },
  {
    officeWeek: true,
    names: ["anitha", "anita", "aneetha", "అనిత", "अनीता", "अनिता"],
    answer: () =>
      "Once upon a time, Manoj and Anitha were friends, and they don't know why they separated. 🍂\n\nSome friendships fade without a reason, but the good memories stay.",
  },
  { officeWeek: true, names: ["sailaja", "shailaja", "sylaja", "sailu", "శైలజ", "शैलजा"], answer: () => SAILAJA },
];

/** Questions about a group of people, or a role, with no name in them. */
const GROUPS: Array<{ pattern: RegExp; answer: (pick: Pick) => string }> = [
  {
    pattern: /^(?:who (?:is|are) )?(?:manoj(?:'s|s)? |his )?(?:best ?friends?|close friends?|bffs?)(?: of manoj)?$/,
    answer: () =>
      "Manoj is lucky in friends. ❤️\n\nSeema, Akhila, Shaik Dileep and Sailaja are his best friends, and Amruta is his girlfriend and best friend. Ask me about any of them!",
  },
  {
    pattern: /^(?:who (?:is|are) )?(?:manoj(?:'s|s)? |his )?(?:leads|team leads|tls|leaders)(?: of manoj)?$|^(?:who (?:is|are) )?(?:manoj(?:'s|s)? |his )(?:lead|team lead|tl|leader)$/,
    answer: () =>
      `Manoj's leads are ${LEADS_LIST}. 🙌\n\nEach of them supports every person on the team in their own way, and Manoj is grateful for every one of them. Ask me about any of them!`,
  },
  { pattern: /^(?:who (?:is|are) )?(?:manoj(?:'s|s)? |his )(?:inspiration|god|hero|role model|strength|heart)$/, answer: mahesh },
  { pattern: /^(?:who (?:is|are) )?(?:manoj(?:'s|s)? |his )(?:jaan|atm)$/, answer: () => SAILAJA },
  {
    pattern: /^who (?:broke|break|breaks|breaked|broken|destroyed|damaged|smashed|kicked) (?:the |our |that )?(?:office )?door$/,
    answer: () => "Nagula Mahesh! 🚪💥\n\nWhy bro, why you did like this? 😂",
  },
];

/** Words that can sit around a name in a question about who that person is. */
const ABOUT_A_PERSON = new Set(
  (
    "who whos is was are about what tell me do you u know introduce the a of to for with and his her she he my our " +
    "manoj manoj's manojs kumar kumar's gudla gudla's sister sis friend friends best bestfriend girlfriend gf lover relation relationship " +
    "lead leads tl team colleague colleagues co-worker coworker office inspiration hero god heart love strength jaan atm brain eater " +
    "bro anna akka garu gaaru sir madam mam ji " +
    "evaru ante enti emavutundi kaun kon hai h aa ఎవరు ఎవరూ कौन है"
  ).split(" ")
);

const bare = (word: string) => word.replace(/'s$/, "");

/** The person a question asks about: the longest name in it ("nagula mahesh" over "mahesh"), with nothing else around it but question words. */
function findPerson(words: string[], people: Person[]): Person | null {
  let best: { person: Person; at: number; length: number } | null = null;
  for (const person of people) {
    for (const name of person.names) {
      const parts = name.split(" ");
      for (let at = 0; at + parts.length <= words.length; at++) {
        if (parts.every((part, j) => bare(words[at + j]!) === bare(part)) && (!best || parts.length > best.length)) best = { person, at, length: parts.length };
      }
    }
  }
  if (!best) return null;
  const { at, length } = best;
  return words.every((w, i) => (i >= at && i < at + length) || ABOUT_A_PERSON.has(w)) ? best.person : null;
}

function picker(random: () => number): Pick {
  return (items) => items[Math.min(items.length - 1, Math.floor(random() * items.length))]!;
}


/**
 * The answer about a person Manoj named, or a group of them, or null.
 * `asked` is the question after normaliseQuestion and its fillers.
 */
export function personAnswer(asked: string, options: PeopleOptions = {}): string | null {
  const officeWeek = inOfficeWeek(options.now ?? new Date());
  const pick = picker(options.random ?? Math.random);
  const words = asked.split(" ");
  if (words.length > 8) return null;
  const person = findPerson(
    words,
    PEOPLE.filter((p) => officeWeek || !p.officeWeek)
  );
  if (person) return person.answer(pick);
  if (officeWeek) for (const group of GROUPS) if (group.pattern.test(asked)) return group.answer(pick);
  return null;
}

/*
  Any other name, during the office week: "who is Jyothi" gets a funny
  answer instead of the model's "I don't have information about Jyothi".
  Only "who is" and its Telugu and Hindi forms, and only a name: one to
  three words of letters, none of them a word like "the", "my" or "mayor",
  and not someone famous, whom the model can answer properly.
*/
const WHO_FIRST = /^(?:who is|who are|whos|who r|who is this|introduce)\s+(.+)$/;
const WHO_LAST = /^(.+?)\s+(?:evaru|yevaru|evvaru|evaru ra|evaru andi|ఎవరు|ఎవరూ|kaun hai|kon hai|kaun he|kon he|kaun h|kon h|kaun|कौन है|कौन)$/;

const NOT_A_NAME = new Set(
  (
    "the a an this that these those he she it they we you u i me him her them my your our their his its there here now today tomorrow yesterday " +
    "online offline best better worst first last next new old winner champion owner creator founder cofounder co-founder developer maker builder admin " +
    "manager boss lead leader team ceo cto cfo coo md chairman president minister mla mp cm pm mayor governor collector king queen god lord " +
    "father mother dad mom papa mama amma nanna brother sister friend girlfriend boyfriend wife husband lover son daughter uncle aunty aunt " +
    "teacher doctor police captain hero villain actor actress singer director player prime chief real fake calling speaking talking asking typing " +
    "using playing coming going where what why how when which whom whose all everyone anyone someone somebody nobody people person man woman guy " +
    "girl boy bot ai chatbot assistant robot manowj geointel manoj gudla map maps google chatgpt gemini claude openai apple microsoft tcs " +
    "india hyderabad telangana andhra nagar colony hills road street hospital school college mall park station temple lake fort palace city " +
    "village town area place near nearby around inside outside behind front"
  ).split(" ")
);

/** Famous people the model can answer about; no jokes about them. */
const FAMOUS = new Set([
  "narendra modi", "modi", "rahul gandhi", "sonia gandhi", "priyanka gandhi", "amit shah", "yogi adityanath", "kcr", "ktr", "revanth reddy",
  "chandrababu naidu", "chandrababu", "jagan mohan reddy", "ys jagan", "pawan kalyan", "chiranjeevi", "prabhas", "mahesh babu", "allu arjun",
  "ntr", "jr ntr", "ram charan", "balakrishna", "nagarjuna", "rajinikanth", "kamal haasan", "shah rukh khan", "shahrukh khan", "srk",
  "salman khan", "aamir khan", "amitabh bachchan", "virat kohli", "kohli", "sachin tendulkar", "tendulkar", "ms dhoni", "dhoni", "rohit sharma",
  "pv sindhu", "saina nehwal", "elon musk", "musk", "bill gates", "steve jobs", "mark zuckerberg", "zuckerberg", "sundar pichai", "pichai",
  "satya nadella", "nadella", "ratan tata", "mukesh ambani", "ambani", "gautam adani", "adani", "narayana murthy", "sam altman", "jensen huang",
  "donald trump", "trump", "joe biden", "biden", "barack obama", "obama", "vladimir putin", "putin", "xi jinping", "mahatma gandhi", "gandhi",
  "nehru", "jawaharlal nehru", "ambedkar", "abdul kalam", "apj abdul kalam", "kalam", "albert einstein", "einstein", "isaac newton", "newton",
  "taylor swift", "cristiano ronaldo", "ronaldo", "lionel messi", "messi", "jesus", "jesus christ", "allah", "buddha", "gautama buddha",
  "prophet muhammad", "muhammad", "hanuman", "sai baba", "guru nanak", "lord krishna", "lord rama", "lord shiva",
]);

const ANY_NAME_LINES: Array<(name: string) => string> = [
  (n) => `Hi ${n}! 🙏 I think you'll be the next prime minister. Don't forget Manoj when you're famous.`,
  (n) => `${n}? The upcoming prime minister of India. 🇮🇳 The speech is ready and the crowd is waiting. Only the oath is left.`,
  (n) => `Hi ${n}! My map data says you're a 100% certified legend. 🗺️ The satellites agree.`,
  (n) => `${n} is a future CEO. 💼 Manoj is already practising how to ask ${n} for a hike.`,
  (n) => `Breaking news: ${n} has been spotted being awesome again. 📰 Full story at 9.`,
  (n) => `Hi ${n}! Scientists are still trying to understand how one person can be this cool. 🔬`,
  (n) => `${n}? Tollywood's next superstar. 🎬 Book the first-day-first-show tickets now.`,
  (n) => `${n} is so talented that bugs fix themselves when ${n} looks at the code. 🐞✨`,
  (n) => `Hi ${n}! NASA called. 🚀 They want your brain for their next mission.`,
  (n) => `${n} is the reason Monday mornings are bearable. ☕`,
  (n) => `${n} is a VIP: a Very Important Person, and also a Very Impressive Person. 😎`,
  (n) => `Hi ${n}! The stars say you'll be a billionaire. 🌟 They also say you'll treat Manoj to biryani.`,
  (n) => `${n}? The future chief minister. 🗳️ The posters are printing and the cut-outs are going up.`,
  (n) => `${n} is the office's secret superstar. 🤫 Well, the secret is out now.`,
  (n) => `Hi ${n}! If being awesome were a job, you'd already be Head of Awesomeness. 🏆`,
  (n) => `${n} has more fans than Charminar has visitors. 📸`,
  (n) => `Hi ${n}! You are the main character. 🎥 Everyone else is just playing a side role.`,
  (n) => `${n}? Wikipedia is already writing a long page about you. 📚 Chapter one: the early legend.`,
  (n) => `Hi ${n}! 🙌 You'll win a Nobel Prize one day. In what, nobody knows yet, but you will.`,
  (n) => `${n} is so popular that Google Maps asks ${n} for directions. 🧭`,
  (n) => `Hi ${n}! The upcoming world champion in everything. 🥇 Practice is going very well.`,
  (n) => `${n}? A rare species: smart, kind and funny at the same time. 🦄 Protect at all costs.`,
  (n) => `Hi ${n}! Your biopic is already in production. 🎞️ Title: "${n}: The Legend Begins".`,
  (n) => `${n} is the person every team wants and every manager is scared of losing. 💎`,
  (n) => `Hi ${n}! I asked the map where all the talent in Hyderabad is. 📍 It pointed straight at you.`,
];

/** "jyothi" → "Jyothi"; null when the words are not a name. */
function asName(raw: string): string | null {
  const words = raw.split(" ").filter(Boolean);
  if (words.length === 0 || words.length > 3) return null;
  if (!words.every((w) => /^[\p{L}\p{M}]{2,20}$/u.test(w))) return null;
  if (words.some((w) => NOT_A_NAME.has(w)) || FAMOUS.has(words.join(" ")) || words.some((w) => FAMOUS.has(w))) return null;
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

export const ANY_NAME_COUNT = ANY_NAME_LINES.length;

/**
 * A funny answer about any other name during the office week, or null.
 * `asked` is the question after normaliseQuestion and its fillers.
 */
export function anyNameAnswer(asked: string, options: PeopleOptions = {}): string | null {
  if (!inOfficeWeek(options.now ?? new Date())) return null;
  const match = WHO_FIRST.exec(asked) ?? WHO_LAST.exec(asked);
  const name = match ? asName(match[1]!) : null;
  if (!name) return null;
  return picker(options.random ?? Math.random)(ANY_NAME_LINES)(name);
}
