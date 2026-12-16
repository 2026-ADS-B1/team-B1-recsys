/*
 * Loading, empty and error states of Videoclub Disco Loco (01_DESIGN.md §8, §13).
 *
 * DiscoStates.loading(el, text = "Rewinding…")   a VHS tape rewinding + the text
 * DiscoStates.empty(el, { title, hint })          e.g. "This shelf is empty"
 * DiscoStates.error(el, { onRetry, title, hint }) "Be kind, rewind. …" + Try again
 * DiscoStates.clear(el)                           removes the state and hides el
 *
 * Each helper replaces what is inside el and shows it. Give el role="status" in
 * the HTML, so screen readers announce the change.
 *
 * Pure part (tested with Node): messageFor(kind, context) gives the copy of §13.
 *   kind:    "loading" | "empty" | "error"
 *   context: "shelf" | "aisle" | "entry" (unknown or missing = "shelf")
 */
(function (root) {
  "use strict";

  const CONTEXTS = ["shelf", "aisle", "entry"];

  const ERROR = {
    title: "Be kind, rewind. The shop is closed for a moment.",
    hint: "",
    action: "Try again",
  };

  const COPY = {
    loading: {
      shelf: { title: "Rewinding…", hint: "", action: "" },
      aisle: { title: "Rewinding…", hint: "", action: "" },
      entry: { title: "Opening the store…", hint: "", action: "" },
    },
    empty: {
      shelf: { title: "This shelf is empty", hint: "Try another mood or genre", action: "" },
      aisle: { title: "This aisle is empty", hint: "Try other filters", action: "" },
      entry: { title: "This shelf is empty", hint: "Try another mood or genre", action: "" },
    },
    error: { shelf: ERROR, aisle: ERROR, entry: ERROR },
  };

  /**
   * The copy of a state: {title, hint, action} ("" when there is none).
   * Unknown kind gives null; unknown context counts as "shelf".
   */
  function messageFor(kind, context) {
    const byContext = COPY[kind];
    if (!byContext) return null;
    const where = CONTEXTS.includes(context) ? context : "shelf";
    return { ...byContext[where] };
  }

  // ---------- DOM (browser only) ----------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  // The cassette is decoration: two reels in a window, spinning backwards (CSS).
  function cassette() {
    const tape = el("div", "vhs");
    tape.setAttribute("aria-hidden", "true");
    const window_ = el("div", "vhs__window");
    window_.append(el("span", "vhs__reel"), el("span", "vhs__reel"));
    tape.append(el("span", "vhs__label"), window_);
    return tape;
  }

  function show(container, box) {
    if (!container) return;
    container.textContent = "";
    container.appendChild(box);
    container.hidden = false;
  }

  /** A VHS tape rewinding and a short text. */
  function loading(container, text) {
    const box = el("div", "state state--loading");
    box.append(cassette(), el("p", "state__title", text || messageFor("loading").title));
    show(container, box);
  }

  /** Nothing to show: a title and an optional hint. */
  function empty(container, options) {
    const copy = messageFor("empty");
    const { title = copy.title, hint = copy.hint } = options || {};
    const box = el("div", "state state--empty");
    box.appendChild(el("p", "state__title", title));
    if (hint) box.appendChild(el("p", "state__hint", hint));
    show(container, box);
  }

  /** The API cannot be reached: the closed-shop text and a Try again button. */
  function error(container, options) {
    const copy = messageFor("error");
    const { title = copy.title, hint = copy.hint, onRetry = null } = options || {};
    const box = el("div", "state state--error");
    box.appendChild(el("p", "state__title", title));
    if (hint) box.appendChild(el("p", "state__hint", hint));
    if (typeof onRetry === "function") {
      const button = el("button", "button button--primary state__retry", copy.action);
      button.type = "button";
      button.addEventListener("click", () => onRetry());
      box.appendChild(button);
    }
    show(container, box);
  }

  /** Removes any state from el and hides it. */
  function clear(container) {
    if (!container) return;
    container.textContent = "";
    container.hidden = true;
  }

  const helpers = { CONTEXTS, messageFor };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = helpers;
  } else {
    root.DiscoStates = { ...helpers, loading, empty, error, clear };
  }
})(typeof window !== "undefined" ? window : globalThis);
