import { Fragment } from "react";

/**
 * The maintenance message is typed by the owner in /admin and shown to every
 * visitor. It used to be dropped into one paragraph as typed, so the browser
 * folded every line break into a space, and nothing could be made bold.
 *
 * Three rules, the ones people already know from chat apps:
 *   - Enter starts a new line.
 *   - An empty line leaves a gap: a new paragraph.
 *   - Two stars on each side make words bold: **back by 9 PM**.
 *
 * Everything else shows exactly as typed. The message becomes text, never
 * HTML, so a typed <b> or <script> is only ever visible text.
 */

export interface MessageRun {
  text: string;
  bold: boolean;
}

/** Paragraphs, each a list of lines, each a list of runs. */
export type ParsedMessage = MessageRun[][][];

/**
 * **words**, within one line, with no space just inside the stars, so a
 * stray "**" or "2 ** 3" stays as typed. Kept in step with the server's
 * plain-text version in api/_lib/maintenance.ts.
 */
const BOLD = /\*\*(\S(?:.*?\S)?)\*\*/g;

function runs(line: string): MessageRun[] {
  const out: MessageRun[] = [];
  let last = 0;
  for (const match of line.matchAll(BOLD)) {
    const start = match.index ?? 0;
    if (start > last) out.push({ text: line.slice(last, start), bold: false });
    out.push({ text: match[1] ?? "", bold: true });
    last = start + match[0].length;
  }
  if (last < line.length) out.push({ text: line.slice(last), bold: false });
  return out;
}

export function parseMaintenanceMessage(message: string): ParsedMessage {
  return (
    message
      .replace(/\r\n?/g, "\n")
      // One or more empty lines (spaces alone count as empty) end a paragraph.
      .split(/\n(?:[ \t]*\n)+/)
      .map((paragraph) =>
        paragraph
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line !== "")
          .map(runs)
      )
      .filter((lines) => lines.length > 0)
  );
}

export function MaintenanceMessage({ text, className }: { text: string; className?: string }) {
  return (
    <div className={className}>
      {parseMaintenanceMessage(text).map((lines, p) => (
        <p key={p}>
          {lines.map((line, l) => (
            <Fragment key={l}>
              {l > 0 && <br />}
              {line.map((run, r) => (run.bold ? <strong key={r}>{run.text}</strong> : <Fragment key={r}>{run.text}</Fragment>))}
            </Fragment>
          ))}
        </p>
      ))}
    </div>
  );
}

export interface TextEdit {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

const PLACEHOLDER = "bold text";

/**
 * What the B button in /admin does to the message box. It puts two stars
 * around the selected words, line by line, because bold stays within a line,
 * and outside any spaces at the ends of the selection, because "** word**"
 * would not show as bold. If the selection is already bold, it takes the
 * stars away. With nothing selected it adds **bold text** with "bold text"
 * selected, ready to type over. A change that would pass maxLength is not
 * made.
 */
export function toggleBold(value: string, start: number, end: number, maxLength = Infinity): TextEdit {
  const unchanged = { value, selectionStart: start, selectionEnd: end };
  const before = value.slice(0, start);
  const selected = value.slice(start, end);
  const after = value.slice(end);

  // Already bold, with the stars just outside the selection.
  if (selected !== "" && before.endsWith("**") && after.startsWith("**")) {
    return { value: before.slice(0, -2) + selected + after.slice(2), selectionStart: start - 2, selectionEnd: end - 2 };
  }
  // Already bold, with the stars selected too.
  if (selected.length > 4 && selected.startsWith("**") && selected.endsWith("**")) {
    const inner = selected.slice(2, -2);
    return { value: before + inner + after, selectionStart: start, selectionEnd: start + inner.length };
  }

  if (selected.trim() === "") {
    const next = `${before}**${PLACEHOLDER}**${after}`;
    if (next.length > maxLength) return unchanged;
    return { value: next, selectionStart: start + 2, selectionEnd: start + 2 + PLACEHOLDER.length };
  }

  const wrapped = selected
    .split("\n")
    .map((line) => {
      const [, lead = "", words = "", trail = ""] = /^(\s*)(.*?)(\s*)$/.exec(line) ?? [];
      return words ? `${lead}**${words}**${trail}` : line;
    })
    .join("\n");
  const next = before + wrapped + after;
  if (next.length > maxLength) return unchanged;
  return { value: next, selectionStart: start, selectionEnd: start + wrapped.length };
}
