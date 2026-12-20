import { useState } from "react";
import { useDialog } from "@/hooks/useDialog";
import { ACHIEVEMENTS, average, type CareerStats, type Records } from "./records";
import { TeamCrest } from "./ArenaSetup";
import { teamByCode } from "./teams";
import { SecretKeyForm } from "../../components/SecretKey";

/**
 * Records (20 December 2026: "player performance statistics", "match
 * history", "trophy and achievement system"): the last matches, your
 * players' careers, and the achievements. All from this browser.
 */

function when(at: number): string {
  try {
    return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  } catch {
    return "";
  }
}

function sr(c: CareerStats): string {
  return c.balls > 0 ? ((c.runs * 100) / c.balls).toFixed(1) : "–";
}

function econ(c: CareerStats): string {
  return c.ballsBowled > 0 ? ((c.conceded * 6) / c.ballsBowled).toFixed(2) : "–";
}

function overs(balls: number): string {
  return `${Math.floor(balls / 6)}${balls % 6 ? `.${balls % 6}` : ""}`;
}

export function RecordsDialog({ records, teamCode, onClose, onUnlockAll }: { records: Records; teamCode: string; onClose: () => void; onUnlockAll?: () => void }) {
  const [tab, setTab] = useState<"history" | "players" | "achievements">("history");
  const ref = useDialog({ open: true, onClose });
  const team = teamByCode(teamCode);
  const mine = Object.values(records.players).filter((p) => p.team === teamCode);
  const batters = mine.filter((p) => p.innings > 0).sort((a, b) => b.runs - a.runs || a.number - b.number);
  const bowlers = mine.filter((p) => p.ballsBowled > 0).sort((a, b) => b.wickets - a.wickets || a.conceded - b.conceded);
  const played = records.matches.length;
  const won = records.matches.filter((m) => m.result === "won").length;
  const unlocked = ACHIEVEMENTS.filter((a) => records.achievements[a.id]).length;
  return (
    <div ref={ref} className="cp-settings-dlg cp-records" role="dialog" aria-modal="true" aria-label="Records" onPointerDown={(e) => e.stopPropagation()}>
      <div className="cp-settings-dlg__box cp-records__box">
        <div className="cp-settings-dlg__top">
          <p className="cp-settings-dlg__title">🏆 Records</p>
          <button type="button" className="cp-settings-dlg__close" aria-label="Close records" onClick={onClose}>
            ✕
          </button>
        </div>
        <p className="cp-records__sum">
          {played === 0 ? "No matches yet: play one and it shows up here." : `${played} match${played === 1 ? "" : "es"}, ${won} won · ${unlocked} of ${ACHIEVEMENTS.length} achievements`}
        </p>
        <div className="cp-settings-dlg__tabs" role="tablist" aria-label="Records">
          {(
            [
              ["history", "Matches"],
              ["players", `${team.code} players`],
              ["achievements", "Achievements"],
            ] as const
          ).map(([t, label]) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "is-on" : ""} onClick={() => setTab(t)}>
              {label}
            </button>
          ))}
        </div>
        <div className="cp-settings-dlg__body cp-records__body" key={tab}>
          {tab === "history" &&
            (records.matches.length === 0 ? (
              <p className="cp-settings-dlg__note">Your finished matches will be listed here, newest first.</p>
            ) : (
              <ol className="cp-history">
                {records.matches.map((m) => {
                  const a = teamByCode(m.team);
                  const b = teamByCode(m.opponent);
                  return (
                    <li key={m.at} className={`cp-history__row is-${m.result}`}>
                      <span className="cp-history__teams">
                        <TeamCrest team={a} size={20} /> {a.code} <span className="cp-history__v">v</span> <TeamCrest team={b} size={20} /> {b.code}
                      </span>
                      <span className={`cp-history__result is-${m.result}`}>{m.result === "won" ? "Won" : m.result === "lost" ? "Lost" : "Tied"}</span>
                      <span className="cp-history__scores">
                        {m.scores.join(" · ")}
                        {m.margin ? ` · ${m.margin}` : ""}
                      </span>
                      <span className="cp-history__meta">
                        {when(m.at)} · {m.overs} overs · {m.difficulty}
                        {m.mom ? ` · Player of the match: ${m.mom.name} (${m.mom.team}) ${m.mom.line}` : ""}
                      </span>
                    </li>
                  );
                })}
              </ol>
            ))}
          {tab === "players" && (
            <>
              {batters.length === 0 && bowlers.length === 0 ? (
                <p className="cp-settings-dlg__note">Play a match as {team.name} and your players' figures build up here.</p>
              ) : null}
              {batters.length > 0 && (
                <table className="cp-card__table cp-records__table">
                  <caption>Batting</caption>
                  <thead>
                    <tr>
                      <th scope="col">Batter</th>
                      <th scope="col">M</th>
                      <th scope="col">R</th>
                      <th scope="col">HS</th>
                      <th scope="col">Avg</th>
                      <th scope="col">SR</th>
                      <th scope="col">50/100</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batters.map((c) => (
                      <tr key={`${c.name}-${c.number}`}>
                        <th scope="row">{c.name}</th>
                        <td>{c.matches}</td>
                        <td>
                          <b>{c.runs}</b>
                        </td>
                        <td>
                          {c.high}
                          {c.highNotOut ? "*" : ""}
                        </td>
                        <td>{average(c)}</td>
                        <td>{sr(c)}</td>
                        <td>
                          {c.fifties}/{c.hundreds}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {bowlers.length > 0 && (
                <table className="cp-card__table cp-records__table">
                  <caption>Bowling</caption>
                  <thead>
                    <tr>
                      <th scope="col">Bowler</th>
                      <th scope="col">O</th>
                      <th scope="col">W</th>
                      <th scope="col">Best</th>
                      <th scope="col">Econ</th>
                      <th scope="col">M</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bowlers.map((c) => (
                      <tr key={`${c.name}-${c.number}`}>
                        <th scope="row">{c.name}</th>
                        <td>{overs(c.ballsBowled)}</td>
                        <td>
                          <b>{c.wickets}</b>
                        </td>
                        <td>{c.bestR >= 0 ? `${c.bestW}/${c.bestR}` : "–"}</td>
                        <td>{econ(c)}</td>
                        <td>{c.maidens}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
          {tab === "achievements" && (
            <>
              {/* Badges for things done: nothing in the game is locked behind them, so no padlocks. */}
              <ul className="cp-achievements">
                {ACHIEVEMENTS.map((a) => {
                  const at = records.achievements[a.id];
                  return (
                    <li key={a.id} className={`cp-achievement${at ? " is-on" : ""}`}>
                      <span className="cp-achievement__icon" aria-hidden="true">
                        {a.icon}
                      </span>
                      <span className="cp-achievement__text">
                        <b>{a.title}</b>
                        <small>{at ? `Won ${when(at)}` : `Not yet: ${a.how.charAt(0).toLowerCase()}${a.how.slice(1)}`}</small>
                      </span>
                    </li>
                  );
                })}
              </ul>
              <SecretKeyForm className="play-secret--dark" onUnlocked={() => onUnlockAll?.()} />
            </>
          )}
        </div>
        <button type="button" className="cp-start cp-settings-dlg__done" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
}

/** The toast for the secret key: everything at once. */
export const ALL_UNLOCKED = "all";

/** A new achievement, for a few seconds over the match (or the secret key's "everything"). */
export function AchievementToast({ id }: { id: string }) {
  const a = id === ALL_UNLOCKED ? { icon: "🔑", title: "Secret key: every achievement unlocked" } : ACHIEVEMENTS.find((x) => x.id === id);
  if (!a) return null;
  return (
    <div className="cp-toast" role="status" aria-live="polite">
      <span className="cp-toast__icon" aria-hidden="true">
        {a.icon}
      </span>
      <span>
        <small>Achievement unlocked</small>
        <b>{a.title}</b>
      </span>
    </div>
  );
}
