import { useMotionPreference } from "@/hooks/useMotionPreference";
import { useMapLifeStore } from "./lifeStore";

/**
 * The switch for Ships & planes, in Layers under "Just for fun". It says
 * what they are in the same breath as the switch: decoration, so nobody
 * takes a drawn ship for a vessel or a drawn plane for a flight.
 */
export function MapLifeToggle() {
  const on = useMapLifeStore((s) => s.enabled);
  const toggle = useMapLifeStore((s) => s.toggle);
  const motion = useMotionPreference();
  const status = !on
    ? "Off"
    : motion
      ? "On: ships sail the water, planes fly over. Tap one."
      : "On, but hidden: your device or settings ask for less motion";
  return (
    <div className="live-layers__row">
      <label className="live-layers__toggle">
        <input type="checkbox" checked={on} onChange={toggle} />
        <span>
          <strong>🚢 Ships &amp; planes</strong>
          <span className="live-layers__status">{status}</span>
        </span>
      </label>
      <p className="live-layers__source">
        Decoration only: these are not real ships or flights. Ships stay on water and steer clear of land; on a computer the water
        ripples behind them. On unless you switch it off, and switched off it stays off on this device.
      </p>
    </div>
  );
}
