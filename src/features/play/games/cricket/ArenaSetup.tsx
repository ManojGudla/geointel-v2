import { useEffect, useId, useState } from "react";
import { useDialog } from "@/hooks/useDialog";
import { LEAGUE_TEAMS, NATIONAL_TEAMS, type Team } from "./teams";
import { GROUNDS, GROUND_LABEL, GROUND_NOTE, PITCHES, PITCH_LABEL, PITCH_NOTE, WEATHERS, WEATHER_LABEL, WEATHER_NOTE, type Conditions, type CricketPrefs } from "./prefs";

/**
 * The pieces of Cricket Arena's match setup (20 December 2026: "improve team
 * selection with team logos and colours", "a confirmation popup before
 * starting a new match when an existing match is saved", "a professional
 * loading screen with stadium animation", "a settings menu for sound,
 * graphics and controls").
 *
 * The crests are our own: a shield in the side's colours with the emblem its
 * shirt already carries (a pearl, a wave, a kite...). No league's or board's
 * real badge, and the countries get colours only.
 */

type TeamLike = Pick<Team, "code" | "name" | "shirt" | "trim"> & { badge?: Team["badge"] };

const SHIELD = "M24 2 L44 8 V26 C44 40 35 49 24 54 C13 49 4 40 4 26 V8 Z";

function Emblem({ badge, colour }: { badge?: string; colour: string }) {
  switch (badge) {
    case "pearl":
      return (
        <g>
          <circle cx="24" cy="32" r="7.5" fill={colour} />
          <circle cx="21.4" cy="29.4" r="2.2" fill="#ffffff" opacity="0.85" />
        </g>
      );
    case "wave":
      return (
        <g fill="none" stroke={colour} strokeWidth="3" strokeLinecap="round">
          <path d="M12 30 q3 -5 6 0 t6 0 t6 0 t6 0" />
          <path d="M12 37 q3 -5 6 0 t6 0 t6 0 t6 0" opacity="0.75" />
        </g>
      );
    case "drop":
      return <path d="M24 21 C28 27 31 30.5 31 34.5 a7 7 0 0 1 -14 0 C17 30.5 20 27 24 21 Z" fill={colour} />;
    case "comet":
      return (
        <g>
          <path d="M11 41 L25 31" stroke={colour} strokeWidth="2.6" strokeLinecap="round" opacity="0.6" />
          <path d="M14 45 L26 35" stroke={colour} strokeWidth="2" strokeLinecap="round" opacity="0.4" />
          <circle cx="29" cy="29" r="6" fill={colour} />
        </g>
      );
    case "chip":
      return (
        <g stroke={colour} strokeWidth="2" strokeLinecap="round">
          <rect x="17" y="24" width="14" height="14" rx="2.5" fill={colour} />
          <path d="M20 21v3M24 21v3M28 21v3M20 38v3M24 38v3M28 38v3M14 27h3M14 31h3M14 35h3M31 27h3M31 31h3M31 35h3" />
        </g>
      );
    case "cyclone":
      return <path d="M24 31 m-1.5 0 a1.5 1.5 0 1 1 3 0 a4 4 0 1 1 -8 0 a6.5 6.5 0 1 1 13 0 a9 9 0 0 1 -9 9" fill="none" stroke={colour} strokeWidth="2.6" strokeLinecap="round" />;
    case "kite":
      return (
        <g>
          <path d="M24 19 L32 29 L24 39 L16 29 Z" fill={colour} />
          <path d="M24 19 V39 M16 29 H32" stroke="#ffffff" strokeWidth="1" opacity="0.6" />
          <path d="M24 39 q-3 3 0 5 q3 2 0 5" fill="none" stroke={colour} strokeWidth="1.6" strokeLinecap="round" />
        </g>
      );
    case "gem":
      return (
        <g>
          <path d="M16 27 L20.5 22 H27.5 L32 27 L24 39 Z" fill={colour} />
          <path d="M16 27 H32 M20.5 22 L24 27 L27.5 22 M24 27 V39" stroke="#ffffff" strokeWidth="0.9" opacity="0.55" fill="none" />
        </g>
      );
    default:
      return <path d="M24 20 l3.1 6.6 7.2 .8 -5.4 4.9 1.5 7.1 -6.4 -3.7 -6.4 3.7 1.5 -7.1 -5.4 -4.9 7.2 -.8 z" fill={colour} />;
  }
}

/** A side's crest: our own shield in its colours, with its emblem (countries: colours alone). */
export function TeamCrest({ team, size = 40 }: { team: TeamLike; size?: number }) {
  // One id per crest drawn: the same side's crest can be on the screen twice.
  const id = `cp-crest-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg className="cp-crest" viewBox="0 0 48 56" width={size} height={(size * 56) / 48} aria-hidden="true">
      <defs>
        <clipPath id={id}>
          <path d={SHIELD} />
        </clipPath>
      </defs>
      <path d={SHIELD} fill={team.shirt} />
      <g clipPath={`url(#${id})`}>
        <rect x="0" y="0" width="48" height="15" fill={team.trim} opacity="0.92" />
        <rect x="0" y="15" width="48" height="2.2" fill="#ffffff" opacity="0.35" />
        {team.badge ? <Emblem badge={team.badge} colour={team.trim} /> : <rect x="20" y="17" width="8" height="40" fill={team.trim} opacity="0.85" />}
      </g>
      <path d={SHIELD} fill="none" stroke="rgba(0,0,0,0.35)" strokeWidth="1.4" />
      <path d={SHIELD} fill="none" stroke={team.trim} strokeWidth="0.8" opacity="0.6" transform="translate(2.4 2.6) scale(0.9)" />
    </svg>
  );
}

/** Your side: the league's crests, or the countries'. */
export function TeamPicker({ team, onTeam }: { team: Team; onTeam: (code: string) => void }) {
  const [group, setGroup] = useState<"league" | "countries">(team.league ? "league" : "countries");
  const pool = group === "league" ? LEAGUE_TEAMS : NATIONAL_TEAMS;
  return (
    <div className="cp-teams" role="group" aria-label="Your team">
      <div className="cp-teams__top">
        <span className="cp-arena__label">Team</span>
        <div className="play-segmented play-segmented--small" role="tablist" aria-label="Teams">
          <button type="button" role="tab" aria-selected={group === "league"} className={group === "league" ? "active" : ""} onClick={() => setGroup("league")}>
            T20 League
          </button>
          <button type="button" role="tab" aria-selected={group === "countries"} className={group === "countries" ? "active" : ""} onClick={() => setGroup("countries")}>
            Countries
          </button>
        </div>
      </div>
      <div className={`cp-teams__grid cp-teams__grid--${pool.length}`} key={group}>
        {pool.map((t) => (
          <button
            key={t.code}
            type="button"
            className={`cp-team${t.code === team.code ? " is-on" : ""}`}
            aria-pressed={t.code === team.code}
            aria-label={t.name}
            title={t.name}
            style={{ ["--team" as string]: t.shirt, ["--trim" as string]: t.trim }}
            onClick={() => onTeam(t.code)}
          >
            <TeamCrest team={t} size={30} />
            <span className="cp-team__code">{t.code}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Before a new match replaces the one you left half-played. */
export function ConfirmNewMatch(props: { line: string; onResume: () => void; onNew: () => void; onCancel: () => void }) {
  // A modal keeps its promise: focus in, Tab stays inside, Escape cancels, focus back after.
  const ref = useDialog({ open: true, onClose: props.onCancel });
  return (
    <div ref={ref} className="cp-confirm" role="alertdialog" aria-modal="true" aria-labelledby="cp-confirm-title" aria-describedby="cp-confirm-line" onPointerDown={(e) => e.stopPropagation()}>
      <div className="cp-confirm__box">
        <p className="cp-confirm__title" id="cp-confirm-title">
          Start a new match?
        </p>
        <p className="cp-confirm__line" id="cp-confirm-line">
          You have a match in progress: <b>{props.line}</b>. A new match replaces it, and it can't be resumed after that.
        </p>
        <div className="cp-confirm__actions">
          <button type="button" className="cp-start cp-start--resume" onClick={props.onResume}>
            ▶ Resume that match
          </button>
          <button type="button" className="cp-start cp-start--danger" onClick={props.onNew}>
            Start the new match
          </button>
          <button type="button" className="cp-arena__link" onClick={props.onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

function Toggle({ label, note, on, onChange }: { label: string; note?: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="cp-toggle">
      <span className="cp-toggle__text">
        <b>{label}</b>
        {note ? <small>{note}</small> : null}
      </span>
      <button type="button" role="switch" aria-checked={on} aria-label={label} className={`cp-switch${on ? " is-on" : ""}`} onClick={() => onChange(!on)}>
        <span />
      </button>
    </div>
  );
}

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: ReadonlyArray<readonly [T, string]>; onChange: (v: T) => void }) {
  return (
    <div className="cp-setting">
      <span className="cp-setting__label">{label}</span>
      <div className="play-segmented play-segmented--small" role="group" aria-label={label}>
        {options.map(([v, text]) => (
          <button key={v} type="button" className={value === v ? "active" : ""} aria-pressed={value === v} onClick={() => onChange(v)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

export type SettingsTab = "match" | "sound" | "graphics" | "controls";

/**
 * Settings: the match's conditions, the sound, the picture and the controls.
 * Opened from the menu and from Pause; nothing here changes a match already
 * under way except the sound, the picture and the controls.
 */
export function SettingsDialog(props: {
  initial?: SettingsTab;
  inMatch: boolean;
  prefs: CricketPrefs;
  onPrefs: (p: CricketPrefs) => void;
  soundOn: boolean;
  onSound: (on: boolean) => void;
  commentary: boolean;
  commentaryOk: boolean;
  onCommentary: (on: boolean) => void;
  night: boolean;
  onNight: (n: boolean) => void;
  conditions: Conditions;
  onConditions: (c: Conditions) => void;
  picture: "auto" | "high" | "low" | "2d";
  pictureOk: boolean;
  onPicture: (p: "auto" | "high" | "low" | "2d") => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<SettingsTab>(props.initial ?? (props.inMatch ? "sound" : "match"));
  const ref = useDialog({ open: true, onClose: props.onClose });
  const p = props.prefs;
  const set = (k: keyof CricketPrefs) => (on: boolean) => props.onPrefs({ ...p, [k]: on });
  const tabs: Array<[SettingsTab, string]> = [
    ["match", "Match"],
    ["sound", "Sound"],
    ["graphics", "Graphics"],
    ["controls", "Controls"],
  ];
  return (
    <div ref={ref} className="cp-settings-dlg" role="dialog" aria-modal="true" aria-label="Settings" onPointerDown={(e) => e.stopPropagation()}>
      <div className="cp-settings-dlg__box">
        <div className="cp-settings-dlg__top">
          <p className="cp-settings-dlg__title">⚙ Settings</p>
          <button type="button" className="cp-settings-dlg__close" aria-label="Close settings" onClick={props.onClose}>
            ✕
          </button>
        </div>
        <div className="cp-settings-dlg__tabs" role="tablist" aria-label="Settings">
          {tabs.map(([t, label]) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "is-on" : ""} onClick={() => setTab(t)}>
              {label}
            </button>
          ))}
        </div>
        <div className="cp-settings-dlg__body" key={tab}>
          {tab === "match" && (
            <>
              {props.inMatch && <p className="cp-settings-dlg__note">These are for your next match; this one keeps the conditions it started with.</p>}
              <Segmented
                label="Stadium"
                value={props.conditions.ground ?? "random"}
                options={[["random", "Any"], ...GROUNDS.map((x) => [x, GROUND_LABEL[x]] as const)]}
                onChange={(v) => props.onConditions({ ...props.conditions, ground: v })}
              />
              <p className="cp-settings-dlg__hint">{!props.conditions.ground || props.conditions.ground === "random" ? "A different stadium each match." : GROUND_NOTE[props.conditions.ground]}</p>
              <Segmented
                label="Time"
                value={props.night ? "night" : "day"}
                options={[
                  ["day", "☀️ Day"],
                  ["night", "🌙 Night, under lights"],
                ]}
                onChange={(v) => props.onNight(v === "night")}
              />
              <Segmented label="Pitch" value={props.conditions.pitch} options={[["random", "Any"], ...PITCHES.map((x) => [x, PITCH_LABEL[x]] as const)]} onChange={(v) => props.onConditions({ ...props.conditions, pitch: v })} />
              <p className="cp-settings-dlg__hint">{props.conditions.pitch === "random" ? "A different pitch each match." : PITCH_NOTE[props.conditions.pitch]}</p>
              <Segmented label="Weather" value={props.conditions.weather} options={[["random", "Any"], ...WEATHERS.map((x) => [x, WEATHER_LABEL[x]] as const)]} onChange={(v) => props.onConditions({ ...props.conditions, weather: v })} />
              <p className="cp-settings-dlg__hint">{props.conditions.weather === "random" ? "The sky changes from match to match." : WEATHER_NOTE[props.conditions.weather]}</p>
            </>
          )}
          {tab === "sound" && (
            <>
              <Toggle label="Sound" note="Everything in maNOWj PLAY: the same switch as the speaker at the top." on={props.soundOn} onChange={props.onSound} />
              <Toggle label="Sound effects" note="Bat, ball, stumps, the crowd's roar." on={p.effects} onChange={set("effects")} />
              <Toggle label="Crowd" note="The ground's murmur and dhol between balls." on={p.crowd} onChange={set("crowd")} />
              <Toggle label="Menu music" on={p.music} onChange={set("music")} />
              {props.commentaryOk && <Toggle label="Spoken commentary" note="A voice calls each ball (the microphone button too)." on={props.commentary} onChange={props.onCommentary} />}
            </>
          )}
          {tab === "graphics" && (
            <>
              {props.pictureOk ? (
                <Segmented
                  label="Picture"
                  value={props.picture}
                  options={[
                    ["auto", "Auto"],
                    ["high", "High"],
                    ["low", "Low"],
                    ["2d", "2D"],
                  ]}
                  onChange={props.onPicture}
                />
              ) : (
                <p className="cp-settings-dlg__note">This device can't draw the 3D ground, so the game plays in the 2D view.</p>
              )}
              <p className="cp-settings-dlg__hint">Auto picks the detail your device can keep smooth. 2D is the lightest, for older phones.</p>
              <Toggle label="Fan cam" note="The crowd's picture after fours, sixes, wickets and milestones." on={p.fanCam} onChange={set("fanCam")} />
            </>
          )}
          {tab === "controls" && (
            <>
              <Toggle label="Timing bar" note="Early, perfect or late after each shot (Hard never shows it)." on={p.meter} onChange={set("meter")} />
              <Toggle label="Vibration" note="A buzz for wickets and boundaries, on phones that can." on={p.vibration} onChange={set("vibration")} />
              <Toggle label="Key hints" note="The line of keyboard keys under the buttons." on={p.keyHints} onChange={set("keyHints")} />
            </>
          )}
        </div>
        <button type="button" className="cp-start cp-settings-dlg__done" onClick={props.onClose}>
          Done
        </button>
      </div>
    </div>
  );
}

const TIPS = [
  "Time it as the rings meet: perfect timing goes furthest.",
  "Hold Shift, or press LOFT, to go over the top.",
  "When you bowl, press BOWL, then again as the needle crosses the green.",
  "Press C in a match for the scorecard and who's in next.",
  "On a dusty pitch, the spinners turn it.",
  "P pauses the match after the ball in play.",
];

/** While the 3D ground loads: floodlights, the crowd, a ball bouncing down the pitch, and how far it has got. */
/** How long the stadium may take before the loader offers the 2D view instead. */
export const LOADER_SKIP_MS = 8000;

export function StadiumLoader({ share, label, tipSeed = 0, onSkip }: { share: number | null; label: string; tipSeed?: number; onSkip?: () => void }) {
  const pct = share === null ? null : Math.max(0, Math.min(100, Math.round(share * 100)));
  // A slow phone or connection: after a few seconds, the lighter 2D view is one tap away.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!onSkip) return;
    const t = window.setTimeout(() => setSlow(true), LOADER_SKIP_MS);
    return () => window.clearTimeout(t);
  }, [onSkip]);
  return (
    <div className="cp-loader" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}>
      <svg className="cp-loader__art" viewBox="0 0 320 150" aria-hidden="true">
        <defs>
          <radialGradient id="cp-ld-glow" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#fff7d1" stopOpacity="0.95" />
            <stop offset="1" stopColor="#fff7d1" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="cp-ld-grass" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#3fae4a" />
            <stop offset="1" stopColor="#1f6e2a" />
          </linearGradient>
        </defs>
        {/* The stands, with the crowd in them. */}
        <ellipse cx="160" cy="98" rx="150" ry="46" fill="#1b2350" />
        <g className="cp-loader__crowd">
          {Array.from({ length: 44 }, (_, i) => {
            const a = Math.PI * (0.03 + (0.94 * i) / 43);
            return <circle key={i} cx={160 - Math.cos(a) * 138} cy={98 - Math.sin(a) * 40} r="2.2" fill={["#f5c518", "#ef4444", "#38bdf8", "#ffffff", "#22c55e"][i % 5]} style={{ animationDelay: `${(i % 11) * 0.09}s` }} />;
          })}
        </g>
        <ellipse cx="160" cy="104" rx="122" ry="34" fill="url(#cp-ld-grass)" />
        <ellipse cx="160" cy="104" rx="118" ry="31" fill="none" stroke="#ffffff" strokeOpacity="0.55" strokeDasharray="3 3" />
        {/* The pitch. */}
        <path d="M150 84 L170 84 L176 124 L144 124 Z" fill="#d8bf8a" />
        <path d="M151 88 H169 M146 119 H174" stroke="#ffffff" strokeWidth="1.2" />
        {/* Floodlights. */}
        {[30, 110, 210, 290].map((x, i) => (
          <g key={x}>
            <path d={`M${x} 92 L${x + (i < 2 ? 4 : -4)} 22`} stroke="#9aa4c7" strokeWidth="2.4" />
            <rect x={x - 7 + (i < 2 ? 4 : -4)} y="14" width="14" height="9" rx="2" fill="#e5e7eb" />
            <circle className="cp-loader__lamp" cx={x + (i < 2 ? 4 : -4)} cy="18" r="16" fill="url(#cp-ld-glow)" style={{ animationDelay: `${i * 0.35}s` }} />
          </g>
        ))}
        {/* The ball, bowled down the pitch. */}
        <circle className="cp-loader__ball" cx="160" cy="86" r="3.2" fill="#e11d2e" stroke="#ffffff" strokeWidth="0.8" />
      </svg>
      <p className="cp-loader__title">{label}</p>
      <span className="cp-loader__bar">
        <span className={pct === null ? "is-indeterminate" : undefined} style={pct === null ? undefined : { width: `${pct}%` }} />
      </span>
      <p className="cp-loader__tip">
        {pct !== null ? `${pct}% · ` : ""}
        {TIPS[Math.abs(tipSeed) % TIPS.length]}
      </p>
      {slow && onSkip && (
        <button type="button" className="cp-arena__link cp-loader__skip" onPointerDown={(e) => e.stopPropagation()} onClick={onSkip}>
          Taking a while? Play in the simple 2D view
        </button>
      )}
    </div>
  );
}
