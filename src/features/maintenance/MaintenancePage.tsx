import { useEffect, useState } from "react";
import type { MaintenanceState } from "@/services/maintenance";
import { MaintenanceMessage } from "./MaintenanceMessage";
import { estimatedEndTime, formatCountdown } from "./countdown";
import "./MaintenancePage.css";

function formatTimestamp(iso: string | null): string {
  if (!iso) return "just now";
  try {
    return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  } catch {
    return iso;
  }
}

/**
 * "Back in 23 min 10 s", ticking each second, when the admin turned on "Show
 * countdown" and the estimate names a time (countdown.ts). Counted from when
 * the estimate was saved, so every visitor sees the same end.
 */
function Countdown({ state }: { state: MaintenanceState }) {
  const setAt = state.updatedAt ?? state.startedAt;
  const end = setAt ? estimatedEndTime(state.estimatedEnd, new Date(setAt)) : null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!end) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [end?.getTime()]);
  if (!end) return null;
  const left = formatCountdown(end.getTime() - now);
  return (
    // A timer: screen readers do not announce every second of it.
    <p className="maintenance-page__countdown" role="timer" aria-live="off">
      {left ? (
        <>
          Back in about <strong>{left}</strong>
        </>
      ) : (
        "Should be back any moment now."
      )}
    </p>
  );
}

/**
 * Replaces the entire normal app for every visitor while maintenance mode
 * is on (see App.tsx) - real backend-enforced, not just this page: every
 * data API also refuses to serve non-admin requests while the same flag is
 * set (api/_lib/maintenance.ts's withMaintenanceGuard), so there's no route
 * or direct API call that bypasses it.
 */
export function MaintenancePage({ state, lastChecked }: { state: MaintenanceState; lastChecked: string | null }) {
  const isEmergency = state.type === "emergency";

  return (
    <div className={`maintenance-page ${isEmergency ? "maintenance-page--emergency" : ""}`}>
      <div className="maintenance-page__card">
        <p className="maintenance-page__brand">maNOWj GeoIntel</p>
        <span className="maintenance-page__icon" aria-hidden="true">
          🔧
        </span>
        <h1>{state.title || "We're currently under maintenance"}</h1>
        <MaintenanceMessage text={state.message} className="maintenance-page__message" />

        {state.estimatedEnd && (
          <p className="maintenance-page__estimate">
            <strong>Estimated completion:</strong> {state.estimatedEnd}
          </p>
        )}

        {state.showCountdown && <Countdown state={state} />}

        {state.showStatus && (
          <div className="maintenance-page__status">
            <span className="maintenance-page__status-label">System Status</span>
            <span className={`maintenance-page__status-value ${isEmergency ? "maintenance-page__status-value--emergency" : ""}`}>
              <span className="maintenance-page__status-dot" aria-hidden="true" />
              {isEmergency ? "Emergency maintenance in progress" : "Maintenance in progress"}
            </span>
          </div>
        )}

        {state.supportInfo && (
          <p className="maintenance-page__support">
            <strong>Need help?</strong> {state.supportInfo}
          </p>
        )}

        <p className="maintenance-page__updated">Last updated: {formatTimestamp(lastChecked ?? state.updatedAt)}</p>
      </div>
    </div>
  );
}
