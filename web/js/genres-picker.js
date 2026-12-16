/*
 * The favourite-genres picker of Videoclub Disco Loco (01_DESIGN.md §11 step 1
 * and §12, US6.6 #41): one card per genre with a line icon. Used by the profile
 * page; Your films and the onboarding reuse it.
 *
 *   DiscoGenresPicker.render({ genres, selected, min: 1, max: 5, onChange })
 *     -> an element with the cards and a counter "3 of 5"
 *     onChange(selected)  the new list after a card is picked or unpicked
 *   toggleGenre(selected, genre, { min, max })  -> the new list (pure)
 *
 * At the max the other cards are disabled; at the min the picked ones cannot be
 * unpicked. They use aria-disabled, so they stay reachable with the keyboard.
 *
 * Works in the browser as window.DiscoGenresPicker and in Node.
 */
(function (root) {
  "use strict";

  const MIN = 1;
  const MAX = 5;

  // 24 × 24 line icons, all drawn with the same stroke (see iconSvg).
  const ICONS = {
    Action: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
    Adventure: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
    Animation: '<path d="M4 20 15 9"/><path d="m13 7 4 4"/><path d="M18 2v4M16 4h4M7 4v3M5.5 5.5h3M20 14v3M18.5 15.5h3"/>',
    Children: '<circle cx="12" cy="9" r="6"/><path d="m12 15-1.5 2h3z"/><path d="M12 17c-2 2 2 3 0 5"/>',
    Comedy: '<circle cx="12" cy="12" r="9"/><path d="M7.5 13.5a4.5 4.5 0 0 0 9 0z"/><path d="M9 9h.01M15 9h.01"/>',
    Crime: '<circle cx="7" cy="15" r="4"/><circle cx="17" cy="15" r="4"/><path d="M11 15h2M7 11l2-7M17 11l-2-7"/>',
    Documentary: '<rect x="3" y="9" width="12" height="10" rx="1"/><path d="m15 13 6-3v8l-6-3"/><circle cx="7" cy="6" r="2"/><circle cx="12" cy="6" r="2"/>',
    Drama: '<path d="M5 4h14v8a7 7 0 0 1-14 0z"/><path d="M9 9h.01M15 9h.01M9 15a4 4 0 0 1 6 0"/>',
    Fantasy: '<path d="M12 3 7 17h10z"/><path d="M4 20c4-3 12-3 16 0"/><path d="M12 9h.01M11 13h.01"/>',
    "Film-Noir": '<path d="M7 14V7c0-2 2-3 5-2 3-1 5 0 5 2v7"/><path d="M2 14c3 3 17 3 20 0"/><path d="M7 11h10"/>',
    Horror: '<path d="M5 21V11a7 7 0 0 1 14 0v10l-2.5-2-2 2-2.5-2-2.5 2-2-2z"/><path d="M9 11h.01M15 11h.01"/>',
    IMAX: '<path d="M2 5c6 2 14 2 20 0v14c-6-2-14-2-20 0z"/>',
    Musical: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
    Mystery: '<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/><path d="M8 8a2 2 0 1 1 2 3M10 13.5h.01"/>',
    Romance: '<path d="M12 20 4.5 12.5a5 5 0 0 1 7.5-6.5 5 5 0 0 1 7.5 6.5z"/>',
    "Sci-Fi": '<circle cx="12" cy="12" r="5"/><path d="M7.5 9.5C3 10 1 12 3 14c3 2 11 1 16-2 3-2 3-5-3-4"/>',
    Thriller: '<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.5"/>',
    War: '<path d="M4 16a8 8 0 0 1 16 0z"/><path d="M2 16h20"/><path d="m12 9 .8 1.7 1.7.3-1.2 1.2.3 1.8-1.6-.9-1.6.9.3-1.8-1.2-1.2 1.7-.3z"/>',
    Western: '<path d="M10 21V5a2 2 0 0 1 4 0v16"/><path d="M10 13H7a2 2 0 0 1-2-2V8M14 15h3a2 2 0 0 0 2-2v-3M7 21h10"/>',
  };
  const OTHER_ICON = '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 5v14M16 5v14"/>';

  function iconSvg(genre) {
    const paths = Object.prototype.hasOwnProperty.call(ICONS, genre) ? ICONS[genre] : OTHER_ICON;
    return (
      '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" ' +
      `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`
    );
  }

  /** Picks or unpicks a genre within min and max; never changes the input list. */
  function toggleGenre(selected, genre, limits) {
    const { min = MIN, max = MAX } = limits || {};
    const list = Array.isArray(selected) ? selected.slice() : [];
    if (list.includes(genre)) return list.length > min ? list.filter((g) => g !== genre) : list;
    return list.length < max ? list.concat(genre) : list;
  }

  /** "3 of 5" */
  function counterText(selected, max) {
    return `${(selected || []).length} of ${max == null ? MAX : max}`;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function render(options) {
    const o = options || {};
    const min = o.min == null ? MIN : o.min;
    const max = o.max == null ? MAX : o.max;
    let selected = Array.isArray(o.selected) ? o.selected.slice() : [];

    const box = el("div", "genre-picker");
    const counter = el("p", "genre-picker__count");
    counter.setAttribute("aria-live", "polite");
    const grid = el("div", "genre-picker__grid");
    grid.setAttribute("role", "group");
    grid.setAttribute("aria-label", `Favourite genres, pick ${min} to ${max}`);

    const cards = (o.genres || []).map((genre) => {
      const card = el("button", "genre-card");
      card.type = "button";
      const icon = el("span", "genre-card__icon");
      icon.innerHTML = iconSvg(genre); // static SVG written above
      card.append(icon, el("span", "genre-card__name", genre));
      card.addEventListener("click", () => {
        const next = toggleGenre(selected, genre, { min, max });
        if (next.length === selected.length) return; // at the min or the max
        selected = next;
        draw();
        if (typeof o.onChange === "function") o.onChange(selected.slice());
      });
      grid.appendChild(card);
      return { genre, card };
    });

    function draw() {
      counter.textContent = counterText(selected, max);
      cards.forEach(({ genre, card }) => {
        const on = selected.includes(genre);
        card.setAttribute("aria-pressed", String(on));
        card.setAttribute("aria-disabled", String(on ? selected.length <= min : selected.length >= max));
      });
    }

    draw();
    box.append(counter, grid);
    return box;
  }

  const api = { ICONS, toggleGenre, counterText, render };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.DiscoGenresPicker = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
