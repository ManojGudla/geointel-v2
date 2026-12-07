import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { MaintenanceMessage, parseMaintenanceMessage, toggleBold } from "../../src/features/maintenance/MaintenanceMessage";
import { MaintenancePage } from "../../src/features/maintenance/MaintenancePage";
import type { MaintenanceState } from "../../src/services/maintenance";
import { plainMaintenanceText } from "../../api/_lib/maintenance";

/**
 * Reported 7 December 2026, during a maintenance window: line gaps and bold
 * words in the maintenance message did not show. The message box kept the
 * line breaks, but the page put the whole message in one paragraph, where a
 * browser folds every line break into a space, and nothing made words bold.
 */

afterEach(cleanup);

const plain = (text: string) => ({ text, bold: false });
const bold = (text: string) => ({ text, bold: true });

/** The owner's message from the report, with the gap he wanted between the two languages. */
const REPORTED =
  "maNOWj GeoIntel is temporarily unavailable while we make some improvements. We'll be back soon with a better experience.\n\nకొంచెం సమయం ఇవ్వండి. త్వరలోనే మళ్ళీ కలుద్దాం. ❤️";

describe("parseMaintenanceMessage", () => {
  it("keeps a one-line message as one paragraph", () => {
    expect(parseMaintenanceMessage("Back soon.")).toEqual([[[plain("Back soon.")]]]);
  });

  it("starts a new line at Enter, inside the same paragraph", () => {
    expect(parseMaintenanceMessage("Back soon.\nThank you.")).toEqual([[[plain("Back soon.")], [plain("Thank you.")]]]);
  });

  it("leaves a gap, a new paragraph, at an empty line", () => {
    const parsed = parseMaintenanceMessage(REPORTED);
    expect(parsed).toHaveLength(2);
    expect(parsed[1]).toEqual([[plain("కొంచెం సమయం ఇవ్వండి. త్వరలోనే మళ్ళీ కలుద్దాం. ❤️")]]);
  });

  it("treats several empty lines, or lines of spaces, as one gap, and ignores empty lines at the ends", () => {
    expect(parseMaintenanceMessage("\n\nOne.\n\n\n   \n\t\nTwo.\n\n")).toEqual([[[plain("One.")]], [[plain("Two.")]]]);
  });

  it("reads Windows line endings the same way", () => {
    expect(parseMaintenanceMessage("One.\r\n\r\nTwo.\r\nThree.")).toEqual([[[plain("One.")]], [[plain("Two.")], [plain("Three.")]]]);
  });

  it("makes words between two stars bold, in any language, several times in a line", () => {
    expect(parseMaintenanceMessage("We are back by **9 PM**, **కొంచెం సమయం** please.")).toEqual([
      [[plain("We are back by "), bold("9 PM"), plain(", "), bold("కొంచెం సమయం"), plain(" please.")]],
    ]);
  });

  it("leaves stars as typed when they do not close, or have a space just inside", () => {
    expect(parseMaintenanceMessage("2 ** 3 is 8. A lone ** too. **Not closed")).toEqual([[[plain("2 ** 3 is 8. A lone ** too. **Not closed")]]]);
    expect(parseMaintenanceMessage("** spaced **")).toEqual([[[plain("** spaced **")]]]);
  });

  it("keeps bold within one line", () => {
    expect(parseMaintenanceMessage("**Back\nsoon**")).toEqual([[[plain("**Back")], [plain("soon**")]]]);
  });

  it("gives nothing to show for an empty or blank message", () => {
    expect(parseMaintenanceMessage("")).toEqual([]);
    expect(parseMaintenanceMessage(" \n\n \n")).toEqual([]);
  });
});

describe("MaintenanceMessage", () => {
  it("draws paragraphs, line breaks and bold", () => {
    const { container } = render(<MaintenanceMessage text={"Back by **9 PM**.\nThank you.\n\nకొంచెం సమయం ఇవ్వండి."} className="msg" />);
    const paragraphs = container.querySelectorAll(".msg > p");
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]!.querySelectorAll("br")).toHaveLength(1);
    expect(paragraphs[0]!.querySelector("strong")?.textContent).toBe("9 PM");
    expect(paragraphs[1]!.textContent).toBe("కొంచెం సమయం ఇవ్వండి.");
  });

  it("shows typed HTML as text, never as markup", () => {
    const typed = '<b>hi</b><script>window.hacked = true</script><img src=x onerror="window.hacked = true">';
    const { container } = render(<MaintenanceMessage text={typed} className="msg" />);
    expect(container.querySelector("b, script, img")).toBeNull();
    expect(container.textContent).toBe(typed);
    expect((window as unknown as { hacked?: boolean }).hacked).toBeUndefined();
  });
});

describe("MaintenancePage", () => {
  const state: MaintenanceState = {
    enabled: true,
    type: "scheduled",
    title: "Scheduled Maintenance",
    message: REPORTED.replace("better experience", "**better experience**"),
    estimatedEnd: "About 30 minutes",
    supportInfo: "support@manowj.com",
    showStatus: true,
    showCountdown: false,
    startedAt: "2026-12-07T14:07:00.000Z",
    updatedAt: "2026-12-07T14:07:00.000Z",
  };

  it("shows the owner's gap and bold to visitors", () => {
    const { container } = render(<MaintenancePage state={state} lastChecked={null} />);
    const message = container.querySelector(".maintenance-page__message");
    expect(message?.querySelectorAll(":scope > p")).toHaveLength(2);
    expect(message?.querySelector("strong")?.textContent).toBe("better experience");
    expect(container.textContent).not.toContain("**");
  });
});

describe("toggleBold, the B button in /admin", () => {
  it("puts two stars around the selected words", () => {
    const value = "We are back by 9 PM.";
    const start = value.indexOf("9 PM");
    expect(toggleBold(value, start, start + 4)).toEqual({ value: "We are back by **9 PM**.", selectionStart: start, selectionEnd: start + 8 });
  });

  it("keeps spaces at the ends of the selection outside the stars", () => {
    expect(toggleBold("a  word  b", 1, 9).value).toBe("a  **word**  b");
  });

  it("makes each selected line bold on its own, skipping empty lines", () => {
    const value = "One\n\nTwo";
    expect(toggleBold(value, 0, value.length).value).toBe("**One**\n\n**Two**");
  });

  it("takes the stars away again, whether they are selected or just outside the selection", () => {
    expect(toggleBold("x **bold** y", 4, 8)).toEqual({ value: "x bold y", selectionStart: 2, selectionEnd: 6 });
    expect(toggleBold("x **bold** y", 2, 10)).toEqual({ value: "x bold y", selectionStart: 2, selectionEnd: 6 });
  });

  it("with nothing selected, adds **bold text** with the words selected to type over", () => {
    expect(toggleBold("Hi ", 3, 3)).toEqual({ value: "Hi **bold text**", selectionStart: 5, selectionEnd: 14 });
  });

  it("makes no change that would pass the length limit", () => {
    expect(toggleBold("abc", 0, 3, 6)).toEqual({ value: "abc", selectionStart: 0, selectionEnd: 3 });
  });
});

describe("plainMaintenanceText, the 503 that API callers get", () => {
  it("drops the stars and the line breaks, and keeps the words", () => {
    expect(plainMaintenanceText("Back by **9 PM**.\n\nకొంచెం సమయం ఇవ్వండి.")).toBe("Back by 9 PM. కొంచెం సమయం ఇవ్వండి.");
  });

  it("leaves unmatched stars, as the page does", () => {
    expect(plainMaintenanceText("2 ** 3")).toBe("2 ** 3");
  });
});
