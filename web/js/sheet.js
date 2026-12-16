/*
 * Bottom sheet of Videoclub Disco Loco (01_DESIGN.md §14): a panel that slides up
 * from the bottom over a dimmed page. Used by the mobile menu of the header, and
 * later by the DVD overlay on mobile (§9).
 *
 *   const sheet = DiscoSheet.open(contentEl, { label: "Menu", onClose });
 *   sheet.close();          // or DiscoSheet.close()
 *
 * - role="dialog" + aria-modal, named by label (also shown as the sheet title).
 * - Focus goes into the sheet and stays there (Tab / Shift+Tab go round).
 * - Esc, the Close button or a click on the dimmed page close it.
 * - On close, focus goes back to the element that had it before (e.g. the menu button).
 * - Only one sheet at a time: opening one closes the one that is open.
 *
 * Pure helper for the Node tests: nextFocusIndex(current, count, backwards).
 */
(function (root) {
  "use strict";

  const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  /**
   * Where Tab goes inside the sheet: the next element, or the previous one with
   * Shift (backwards), going round at both ends. current -1 = focus is outside.
   */
  function nextFocusIndex(current, count, backwards) {
    if (!count) return -1;
    if (current < 0 || current >= count) return backwards ? count - 1 : 0;
    return backwards ? (current - 1 + count) % count : (current + 1) % count;
  }

  // ---------- DOM (browser only) ----------

  let current = null; // {backdrop, sheet, returnTo, onClose, onKey}

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function focusables(sheet) {
    return Array.from(sheet.querySelectorAll(FOCUSABLE)).filter(
      (node) => !node.hidden && node.offsetParent !== null
    );
  }

  function close() {
    if (!current) return;
    const { backdrop, returnTo, onClose, onKey } = current;
    current = null;
    document.removeEventListener("keydown", onKey, true);
    backdrop.remove();
    document.documentElement.classList.remove("sheet-open");
    if (returnTo && typeof returnTo.focus === "function" && document.contains(returnTo)) {
      returnTo.focus();
    }
    if (typeof onClose === "function") onClose();
  }

  /** Opens contentEl in a bottom sheet. Returns {close}. */
  function open(contentEl, options) {
    close();
    const { label = "", onClose = null } = options || {};
    const returnTo = document.activeElement;

    const backdrop = el("div", "sheet-backdrop");
    const sheet = el("div", "sheet");
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.tabIndex = -1;

    const head = el("div", "sheet__head");
    const title = el("h2", "sheet__title", label);
    title.id = `sheet-title-${Date.now()}`;
    if (label) sheet.setAttribute("aria-labelledby", title.id);
    else title.hidden = true;

    const closeButton = el("button", "icon-button sheet__close", "×");
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", "Close");
    closeButton.addEventListener("click", close);
    head.append(el("span", "sheet__handle"), title, closeButton);

    const body = el("div", "sheet__body");
    if (contentEl) body.appendChild(contentEl);
    sheet.append(head, body);
    backdrop.appendChild(sheet);

    // A click on the dimmed part (not on the sheet) closes it.
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) close();
    });

    const onKey = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables(sheet);
      if (items.length === 0) {
        event.preventDefault();
        sheet.focus();
        return;
      }
      const index = nextFocusIndex(items.indexOf(document.activeElement), items.length, event.shiftKey);
      event.preventDefault();
      items[index].focus();
    };
    document.addEventListener("keydown", onKey, true);

    document.body.appendChild(backdrop);
    document.documentElement.classList.add("sheet-open");
    current = { backdrop, sheet, returnTo, onClose, onKey };

    // First thing to focus: the first link/button of the content, else the Close button.
    const first = focusables(body)[0] || closeButton;
    first.focus();

    return { close, element: sheet };
  }

  /** True while a sheet is open. */
  function isOpen() {
    return current !== null;
  }

  const helpers = { nextFocusIndex };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = helpers;
  } else {
    root.DiscoSheet = { ...helpers, open, close, isOpen };
  }
})(typeof window !== "undefined" ? window : globalThis);
