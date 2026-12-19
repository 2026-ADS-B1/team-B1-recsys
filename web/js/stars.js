/*
 * "Your rating" stars of Videoclub Disco Loco (01_DESIGN.md §9, US6.15 #199; PR08 reuses it).
 * The single place that draws rating stars.
 *
 *   DiscoStars.render(slot, movie, options)
 *     movie    { movie_id, title, my_rating? }   my_rating: the member's rating or null
 *     options  canRate     true for a member; a guest sees dimmed stars, "Members only"
 *                          and a link to become a member
 *              markRated() called after a rating is saved or removed (the shelf
 *                          restocks when the overlay closes)
 *              onChange(value)  the new rating (or null) after it is saved
 *              compact      smaller stars and no "Your rating" line (the onboarding posters)
 *              quiet        no toast after saving (the page says it its own way)
 *              seenButton   true adds "I've seen it" (members only). It saves nothing:
 *                           it focuses the stars and asks for a rating
 *
 * Member: a half-star slider from 0.5 to 5 (role="slider"). Hover shows the value
 * under the pointer, a click saves it. Keys: ← → ↑ ↓ change it, Home / End, Enter
 * saves. "Remove", Delete or Backspace delete the rating. Saving goes through DiscoStore.rate / unrate
 * (PUT / DELETE /me/ratings/{id}); the toast says "Rated ★4 — it leaves your shelf".
 *
 * Browser only: window.DiscoStars (needs js/case-logic.js; js/store.js and
 * js/shell.js for saving and the toast). The pure helpers are in js/case-logic.js.
 */
(function (root) {
  "use strict";

  const C = root.DiscoCaseLogic;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null && text !== "") node.textContent = text;
    return node;
  }

  function toast(text) {
    if (root.DiscoShell && typeof root.DiscoShell.toast === "function") root.DiscoShell.toast(text);
  }

  function renderGuest(slot) {
    const box = el("div", "stars stars--guest");
    const icons = el("span", "stars__icons", "★★★★★");
    icons.setAttribute("aria-hidden", "true");
    const text = el("p", "stars__text", "Members only");
    const join = el("a", "stars__join", "Become a member");
    join.href = "members.html#join";
    box.append(icons, text, join);
    slot.appendChild(box);
  }

  function renderMember(slot, movie, options) {
    let current = Number.isFinite(movie.my_rating) ? movie.my_rating : null;
    let pending = current;
    let busy = false;

    const box = el("div", options.compact ? "stars stars--compact" : "stars");
    const label = el("p", "stars__label", "Your rating");
    label.id = `stars-label-${movie.movie_id}`;
    const row = el("div", "stars__row");

    const control = el("div", "stars__control");
    control.tabIndex = 0;
    control.setAttribute("role", "slider");
    control.setAttribute("aria-labelledby", label.id);
    control.setAttribute("aria-valuemin", "0.5");
    control.setAttribute("aria-valuemax", "5");
    const stars = [0, 1, 2, 3, 4].map(() => {
      const star = el("span", "stars__star");
      star.setAttribute("aria-hidden", "true");
      const fill = el("span", "stars__fill");
      fill.appendChild(el("span", "stars__glyph", "★"));
      star.appendChild(fill);
      control.appendChild(star);
      return star;
    });

    const value = el("span", "stars__value");
    const remove = el("button", "button--link stars__remove", "Remove");
    remove.type = "button";
    const note = el("p", "stars__note");
    note.setAttribute("aria-live", "polite");

    row.append(control, value, remove);
    let seen = null;
    if (options.seenButton) {
      seen = el("button", "button button--ghost button--sm stars__seen");
      seen.type = "button";
      seen.addEventListener("click", () => {
        control.focus({ preventScroll: true });
        note.textContent = current === null ? C.SEEN_HINT : "";
      });
      row.appendChild(seen);
    }
    box.append(label, row, note);
    slot.appendChild(box);

    function draw(shown) {
      stars.forEach((star, i) => (star.dataset.fill = C.starFill(shown, i)));
      control.setAttribute("aria-valuenow", String(Number.isFinite(pending) ? pending : 0));
      control.setAttribute(
        "aria-valuetext",
        Number.isFinite(pending) ? `${C.starText(pending)}${pending === current ? "" : ", press Enter to save"}` : "Not rated"
      );
      value.textContent = C.valueText(shown);
      remove.hidden = current === null;
      if (seen) seen.textContent = C.seenText(current);
    }

    async function save(next) {
      if (busy || !root.DiscoStore) return;
      busy = true;
      note.textContent = "Saving…";
      try {
        if (next === null) await root.DiscoStore.unrate(movie.movie_id);
        else await root.DiscoStore.rate(movie.movie_id, next, movie);
        current = next;
        pending = next;
        note.textContent = "";
        if (typeof options.markRated === "function") options.markRated();
        if (typeof options.onChange === "function") options.onChange(next);
        if (!options.quiet) toast(next === null ? "Rating removed" : C.ratedToast(next));
      } catch (e) {
        pending = current;
        note.textContent = "Your rating could not be saved. Try again.";
      } finally {
        busy = false;
        draw(pending);
      }
    }

    function pointerValue(event) {
      const rect = control.getBoundingClientRect();
      if (!rect.width) return null;
      const x = (event.clientX - rect.left) / (rect.width / 5);
      return C.ratingFromPointer(Math.floor(x), x - Math.floor(x));
    }

    control.addEventListener("pointermove", (event) => {
      const v = pointerValue(event);
      if (v !== null) draw(v);
    });
    control.addEventListener("pointerleave", () => draw(pending));
    control.addEventListener("click", (event) => {
      const v = pointerValue(event);
      if (v === null) return;
      pending = v;
      save(v);
    });
    control.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        if (Number.isFinite(pending) && pending !== current) save(pending);
        return;
      }
      const next = C.stepRating(pending, event.key);
      if (next === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      if (next === null && current !== null) {
        save(null); // the same as Remove
        return;
      }
      pending = next;
      draw(pending);
    });
    control.addEventListener("blur", () => {
      if (!busy && pending !== current) {
        pending = current; // not saved: back to the saved value
        draw(pending);
      }
    });
    remove.addEventListener("click", () => save(null));

    draw(pending);
  }

  /** Draws the stars of `movie` in `slot` (emptied first). */
  function render(slot, movie, options) {
    const o = options || {};
    slot.textContent = "";
    slot.hidden = false;
    if (!o.canRate) renderGuest(slot);
    else renderMember(slot, movie || {}, o);
  }

  root.DiscoStars = { render };
})(window);
