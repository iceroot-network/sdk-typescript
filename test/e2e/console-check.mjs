// The check of the Chromium page's console: "the page raised no error" (case 1).
//
// Chromium reports every non-2xx answer of a fetch on the console, whether the page handled it or not. The
// negative cases of the run submit transactions that the node must refuse, and the node answers such a
// submission with HTTP 422 (nothing of it accepted). Those console lines are expected, and ONLY those: each
// is listed in EXPECTED_CONSOLE_ERRORS below with the case and the step that expects it, and is excused
// only while that step is running. Every other console error, and a listed one anywhere else, fails the
// check. Nothing here is a general allowance.
//
// How a message is tied to a step: the page prints a marker (STEP_MARKER and the case and step as JSON)
// when each step starts (cases.js calls ctx.stepStarted), and the check reads the messages in the order the
// browser delivers them: a message belongs to the step of the last marker before it. A message that
// arrives out of order is therefore attributed to the wrong step and FAILS; it is never excused by that.
//
// No import: the page loads the marker's name from here, and the check is tested without a browser.

/** The page's console line that says a step has started: the marker, then JSON [case number, step name]. */
export const STEP_MARKER = "e2e-step-started ";

/** The console text Chromium gives a fetch that the server answered with HTTP 422. */
const REFUSED_422 = "Failed to load resource: the server responded with a status of 422 (Unprocessable Entity)";

/**
 * The console errors a run expects, and no others. Each entry:
 *   status    the HTTP status of the answer
 *   text      the whole console text the browser gives it (exact match)
 *   resource  the path the request went to on the page's own origin (the end of the URL, exact)
 *   case      the case number that expects it
 *   step      the exact name of the step of that case that expects it
 *   count     how many times that step may produce it (a further one fails)
 *   reason    why this step's refusal is expected
 */
export const EXPECTED_CONSOLE_ERRORS = Object.freeze([
  Object.freeze({
    status: 422,
    text: REFUSED_422,
    resource: "/relay/transaction/submit",
    case: 4,
    step: "a transaction one unit below the floor is refused with fee_too_low",
    count: 1,
    reason: "the step submits one transaction with a fee a unit below the floor so that the node refuses it, and a refused-only submission is answered with HTTP 422",
  }),
  Object.freeze({
    status: 422,
    text: REFUSED_422,
    resource: "/relay/transaction/submit",
    case: 10,
    step: "a payment with one signature is refused",
    count: 1,
    reason: "the step submits a payment of a 2-of-3 account signed by one member so that the node refuses it, and a refused-only submission is answered with HTTP 422",
  }),
  Object.freeze({
    status: 422,
    text: REFUSED_422,
    resource: "/relay/transaction/submit",
    case: 11,
    step: "a validator account's vote is refused (validator_cannot_vote)",
    count: 1,
    reason: "the step submits a vote of a validator account so that the node refuses it, and a refused-only submission is answered with HTTP 422",
  }),
]);

/** How many unexpected messages a report names in full. */
const MOST_NAMED = 10;

/**
 * The check. Give it every console message of the page in order (`message` has type(), text(), location().url
 * and, for a worker's message, worker().url(), as Playwright's ConsoleMessage does), and the page errors.
 *
 *   probe   a function (message) => true for the one message that is the signing worker's probe refused by
 *           its policy (it is counted apart, as the probe working)
 *   table   the expected errors (the constant above unless a test gives its own)
 */
export class ConsoleCheck {
  constructor({ probe = () => false, table = EXPECTED_CONSOLE_ERRORS } = {}) {
    this.probe = probe;
    this.table = table;
    this.current = undefined;
    this.unexpected = [];
    this.expected = [];
    this.probes = [];
    this.used = new Map();
  }

  /** The case and step a marker line names, or undefined when the text is not a marker. */
  static marker(text) {
    if (!text.startsWith(STEP_MARKER)) {
      return undefined;
    }
    try {
      const [number, name] = JSON.parse(text.slice(STEP_MARKER.length));
      return typeof number === "number" && typeof name === "string" ? { case: number, step: name } : undefined;
    } catch {
      return undefined;
    }
  }

  /** A page error (an uncaught exception): never expected. */
  pageError(error) {
    this.unexpected.push(this.#describe(String(error)));
  }

  /** One console message. */
  message(message) {
    const text = message.text();
    const started = ConsoleCheck.marker(text);
    if (started !== undefined) {
      this.current = started;
      return;
    }
    if (message.type() !== "error") {
      return;
    }
    if (this.probe(message)) {
      this.probes.push(text);
      return;
    }
    const url = message.location().url ?? "";
    const entry = this.table.find((candidate) => this.#matches(candidate, text, url));
    if (entry === undefined) {
      this.unexpected.push(this.#describe(`console: ${text}`, url));
      return;
    }
    const used = (this.used.get(entry) ?? 0) + 1;
    this.used.set(entry, used);
    if (used > entry.count) {
      this.unexpected.push(this.#describe(`console: ${text}`, url, `occurrence ${used}; the step may produce ${entry.count}`));
      return;
    }
    this.expected.push({ case: entry.case, step: entry.step, text, status: entry.status });
  }

  #matches(entry, text, url) {
    return text === entry.text && this.#path(url) === entry.resource && this.current !== undefined && this.current.case === entry.case && this.current.step === entry.step;
  }

  /** The path of the request, without the page's origin and without a query. */
  #path(url) {
    try {
      return new URL(url).pathname;
    } catch {
      return url;
    }
  }

  #describe(text, url = "", note = "") {
    const where = this.current === undefined ? "before any step" : `case ${this.current.case}, step "${this.current.step}"`;
    return `${where}: ${text}${url === "" ? "" : ` [${this.#path(url)}]`}${note === "" ? "" : ` (${note})`}`;
  }

  /** The step "the page raised no error": FAIL naming every unexpected error, PASS naming the expected ones. */
  step() {
    const name = "the page raised no error";
    if (this.unexpected.length > 0) {
      const shown = this.unexpected.slice(0, MOST_NAMED).join("; ");
      const more = this.unexpected.length > MOST_NAMED ? `; and ${this.unexpected.length - MOST_NAMED} more` : "";
      return { name, status: "FAIL", detail: `${this.unexpected.length} error(s) not expected by their case: ${shown}${more}` };
    }
    const detail =
      this.expected.length === 0
        ? ""
        : `${this.expected.length} expected refusal(s) on the console: ${this.expected.map((entry) => `${entry.status} in case ${entry.case}`).join(", ")}`;
    return { name, status: "PASS", detail };
  }
}
