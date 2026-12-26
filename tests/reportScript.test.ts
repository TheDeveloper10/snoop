import { describe, expect, test } from "bun:test";
import { Window, type HTMLElement, type HTMLInputElement, type Storage } from "happy-dom";
import { REPORT_SCRIPT } from "../src/report/reportScript";
import { findingWith } from "./support/findings";
import { renderReport, reported } from "./support/report";

/**
 * The script of the report, run against the rendered page in a DOM without a browser.
 * Layout is not tested here: what is shown is read from the `hidden` property, which the script sets.
 */

const commandInjection = findingWith({
  title: "Command injection in export",
  group: "command-injection",
  severity: 9,
  location: { file: "go-orders/internal/api/order_handler.go", className: "OrderHandler", method: "Export", startLine: 52, endLine: 52 },
});
const slowLoop = findingWith({
  title: "Slow loop",
  kind: "bug",
  group: "denial-of-service",
  severity: 4,
  location: { file: "ts-catalog/src/list.ts", className: null, method: "list", startLine: null, endLine: null },
});
const unconfirmed = reported(
  findingWith({ title: "Unsafe redirect", group: "open-redirect", severity: 6, location: { file: "ts-catalog/src/go.ts", className: null, method: "go" } }),
  { status: "unverified", confidence: null, verifierNote: "The verifier agent timed out." },
);

/** Four problems: 1 critical, 2 high, 3 medium (not confirmed), 4 low (a bug). */
const PAGE = renderReport({ findings: [reported(commandInjection), reported(), unconfirmed, reported(slowLoop)] });
const NOTES_KEY = "snoop-notes:20260101-100000-abcd";

interface OpenOptions {
  width?: number;
  hash?: string;
  /** The storage of another tab, to open the same report twice. */
  storage?: Storage;
}

function open(html = PAGE, { width = 1440, hash = "", storage }: OpenOptions = {}) {
  const window = new Window({ url: `https://report.test/report.html${hash}`, innerWidth: width, innerHeight: 900 });
  const { document } = window;
  document.write(html);
  const localStorage = storage ?? window.localStorage;
  new Function("window", "document", "location", "history", "localStorage", REPORT_SCRIPT)(window, document, window.location, window.history, localStorage);

  const one = (selector: string) => {
    const element = document.querySelector(selector) as HTMLElement | null;
    if (!element) throw new Error(`Nothing on the page fits ${selector}`);
    return element;
  };
  const click = (selector: string, init: { detail?: number; ctrlKey?: boolean } = {}) =>
    one(selector).dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, ...init }));
  return {
    window,
    document,
    localStorage,
    one,
    /** A click with the mouse. `detail: 0` is what a browser sends for Enter on a link. Returns false when the page handled the click itself. */
    click,
    key: (selector: string, key: string) => one(selector).dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })),
    search(text: string) {
      (one("#search") as HTMLInputElement).value = text;
      one("#search").dispatchEvent(new window.Event("input", { bubbles: true }));
    },
    /** The numbers of the problems in the list. */
    shown: () => [...document.querySelectorAll("tr[data-problem]")].filter((row) => !(row as HTMLElement).hidden).map((row) => Number(row.getAttribute("data-problem"))),
    selected: () => Number(document.querySelector("tr.selected")?.getAttribute("data-problem") ?? 0),
    count: (facet: string, value: string) => Number(one(`button[data-facet="${facet}"][data-value="${value}"] .count`).textContent),
    focused: () => document.activeElement as HTMLElement | null,
    hidden: (selector: string) => one(selector).hidden,
    searchText: () => (one("#search") as HTMLInputElement).value,
    stored: () => JSON.parse(localStorage.getItem(NOTES_KEY) ?? "{}") as Record<string, string>,
  };
}

describe("the script of the report", () => {
  test("is valid JavaScript and leaves a page without problems alone", () => {
    expect(() => open(renderReport({ findings: [] }))).not.toThrow();
  });

  test("shows every problem at first and selects the most serious one", () => {
    const page = open();

    expect(page.shown()).toEqual([1, 2, 3, 4]);
    expect(page.selected()).toBe(1);
    expect(page.one("#shown-count").textContent).toBe("4");
    expect(page.hidden("#clear-filters")).toBe(true);
  });

  test("filters: values of one filter are alternatives, different filters must all fit", () => {
    const page = open();

    page.click('button[data-facet="band"][data-value="critical"]');
    expect(page.shown()).toEqual([1]);
    page.click('button[data-facet="band"][data-value="low"]');
    expect(page.shown()).toEqual([1, 4]);
    page.click('button[data-facet="kind"][data-value="bug"]');
    expect(page.shown()).toEqual([4]);

    expect(page.one('button[data-facet="band"][data-value="low"]').getAttribute("aria-pressed")).toBe("true");
    expect(page.one("#shown-count").textContent).toBe("1");
    expect(page.hidden("#problem-1")).toBe(true);
    expect(page.hidden("#problem-4")).toBe(false);
    expect(page.selected()).toBe(4);
  });

  test("a count says what the option would show with the other filters as they are", () => {
    const page = open();

    page.click('button[data-facet="kind"][data-value="bug"]');

    expect(page.count("band", "critical")).toBe(0);
    expect(page.count("band", "low")).toBe(1);
    // The filter's own options still show what a second choice would add.
    expect(page.count("kind", "vulnerability")).toBe(3);
    expect(page.one('button[data-facet="band"][data-value="critical"]').classList.contains("empty")).toBe(true);
  });

  test("\"Remove filters\" shows everything again and hands the keyboard to the search field", () => {
    const page = open();
    page.click('button[data-facet="band"][data-value="critical"]');
    page.search("export");
    expect(page.hidden("#clear-filters")).toBe(false);

    page.click("#clear-filters");

    expect(page.shown()).toEqual([1, 2, 3, 4]);
    expect(page.searchText()).toBe("");
    expect(page.hidden("#clear-filters")).toBe(true);
    expect(page.focused()).toBe(page.one("#search"));
  });

  test("search reads all text of a problem, but not the labels of the note buttons", () => {
    const page = open();

    page.search("ORDERHANDLER");
    expect(page.shown()).toEqual([1]);
    page.search("verifier agent timed out"); // the warning above the note box
    expect(page.shown()).toEqual([3]);
    page.search("security vulnerability"); // a tag
    expect(page.shown()).toEqual([1, 2, 3]);
    page.search("not a problem"); // on every sheet, but only as a button
    expect(page.shown()).toEqual([]);
    expect(page.hidden("#no-match")).toBe(false);
    expect(page.selected()).toBe(0);
  });

  test("a note is kept in the browser under the run, and counted", () => {
    const page = open();

    page.click('#problem-2 button[data-note="checked"]');

    expect(page.stored()).toEqual({ "store/orderstore/findbyownerandstatus/sql-injection": "checked" });
    expect(page.one('tr[data-problem="2"] .mark').textContent).toBe("Checked");
    expect(page.hidden('tr[data-problem="2"] .mark')).toBe(false);
    expect(page.one('#problem-2 button[data-note="checked"]').getAttribute("aria-pressed")).toBe("true");
    expect(page.count("note", "open")).toBe(3);
    expect(page.count("note", "checked")).toBe(1);

    page.click('#problem-2 button[data-note="open"]');
    expect(page.stored()).toEqual({});
    expect(page.hidden('tr[data-problem="2"] .mark')).toBe(true);
  });

  test("notes are there again when the report is opened again", () => {
    const first = open();
    first.click('#problem-4 button[data-note="wrong"]');

    const again = open(PAGE, { storage: first.localStorage });

    expect(again.one('tr[data-problem="4"] .mark').textContent).toBe("Not a problem");
    expect(again.one('tr[data-problem="4"]').classList.contains("not-a-problem")).toBe(true);
    expect(again.count("note", "wrong")).toBe(1);
  });

  test("two tabs of the same report do not overwrite each other's notes", () => {
    const tabA = open();
    const tabB = open(PAGE, { storage: tabA.localStorage });

    tabA.click('#problem-1 button[data-note="checked"]');
    tabB.click('#problem-2 button[data-note="wrong"]');

    expect(Object.values(tabB.stored()).sort()).toEqual(["checked", "wrong"]);
    expect(tabB.one('tr[data-problem="1"] .mark').textContent).toBe("Checked");

    // The browser tells the other tab that the storage changed.
    tabA.window.dispatchEvent(Object.assign(new tabA.window.Event("storage"), { key: NOTES_KEY }));
    expect(tabA.one('tr[data-problem="2"] .mark').textContent).toBe("Not a problem");
    expect(tabA.count("note", "open")).toBe(2);
  });

  test("a value in the storage that is no note counts as \"To check\"", () => {
    const first = open();
    first.localStorage.setItem(NOTES_KEY, JSON.stringify({ "store/orderstore/findbyownerandstatus/sql-injection": "maybe" }));

    const page = open(PAGE, { storage: first.localStorage });

    expect(page.count("note", "open")).toBe(4);
    expect(page.hidden('tr[data-problem="2"] .mark')).toBe(true);
    expect(page.one('#problem-2 button[data-note="open"]').getAttribute("aria-pressed")).toBe("true");
  });

  test("works when the stored notes are broken", () => {
    const first = open();
    first.localStorage.setItem(NOTES_KEY, "{not json");

    const page = open(PAGE, { storage: first.localStorage });
    page.click('#problem-1 button[data-note="checked"]');

    expect(page.count("note", "checked")).toBe(1);
    expect(Object.values(page.stored())).toEqual(["checked"]);
  });

  test("on a wide screen a click on a row shows its sheet and puts it in the address", () => {
    const page = open();

    const leftToBrowser = page.click('tr[data-problem="3"] td:nth-child(3)');

    expect(leftToBrowser).toBe(false);
    expect(page.selected()).toBe(3);
    expect(page.one("#problem-3").classList.contains("selected")).toBe(true);
    expect(page.one("#problem-1").classList.contains("selected")).toBe(false);
    expect(page.one('tr[data-problem="3"] a').getAttribute("aria-current")).toBe("true");
    expect(page.window.location.hash).toBe("#problem-3");
  });

  test("a click with Ctrl stays a normal link, so it can open a new tab", () => {
    const page = open();

    expect(page.click('tr[data-problem="3"] a', { ctrlKey: true })).toBe(true);
    expect(page.selected()).toBe(1);
  });

  test("on a narrow screen the link is left to the browser, which jumps to the sheet", () => {
    const page = open(PAGE, { width: 800 });

    expect(page.click('tr[data-problem="3"] a')).toBe(true);
  });

  test("Enter on a problem moves the keyboard into its sheet, and Escape back to the list", () => {
    const page = open();

    page.click('tr[data-problem="2"] a', { detail: 0 });
    expect(page.selected()).toBe(2);
    expect(page.focused()).toBe(page.one("#problem-2 h3"));

    page.key('#problem-2 button[data-note="checked"]', "Escape");
    expect(page.focused()).toBe(page.one('tr[data-problem="2"] a'));

    // A click with the mouse leaves the focus where it is.
    page.click('tr[data-problem="3"] a');
    expect(page.focused()).toBe(page.one('tr[data-problem="2"] a'));
  });

  test("the arrow keys move through the problems that are shown", () => {
    const page = open();
    page.click('button[data-facet="kind"][data-value="vulnerability"]'); // 1, 2 and 3

    page.key('tr[data-problem="1"] a', "ArrowDown");
    expect(page.selected()).toBe(2);
    expect(page.focused()).toBe(page.one('tr[data-problem="2"] a'));
    page.key('tr[data-problem="2"] a', "ArrowDown");
    page.key('tr[data-problem="3"] a', "ArrowDown"); // the last one: nothing below it
    expect(page.selected()).toBe(3);
    page.key('tr[data-problem="3"] a', "ArrowUp");
    expect(page.selected()).toBe(2);
  });

  test("a note that takes the problem out of the list shows the next one and moves the keyboard there", () => {
    const page = open();
    page.click('button[data-facet="note"][data-value="open"]');
    page.click('tr[data-problem="2"] a');

    page.click('#problem-2 button[data-note="checked"]');

    expect(page.shown()).toEqual([1, 3, 4]);
    expect(page.selected()).toBe(3);
    expect(page.focused()).toBe(page.one("#problem-3 h3"));
    // The address named problem 2; it goes on naming the problem that is shown.
    expect(page.window.location.hash).toBe("#problem-3");
  });

  test("an address with a problem in it opens that problem", () => {
    const page = open(PAGE, { hash: "#problem-3" });

    expect(page.selected()).toBe(3);
    expect(page.window.location.hash).toBe("#problem-3");
  });

  test("an address without a problem is left as it is", () => {
    const page = open(PAGE, { hash: "#about" });

    page.click('button[data-facet="band"][data-value="low"]');

    expect(page.selected()).toBe(4);
    expect(page.window.location.hash).toBe("#about");
  });

  test("a number in the summary is a filter too, unless it is opened in a new tab", () => {
    const page = open();
    page.search("export");

    page.click('a.tile[data-pick-value="high"]', { ctrlKey: true });
    expect(page.shown()).toEqual([1]);

    page.click('a.tile[data-pick-value="high"]');
    expect(page.shown()).toEqual([2]);
    expect(page.searchText()).toBe("");
    page.click('a[data-pick-facet="family"][data-pick-value="Robustness"]');
    expect(page.shown()).toEqual([4]);
  });
});
