/**
 * People in Manoj's life, in his own words, answered by Ask maNOWj without
 * an AI model: the model is told to keep Manoj's private life private, and
 * declines ("Personal information is private").
 *
 * Sreeja and Seema: added 14 December 2026, after Manoj confirmed they are
 * fine with anyone on the site reading them.
 *
 * The answers added for his office's week with the chat (15 to 22 December
 * 2026), and the funny answer for any other name, switched off when that
 * week ended. They were taken out of the code at his request on 28 December
 * 2026, with every name in them: those questions go to the model again.
 *
 * A question matches a person when it is the name, in any of its spellings
 * or scripts, with nothing around it but question words ("who is", "tell me
 * about", Telugu "evaru", Hindi "kaun hai", "Manoj's", "best friend"...). So
 * "Seema Hospital" or "where does Sreeja live" do not match.
 */

interface Person {
  /** Every way of writing the name, lower case. */
  names: string[];
  answer: string;
}

const PEOPLE: Person[] = [
  {
    names: ["sreeja", "srija", "shreeja", "sreja", "sreejaa", "శ్రీజ", "श्रीजा"],
    answer: "Sreeja is Manoj Kumar's sister, and I don't know why she gets angry about everything.",
  },
  {
    names: ["seema", "sima", "seemaa", "సీమ", "सीमा"],
    answer: "Seema is Manoj's best friend and the biggest idiot.",
  },
];

/** Words that can sit around a name in a question about who that person is. */
const ABOUT_A_PERSON = new Set(
  (
    "who whos is was are about what tell me do you u know introduce the a of to for with and his her she he my our " +
    "manoj manoj's manojs kumar kumar's gudla gudla's sister sis friend friends best bestfriend lover relation relationship " +
    "bro anna akka garu gaaru sir madam mam ji " +
    "evaru ante enti emavutundi kaun kon hai h aa ఎవరు ఎవరూ कौन है"
  ).split(" ")
);

const bare = (word: string) => word.replace(/'s$/, "");

/** The person a question asks about, with nothing else around the name but question words. */
function findPerson(words: string[]): Person | null {
  for (const person of PEOPLE) {
    for (const name of person.names) {
      const at = words.findIndex((w) => bare(w) === name);
      if (at >= 0 && words.every((w, i) => i === at || ABOUT_A_PERSON.has(w))) return person;
    }
  }
  return null;
}

/**
 * The answer about a person Manoj named, or null.
 * `asked` is the question after normaliseQuestion and its fillers.
 */
export function personAnswer(asked: string): string | null {
  const words = asked.split(" ");
  if (words.length > 8) return null;
  return findPerson(words)?.answer ?? null;
}
