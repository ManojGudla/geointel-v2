/**
 * Manoj's office week with Ask maNOWj (15 December 2026): the people answers
 * added for it, and the funny answer for any other name, stop by themselves
 * when it ends (api/_lib/manojPeople.ts). Shared with the chat, which asks
 * "who is Jyothi" for a name typed on its own during that week.
 */

/** 22 December 2026, midnight in India. */
export const OFFICE_WEEK_ENDS = Date.parse("2026-12-22T23:59:59.999+05:30");

export const inOfficeWeek = (now: Date = new Date()): boolean => now.getTime() <= OFFICE_WEEK_ENDS;
