import { useState } from "react";
import { isSecretKey, unlockEverything } from "../secretKey";

/**
 * Where the secret key goes: a small "🔑 Secret key" link that opens a box.
 * The right key marks every achievement done (see secretKey.ts); anything
 * else just says so. Shown with the achievements in the PLAY profile and in
 * Cricket Arena's records.
 */
export function SecretKeyForm({ onUnlocked, className }: { onUnlocked?: (fresh: number) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  if (!open) {
    return (
      <button type="button" className={`play-secret__open${className ? ` ${className}` : ""}`} onClick={() => setOpen(true)}>
        🔑 Secret key
      </button>
    );
  }
  return (
    <form
      className={`play-secret${className ? ` ${className}` : ""}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (!isSecretKey(value)) {
          setNote({ ok: false, text: "That's not the key. Try again." });
          return;
        }
        const fresh = unlockEverything();
        setValue("");
        setNote({ ok: true, text: fresh > 0 ? "Unlocked! Every achievement is yours." : "Everything is already unlocked." });
        onUnlocked?.(fresh);
      }}
    >
      <label className="play-secret__label">
        <span>Secret key</span>
        <input
          className="play-secret__input"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          // Keys typed here are for this box, not for the game around it.
          onKeyDown={(e) => e.stopPropagation()}
          autoFocus
        />
      </label>
      <button type="submit" className="play-secret__go">
        Unlock all
      </button>
      {note && (
        <p className={`play-secret__note${note.ok ? " is-ok" : ""}`} role="status">
          {note.text}
        </p>
      )}
    </form>
  );
}
