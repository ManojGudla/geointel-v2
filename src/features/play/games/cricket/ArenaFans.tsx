import type { Team } from "./teams";

/**
 * The fan cam (20 December 2026: "fans celebrations"): for a moment after a
 * four, a six, a wicket or a milestone, a small picture of that side's fans
 * slides in from the edge of the screen, the way television cuts to the
 * crowd. Drawn here, in the side's colours: placards with the 4, the 6, OUT!
 * or the milestone, flags waving, everyone jumping. The same on the 3D and
 * the 2D views; still (no jumping) for anyone who has asked for less motion.
 */

export type CheerKind = "four" | "six" | "wicket" | "fifty" | "hundred";

export interface Cheer {
  kind: CheerKind;
  /** Whose fans: the batting side's for runs, the fielding side's for a wicket. */
  team: Pick<Team, "code" | "name" | "shirt" | "trim" | "league" | "wordmark">;
  /** The batter, for a milestone's caption. */
  batter?: string;
  /** What the placards say, when not the kind's own ("150", "200"). */
  placard?: string;
  /** Changes for every cheer, so the same kind twice in a row starts the picture again. */
  id: number;
}

/** Which cheer wins when two come on the same ball: a milestone over the boundary that brought it up. */
export const CHEER_RANK: Record<CheerKind, number> = { four: 1, six: 2, wicket: 2, fifty: 3, hundred: 4 };

/** How long the picture stays, slide in and out included. */
export const FAN_CAM_MS = 2900;

const PLACARD: Record<CheerKind, string> = { four: "4", six: "6", wicket: "OUT!", fifty: "50", hundred: "100" };

function titleCase(s: string): string {
  return s.charAt(0) + s.slice(1).toLowerCase();
}

/** "Pearls" for a league side (its shirt's word), "Australia" for a country. */
export function fansOf(team: Cheer["team"]): string {
  return team.league && team.wordmark ? titleCase(team.wordmark) : team.name;
}

export function cheerCaption(c: Pick<Cheer, "kind" | "team" | "batter" | "placard">): string {
  const fans = fansOf(c.team);
  const mark = c.placard ?? PLACARD[c.kind];
  switch (c.kind) {
    case "four":
      return `${fans} fans love that one`;
    case "six":
      return `${fans} fans are on their feet!`;
    case "wicket":
      return `${fans} fans go wild!`;
    case "fifty":
      return c.batter ? `Standing ovation for ${c.batter}` : `${fans} fans stand for the fifty`;
    case "hundred": {
      const what = mark === "100" ? "A hundred" : mark;
      return c.batter ? `${what} for ${c.batter}! The ground is up` : `${what}! The ground is up`;
    }
  }
}

const SKIN = ["#f1c27d", "#e0ac69", "#c68642", "#8d5524", "#ffdbac", "#a0522d"];

/** A small deterministic spread, so the crowd is the same picture every time. */
function pick(i: number, n: number, salt: number): number {
  return Math.abs((i * 7919 + salt * 104729) ^ (i * 31)) % n;
}

interface FanSpot {
  x: number;
  y: number;
  s: number;
  shirt: string;
  skin: string;
  hold: "arms" | "placard" | "flag";
  delay: number;
}

function crowd(team: Cheer["team"]): FanSpot[] {
  const rows: Array<{ y: number; s: number; xs: number[] }> = [
    { y: 50, s: 0.62, xs: [12, 34, 56, 78, 100, 122, 144, 166, 188] },
    { y: 74, s: 0.82, xs: [20, 48, 76, 104, 132, 160, 186] },
    { y: 108, s: 1.08, xs: [26, 64, 102, 140, 176] },
  ];
  const out: FanSpot[] = [];
  rows.forEach((row, r) => {
    row.xs.forEach((x, i) => {
      const k = r * 10 + i;
      const tone = pick(k, 10, 3);
      out.push({
        x,
        y: row.y,
        s: row.s,
        shirt: tone < 6 ? team.shirt : tone < 9 ? team.trim : "#ffffff",
        skin: SKIN[pick(k, SKIN.length, 7)]!,
        // The front row holds the placards and a flag; the rows behind mostly just cheer.
        hold: r === 2 ? (i === 1 || i === 3 ? "placard" : i === 2 ? "flag" : "arms") : pick(k, 5, 11) === 0 ? "flag" : "arms",
        delay: pick(k, 9, 5) * 0.06,
      });
    });
  });
  return out;
}

function Fan({ f, team, text }: { f: FanSpot; team: Cheer["team"]; text: string }) {
  return (
    <g transform={`translate(${f.x} ${f.y}) scale(${f.s})`}>
      <g className="cp-fan" style={{ animationDelay: `${f.delay}s` }}>
        {f.hold === "placard" ? (
          <>
            <path d="M-6 -24 L-10 -44 M6 -24 L10 -44" stroke={f.skin} strokeWidth="3.4" strokeLinecap="round" />
            <g className="cp-fan__card" style={{ animationDelay: `${f.delay}s` }}>
              <rect x="-17" y="-62" width="34" height="19" rx="2.5" fill="#ffffff" stroke={team.shirt} strokeWidth="1.6" />
              <text x="0" y="-48" textAnchor="middle" fontSize={text.length > 2 ? 11 : 14} fontWeight="900" fill={team.shirt}>
                {text}
              </text>
            </g>
          </>
        ) : f.hold === "flag" ? (
          <>
            <path d="M-6 -24 L-13 -37" stroke={f.skin} strokeWidth="3.2" strokeLinecap="round" />
            <path d="M6 -24 L9 -40" stroke={f.skin} strokeWidth="3.2" strokeLinecap="round" />
            <path d="M9 -38 L9 -66" stroke="#d7dbe8" strokeWidth="1.6" strokeLinecap="round" />
            <g className="cp-fan__flag" style={{ animationDelay: `${f.delay}s` }}>
              <rect x="9" y="-66" width="22" height="7.5" fill={team.shirt} />
              <rect x="9" y="-58.5" width="22" height="7.5" fill={team.trim} />
            </g>
          </>
        ) : (
          <path d="M-6 -24 L-13 -38 M6 -24 L13 -38" stroke={f.skin} strokeWidth="3.2" strokeLinecap="round" />
        )}
        <rect x="-8" y="-26" width="16" height="26" rx="6" fill={f.shirt} />
        <circle cx="0" cy="-31" r="6" fill={f.skin} />
      </g>
    </g>
  );
}

export function FanCam({ cheer }: { cheer: Cheer }) {
  const fans = crowd(cheer.team);
  const text = cheer.placard ?? PLACARD[cheer.kind];
  const caption = cheerCaption(cheer);
  return (
    <div className={`cp-fancam cp-fancam--${cheer.kind}`} role="img" aria-label={`Fan cam: ${caption}`}>
      <svg className="cp-fancam__art" viewBox="0 0 200 112" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <defs>
          <linearGradient id={`cp-fancam-sky-${cheer.id}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#101a4d" />
            <stop offset="1" stopColor="#060a24" />
          </linearGradient>
        </defs>
        <rect width="200" height="112" fill={`url(#cp-fancam-sky-${cheer.id})`} />
        {/* Rows of seats behind them. */}
        {[30, 54, 80].map((y) => (
          <rect key={y} x="0" y={y} width="200" height="5" fill="#1a2766" />
        ))}
        {fans.map((f, i) => (
          <Fan key={i} f={f} team={cheer.team} text={text} />
        ))}
      </svg>
      <span className="cp-fancam__tag">● FAN CAM</span>
      <span className="cp-fancam__caption">{caption}</span>
    </div>
  );
}
