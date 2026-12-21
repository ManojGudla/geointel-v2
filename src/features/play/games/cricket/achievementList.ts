/**
 * Cricket Arena's achievements, on their own with no imports, so the secret
 * key in the maNOWj PLAY hub can mark them all done without loading the game.
 * Nothing in the game is locked behind them: they are badges for things done.
 */

export type AchievementId =
  | "first-win"
  | "fifty"
  | "hundred"
  | "five-for"
  | "hat-trick"
  | "maiden"
  | "big-chase"
  | "sixer-king"
  | "beat-hard"
  | "super-over"
  | "full-t20"
  | "defend";

export const ACHIEVEMENTS: ReadonlyArray<{ id: AchievementId; title: string; how: string; icon: string }> = [
  { id: "first-win", title: "First win", how: "Win a match.", icon: "🏆" },
  { id: "fifty", title: "Fifty up", how: "One of your batters makes 50.", icon: "🏏" },
  { id: "hundred", title: "Centurion", how: "One of your batters makes 100.", icon: "💯" },
  { id: "five-for", title: "Five-for", how: "One of your bowlers takes five wickets in an innings.", icon: "🎯" },
  { id: "hat-trick", title: "Hat-trick", how: "Three wickets in three balls when you bowl.", icon: "🎩" },
  { id: "maiden", title: "Maiden over", how: "Bowl an over without a run off it.", icon: "🧱" },
  { id: "big-chase", title: "Big chase", how: "Chase down a target of 100 or more.", icon: "🚀" },
  { id: "sixer-king", title: "Sixer king", how: "Hit ten sixes in an innings.", icon: "💥" },
  { id: "beat-hard", title: "Hard as nails", how: "Win a match on Hard.", icon: "🔥" },
  { id: "super-over", title: "Super Over hero", how: "Win a Super Over.", icon: "⚡" },
  { id: "full-t20", title: "Full T20", how: "Finish a 20-over match.", icon: "⏱️" },
  { id: "defend", title: "Defended it", how: "Win a match by bowling the other side out or keeping them short.", icon: "🛡️" },
];

/** Where Cricket Arena keeps its records in this browser. */
export const RECORDS_KEY = "manowj.cricket.records.v1";
