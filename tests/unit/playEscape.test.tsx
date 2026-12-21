import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createPortal } from "react-dom";
import { PlayHub } from "@/features/play/PlayHub";
import { useGamesStore } from "@/stores/gamesStore";
import { useDialog } from "@/hooks/useDialog";

/*
  Escape steps back one level in maNOWj PLAY. A modal opened inside a game
  (Cricket Arena's settings, records or the new-match question, 20 December
  2026) is the innermost level: Escape closes it and leaves the hub alone.
*/
function Inner({ onClose }: { onClose: () => void }) {
  const ref = useDialog({ open: true, onClose });
  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-label="Inner">
      <button type="button">Inside</button>
    </div>
  );
}

describe("Escape in maNOWj PLAY", () => {
  it("closes a dialog open inside a game first, and the hub after", () => {
    act(() => useGamesStore.getState().open());
    const onClose = vi.fn();
    const Both = ({ hub }: { hub: Element | null }) => (
      <>
        <PlayHub />
        {hub && createPortal(<Inner onClose={onClose} />, hub)}
      </>
    );
    const { rerender } = render(<Both hub={null} />);
    const hub = screen.getByRole("dialog", { name: "maNOWj PLAY" });
    rerender(<Both hub={hub} />);
    const inside = screen.getByRole("button", { name: "Inside" });
    inside.focus();
    fireEvent.keyDown(inside, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(useGamesStore.getState().isOpen).toBe(true);
    // With no game dialog open, Escape closes the hub as before.
    rerender(<Both hub={null} />);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(useGamesStore.getState().isOpen).toBe(false);
  });
});
