import { useState } from "react";
import { figures, nextBatter, nextOverBowler, ROLE_LABEL, ROLE_SHORT, yetToBat, type Format, type InningsSummary, type Player, type Role, type Scorecard } from "./arena";
import { BOWLER_LABEL, formatOvers, type BowlerType } from "./timing";

/**
 * Cricket Arena's full scorecard and the winner's celebration (19 December
 * 2026: "scorecard ... not good"; "if they win means congratulations on
 * your winning celebrations and trophy").
 *
 * The scorecard is the one on a ground's big screen or in a newspaper: each
 * batter with how he was out, runs, balls, fours, sixes and strike rate;
 * extras and the total; each bowler's overs, maidens, runs, wickets and
 * economy. One tab per innings.
 */

export interface InningsCard {
  /** "Hyderabad Pearls". */
  team: string;
  /** "HYD", for the tab. */
  code: string;
  card: Scorecard | undefined;
  summary: InningsSummary;
}

/** Runs per hundred balls, one decimal; a dash before he has faced one. */
export function strikeRate(runs: number, balls: number): string {
  return balls > 0 ? ((runs * 100) / balls).toFixed(1) : "–";
}

/** Runs an over, two decimals; a dash before a ball. */
export function economy(runs: number, balls: number): string {
  return balls > 0 ? ((runs * 6) / balls).toFixed(2) : "–";
}

/** The side's runs that came off no bat: what the total has beyond the batters' runs. */
export function extrasOf(card: Scorecard | undefined, total: number): number {
  if (!card) return 0;
  return Math.max(0, total - card.batters.reduce((n, b) => n + b.runs, 0));
}

/** A small badge for what a player is: BAT, WK, AR or BOWL. */
export function RoleBadge({ role }: { role?: Role }) {
  if (!role) return null;
  return (
    <abbr className={`cp-role cp-role--${role}`} title={ROLE_LABEL[role]}>
      {ROLE_SHORT[role]}
    </abbr>
  );
}

/** "1-23 (RAO, 3.2 ov), 2-40 (NAIDU, 5.4 ov)". */
export function fallOfWicketsLine(card: Scorecard | undefined): string {
  const fow = card?.fow ?? [];
  return fow.map((f) => `${f.wicket}-${f.runs} (${f.batter}, ${formatOvers(f.balls)} ov)`).join(", ");
}

/** "5 (w 2, nb 1, b 2, lb 0)", or the plain number for a card saved before extras were kept by kind. */
export function extrasLine(card: Scorecard | undefined, total: number): string {
  const n = extrasOf(card, total);
  const x = card?.extrasBy;
  return x ? `${n} (w ${x.wides}, nb ${x.noBalls}, b ${x.byes}, lb ${x.legByes})` : String(n);
}

export function ScorecardTable({ innings, initial = 0, live }: { innings: readonly InningsCard[]; initial?: number; live?: { format: Format } }) {
  const [tab, setTab] = useState(Math.min(initial, innings.length - 1));
  const shown = innings[tab];
  if (!shown) return null;
  const { card, summary } = shown;
  // Live means the innings shown is the one being played (the last tab).
  const inPlay = !!live && tab === innings.length - 1;
  const batted = card ? card.batters.filter((b, i) => b.balls > 0 || b.out || i === card.striker || i === card.nonStriker) : [];
  const toCome = card && inPlay ? yetToBat(card) : [];
  const didNotBat = card ? card.batters.filter((b) => !batted.includes(b)) : [];
  const bowled = card ? card.bowlers.filter((b, i) => b.balls > 0 || b.runs > 0 || (inPlay && i === card.bowler)) : [];
  const fow = fallOfWicketsLine(card);
  const next = card && inPlay ? nextBatter(card) : null;
  const nextOver = card && inPlay && live ? nextOverBowler(card, live.format) : null;
  const stand = card && inPlay ? card.partnership : undefined;
  const atCrease = card && inPlay ? [card.batters[card.striker], card.batters[card.nonStriker]].filter((b): b is NonNullable<typeof b> => !!b && !b.out) : [];
  return (
    <section className="cp-card" aria-label="Scorecard">
      {innings.length > 1 && (
        <div className="cp-card__tabs" role="tablist" aria-label="Innings">
          {innings.map((inn, i) => (
            <button key={`${inn.code}-${i}`} type="button" role="tab" aria-selected={tab === i} className={tab === i ? "is-on" : ""} onClick={() => setTab(i)}>
              {inn.code} {inn.summary.runs}/{inn.summary.wickets}
            </button>
          ))}
        </div>
      )}
      <p className="cp-card__head">
        <b>{shown.team}</b>
        <span>
          {summary.runs}/{summary.wickets} <small>({formatOvers(summary.balls)} ov)</small>
        </span>
      </p>
      <table className="cp-card__table">
        <thead>
          <tr>
            <th scope="col">Batter</th>
            <th scope="col">R</th>
            <th scope="col">B</th>
            <th scope="col">4s</th>
            <th scope="col">6s</th>
            <th scope="col">SR</th>
          </tr>
        </thead>
        <tbody>
          {batted.map((b) => {
            const striking = inPlay && card && card.batters[card.striker] === b;
            return (
            <tr key={b.number} className={striking ? "is-striker" : inPlay && !b.out ? "is-in" : undefined}>
              <th scope="row">
                {b.name}
                {!b.out && "*"} <RoleBadge role={b.role} />
                <small>{b.out ?? (inPlay ? (striking ? "batting, on strike" : "batting") : "not out")}</small>
              </th>
              <td>
                <b>{b.runs}</b>
              </td>
              <td>{b.balls}</td>
              <td>{b.fours}</td>
              <td>{b.sixes}</td>
              <td>{strikeRate(b.runs, b.balls)}</td>
            </tr>
            );
          })}
          <tr className="cp-card__extras">
            <th scope="row">Extras</th>
            <td colSpan={5}>{extrasLine(card, summary.runs)}</td>
          </tr>
          <tr className="cp-card__total">
            <th scope="row">Total</th>
            <td colSpan={5}>
              <b>
                {summary.runs}/{summary.wickets}
              </b>{" "}
              ({formatOvers(summary.balls)} overs, RR {summary.balls > 0 ? ((summary.runs * 6) / summary.balls).toFixed(2) : "0.00"})
            </td>
          </tr>
        </tbody>
      </table>
      {stand && atCrease.length === 2 && (
        <p className="cp-card__line">
          <b>Partnership</b> {stand.runs} off {stand.balls} ball{stand.balls === 1 ? "" : "s"} ({atCrease.map((b) => b.name).join(" and ")})
        </p>
      )}
      {next && (
        <p className="cp-card__line cp-card__next">
          <b>Next in</b> {next.name} <RoleBadge role={next.role} />
          {next.role ? <span className="cp-card__role-word">{ROLE_LABEL[next.role].toLowerCase()}</span> : null}
        </p>
      )}
      {inPlay
        ? toCome.length > 1 && (
            <p className="cp-card__dnb">
              Yet to bat:{" "}
              {toCome.slice(1).map((b, k) => (
                <span key={b.number} className="cp-card__dnb-name">
                  {k > 0 ? ", " : ""}
                  {b.name} <RoleBadge role={b.role} />
                </span>
              ))}
            </p>
          )
        : didNotBat.length > 0 && <p className="cp-card__dnb">Did not bat: {didNotBat.map((b) => b.name).join(", ")}</p>}
      {fow && (
        <p className="cp-card__line cp-card__fow">
          <b>Fall of wickets</b> {fow}
        </p>
      )}
      <table className="cp-card__table cp-card__table--bowl">
        <thead>
          <tr>
            <th scope="col">Bowler</th>
            <th scope="col">O</th>
            <th scope="col">M</th>
            <th scope="col">R</th>
            <th scope="col">W</th>
            <th scope="col">Econ</th>
          </tr>
        </thead>
        <tbody>
          {bowled.map((b) => {
            const [o, m, r, w] = figures(b).split("-");
            const now = inPlay && card && card.bowlers[card.bowler] === b;
            return (
              <tr key={b.number} className={now ? "is-striker" : undefined}>
                <th scope="row">
                  {b.name} <RoleBadge role={b.role} />
                  {(b.style || now) && <small>{[b.style ? BOWLER_LABEL[b.style] : "", now ? "bowling now" : ""].filter(Boolean).join(" · ")}</small>}
                </th>
                <td>{o}</td>
                <td>{m}</td>
                <td>{r}</td>
                <td>
                  <b>{w}</b>
                </td>
                <td>{economy(b.runs, b.balls)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {nextOver && (
        <p className="cp-card__line cp-card__next">
          <b>Likely next over</b> {nextOver.name} <RoleBadge role={nextOver.role} />
          {nextOver.style ? <span className="cp-card__role-word">{BOWLER_LABEL[nextOver.style].toLowerCase()}</span> : null}
        </p>
      )}
    </section>
  );
}

/** Both elevens, in batting order, with what each man does: the Squads tab of the live scorecard. */
export function SquadLists({ sides }: { sides: ReadonlyArray<{ team: string; code: string; players: readonly Player[]; bowlers?: ReadonlyArray<{ name: string; style?: BowlerType }> }> }) {
  return (
    <div className="cp-squads">
      {sides.map((side) => (
        <section key={side.code} className="cp-squads__side" aria-label={`${side.team} eleven`}>
          <p className="cp-card__head">
            <b>{side.team}</b>
            <span>XI</span>
          </p>
          <ol className="cp-squads__list">
            {side.players.map((pl) => {
              const bowls = side.bowlers?.find((b) => b.name === pl.name);
              return (
                <li key={pl.number}>
                  <span className="cp-squads__num">{pl.number}</span>
                  <span className="cp-squads__name">{pl.name}</span>
                  <RoleBadge role={pl.role} />
                  {bowls?.style ? <small>{BOWLER_LABEL[bowls.style]}</small> : null}
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

/**
 * The scorecard during the match (20 December 2026: "while match is going
 * player check the score card and next batman or bowler or allrounder"):
 * opened from the Scorecard button, with the match paused. The innings so far
 * with who's batting and on strike, the stand, who's in next and what he
 * does, the fall of wickets, the bowling with who's on and who likely bowls
 * next, and both elevens with their roles.
 */
export function LiveScorecard(props: {
  line: string;
  innings: readonly InningsCard[];
  format: Format;
  squads: ReadonlyArray<{ team: string; code: string; players: readonly Player[]; bowlers?: ReadonlyArray<{ name: string; style?: BowlerType }> }>;
  onResume: () => void;
  onBack: () => void;
}) {
  const [view, setView] = useState<"card" | "squads">("card");
  return (
    <div className="cp-live" role="dialog" aria-label="Scorecard" onPointerDown={(e) => e.stopPropagation()}>
      <div className="cp-live__top">
        <p className="cp-live__line">{props.line}</p>
        <div className="cp-live__views" role="tablist" aria-label="Show">
          <button type="button" role="tab" aria-selected={view === "card"} className={view === "card" ? "is-on" : ""} onClick={() => setView("card")}>
            Scorecard
          </button>
          <button type="button" role="tab" aria-selected={view === "squads"} className={view === "squads" ? "is-on" : ""} onClick={() => setView("squads")}>
            Squads
          </button>
        </div>
      </div>
      <div className="cp-live__body">
        {view === "card" ? <ScorecardTable innings={props.innings} initial={props.innings.length - 1} live={{ format: props.format }} /> : <SquadLists sides={props.squads} />}
      </div>
      <div className="cp-live__actions">
        <button type="button" className="cp-start" onClick={props.onResume}>
          ▶ Resume
        </button>
        <button type="button" className="cp-arena__link" onClick={props.onBack}>
          Pause menu
        </button>
      </div>
    </div>
  );
}

/** Our own trophy: a gold cup on a plinth, drawn here (no one's real trophy). */
function Trophy() {
  return (
    <svg className="cp-win__trophy" viewBox="0 0 120 140" aria-hidden="true">
      <defs>
        <linearGradient id="cp-gold" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#fff3b0" />
          <stop offset="0.45" stopColor="#f5c518" />
          <stop offset="1" stopColor="#a87400" />
        </linearGradient>
      </defs>
      <path d="M30 14h60v22c0 22-12 38-30 42-18-4-30-20-30-42z" fill="url(#cp-gold)" stroke="#7a5600" strokeWidth="2" />
      <path d="M30 22H14c0 18 8 28 20 30M90 22h16c0 18-8 28-20 30" fill="none" stroke="url(#cp-gold)" strokeWidth="7" strokeLinecap="round" />
      <path d="M52 78h16l4 22H48z" fill="url(#cp-gold)" stroke="#7a5600" strokeWidth="2" />
      <rect x="34" y="100" width="52" height="12" rx="3" fill="url(#cp-gold)" stroke="#7a5600" strokeWidth="2" />
      <rect x="26" y="112" width="68" height="18" rx="4" fill="#3b2a12" stroke="#7a5600" strokeWidth="2" />
      <path d="M60 28l4 9 10 1-7.5 6.6 2.2 9.8L60 49.5l-8.7 4.9 2.2-9.8L46 38l10-1z" fill="#fffbe6" opacity="0.9" />
      <path d="M40 20c2 14 6 24 14 32" stroke="#fffbe6" strokeWidth="3" fill="none" opacity="0.55" strokeLinecap="round" />
    </svg>
  );
}

const CONFETTI = ["#f5c518", "#ef4444", "#22c55e", "#3b82f6", "#ffffff", "#f97316", "#a855f7"];

/** Congratulations: the trophy, your side's name, confetti, and the margin. */
export function WinCelebration({ team, margin }: { team: string; margin: string }) {
  return (
    <div className="cp-win" role="status" aria-live="assertive">
      <div className="cp-win__confetti" aria-hidden="true">
        {Array.from({ length: 60 }, (_, i) => (
          <i
            key={i}
            style={{
              left: `${(i * 41) % 100}%`,
              background: CONFETTI[i % CONFETTI.length],
              animationDelay: `${((i * 37) % 120) / 100}s`,
              animationDuration: `${2 + ((i * 23) % 90) / 100}s`,
            }}
          />
        ))}
      </div>
      <Trophy />
      <p className="cp-win__title">Congratulations!</p>
      <p className="cp-win__line">
        {team} won {margin}
      </p>
    </div>
  );
}
