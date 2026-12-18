import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchRoadIssues, type RoadIssue } from "@/services/roadIssues";
import { formatDistance } from "@/features/map/geo";
import { useUiStore } from "@/stores/uiStore";
import { useRoadIssuesStore } from "./roadIssuesStore";
import "./RouteIssues.css";

const ICON: Record<RoadIssue["kind"], string> = {
  closed: "⛔",
  "lane-closed": "🚧",
  works: "🚧",
  accident: "💥",
  jam: "🚗",
  flooding: "🌊",
  hazard: "⚠️",
  construction: "🏗️",
};

/**
 * Road problems on the route shown (17 December 2026: "it need to show road
 * blockages in live and accurate"). Live closures, works and accidents from
 * TomTom when the site has a key; roads mapped as being built, from
 * OpenStreetMap, always, labelled as not live. It always says which it
 * checked, so "nothing found" is never read as "nothing there" when the live
 * check did not run.
 */
export function RouteIssues({ geometry }: { geometry: Array<[number, number]> | undefined }) {
  const units = useUiStore((s) => s.units);
  const setIssues = useRoadIssuesStore((s) => s.setIssues);
  const key = geometry && geometry.length >= 2 ? `${geometry.length}:${geometry[0]!.join(",")}:${geometry.at(-1)!.join(",")}:${geometry[Math.floor(geometry.length / 2)]!.join(",")}` : null;
  const query = useQuery({
    queryKey: ["road-issues", key],
    queryFn: ({ signal }) => fetchRoadIssues(geometry!, signal),
    enabled: !!key,
    staleTime: 2 * 60 * 1000,
    retry: 1,
  });

  // The map draws what this lists; nothing when the route goes.
  useEffect(() => {
    setIssues(query.data?.issues ?? []);
  }, [query.data, setIssues]);
  useEffect(() => () => setIssues([]), [setIssues]);

  if (!key) return null;
  const data = query.data;
  const live = data?.issues.filter((i) => i.live) ?? [];
  const mapped = data?.issues.filter((i) => !i.live) ?? [];
  const checkedAt = data ? new Date(data.checkedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";

  return (
    <section className="route-issues" aria-label="Road problems on this route">
      <h3>
        Road problems on this route
        {data && <span className={`route-issues__badge${data.live ? " route-issues__badge--live" : ""}`}>{data.live ? "Live" : "Not live"}</span>}
      </h3>
      {query.isLoading && <p className="route-issues__note">Checking the route for closures…</p>}
      {query.isError && <p className="route-issues__note">The check for closures didn&apos;t answer. Try again in a moment.</p>}
      {data && (
        <>
          {data.issues.length > 0 ? (
            <ul>
              {data.issues.map((issue, i) => (
                <li key={`${issue.kind}-${issue.lat}-${issue.lon}-${i}`} className={issue.live ? "route-issues__item--live" : undefined}>
                  <span aria-hidden="true">{ICON[issue.kind]}</span>
                  <span>
                    <strong>{issue.title}</strong>
                    {issue.live ? "" : " (mapped, not live)"}, {formatDistance(issue.alongMeters, units)} from the start
                    {issue.delaySeconds ? `, adds about ${Math.max(1, Math.round(issue.delaySeconds / 60))} min` : ""}
                    {issue.detail && <small>{issue.detail}</small>}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="route-issues__none">
              {data.live
                ? "No closures, road works or accidents reported on this route right now."
                : data.mappedChecked
                  ? "No roads mapped as being built on this route."
                  : "Nothing could be checked just now."}
            </p>
          )}
          <p className="route-issues__note">
            {data.live
              ? `Live from TomTom Traffic, checked at ${checkedAt}.`
              : `${data.liveNote ?? "Live closures weren't checked."} Roads being built come from OpenStreetMap and may be out of date.`}
            {live.length === 0 && mapped.length > 0 && data.live ? " Roads being built are from OpenStreetMap, not live." : ""}
            {data.mappedPartial ? " On a route this long, the map was sampled along the way, not read end to end." : ""}
          </p>
        </>
      )}
    </section>
  );
}
