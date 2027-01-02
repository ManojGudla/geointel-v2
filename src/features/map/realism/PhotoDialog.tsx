import { useEffect, useRef, useState } from "react";
import { useDialog } from "@/hooks/useDialog";
import { track } from "@/services/analytics";
import { useRealismStore } from "./realismStore";
import { realismEngine } from "./useRealismLayer";
import type { PhotoJob } from "./pathTrace";
import "./PhotoDialog.css";

/**
 * The path-traced photo, in a dialog over the map: the picture gets cleaner
 * as the passes add up, with a count of them, and can be saved when it is
 * done (or at any point before). See pathTrace.ts.
 */

/** Passes a level aims for: enough for a clean picture, fewer on a phone. */
export const PHOTO_SAMPLES = { low: 32, medium: 64, high: 128, ultra: 256 } as const;

export default function PhotoDialog({ onClose }: { onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // Focus moves in, Tab stays inside, Escape closes, focus goes back (hooks/useDialog.ts).
  const dialogRef = useDialog({ open: true, onClose });
  const tier = useRealismStore((s) => s.status.tier ?? "medium");
  const grade = useRealismStore((s) => s.grade);
  const target = PHOTO_SAMPLES[tier];
  const [samples, setSamples] = useState(0);
  const [state, setState] = useState<"starting" | "tracing" | "done" | "failed">("starting");
  const [problem, setProblem] = useState<string | null>(null);
  const job = useRef<PhotoJob | null>(null);

  useEffect(() => {
    let cancelled = false;
    const engine = realismEngine();
    const canvas = canvasRef.current;
    if (!engine || !canvas) {
      setState("failed");
      setProblem("The realistic look is not running, so there is no view to photograph.");
      return;
    }
    const map = document.querySelector(".map-view__canvas") as HTMLElement | null;
    const view = { width: map?.clientWidth || 1280, height: map?.clientHeight || 800 };
    track("result_shared", { kind: "path-traced-photo", step: "started" });
    void import("./pathTrace")
      .then(({ startPhoto }) => startPhoto(engine, canvas, view, target, (n) => !cancelled && setSamples(n)))
      .then((j) => {
        if (cancelled) {
          j.stop();
          return;
        }
        job.current = j;
        setState("tracing");
        void j.done.then(() => !cancelled && setState((s) => (s === "tracing" ? "done" : s)));
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setState("failed");
        setProblem(error instanceof Error ? `It could not be made here: ${error.message}` : "It could not be made on this device.");
      });
    return () => {
      cancelled = true;
      job.current?.stop();
      job.current = null;
    };
  }, [target]);

  const save = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const out = document.createElement("canvas");
    out.width = canvas.width;
    out.height = canvas.height;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    if (grade === "mono") ctx.filter = "grayscale(1) contrast(1.15)";
    ctx.drawImage(canvas, 0, 0);
    out.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `manowj-path-traced-${new Date().toISOString().slice(0, 10)}.png`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      track("result_shared", { kind: "path-traced-photo", step: "saved" });
    }, "image/png");
  };

  const status =
    state === "starting"
      ? "Copying the view…"
      : state === "failed"
        ? problem
        : state === "done"
          ? `Done: ${samples} passes of light.`
          : `Tracing light: ${samples} of ${target} passes. It gets cleaner as it goes.`;

  return (
    <div className="photo-dialog">
      <div ref={dialogRef} className="photo-dialog__card" role="dialog" aria-modal="true" aria-label="Path-traced photo" tabIndex={-1}>
        <div className="photo-dialog__head">
          <strong>📷 Path-traced photo</strong>
          <button type="button" className="photo-dialog__close" onClick={onClose} aria-label="Close the photo">
            ✕
          </button>
        </div>
        <div className="photo-dialog__frame">
          <canvas ref={canvasRef} className={`photo-dialog__canvas${grade === "mono" ? " photo-dialog__canvas--mono" : ""}`} />
        </div>
        <p className="photo-dialog__status" role="status">
          {status}
        </p>
        <div className="photo-dialog__actions">
          <button type="button" onClick={save} disabled={state !== "tracing" && state !== "done"}>
            Save image
          </button>
          {state === "tracing" && (
            <button
              type="button"
              onClick={() => {
                job.current?.stop();
                setState("done");
              }}
            >
              Stop here
            </button>
          )}
        </div>
        <p className="photo-dialog__note">
          A copy of the view: the same buildings, water, ships, planes, sun and sky, with light followed as it bounces. The walls are
          plain here (their windows are in the live view). Building heights are as mapped or estimated, as in the 3D view.
        </p>
      </div>
    </div>
  );
}
