/*
 * Edit your card and Edit favourite genres, as two forms that can sit anywhere (01_DESIGN.md §12).
 * Extracted from films.js so that the 2D dialogs (films.html) and the papers on the desk of the 3D
 * counter (js/street3d.js) are the same code: same fields, same checks, same messages.
 *
 *   DiscoCardEditor.createCardForm({ member, mode, taste, preview, titleId, onPreview, onSaved, onCancel })
 *       -> { element, focus() }
 *       member    the member (display_name, username, card_style, avatar)
 *       mode      "dark" | "light" (the swatches of the rooms)
 *       taste()   the "Taste" line of the card (optional)
 *       preview   false: no card inside the form (the 3D desk shows the big card by itself)
 *       onPreview(form)   every change of the form: { display_name, card_style, avatar } (the 3D shop changes room live)
 *       onSaved(member)   after the card was saved (DiscoStore.updateCard; the chip and the room follow by themselves)
 *       onCancel()        Cancel, or Save with nothing changed
 *       mount(container)  not needed: append element yourself
 *   DiscoCardEditor.createGenresForm({ member, apiBase, titleId, onSaved, onCancel })
 *       -> { element, load() }   load() fetches GET /genres and draws the picker (call it when it is shown)
 *
 * Pure helpers (also used by the tests):
 *   changesFrom(form, member, shownRoom)   what to send to PUT /me/card ({} when nothing changed)
 *   previewMember(member, form, taste)     the member as the preview card shows them while editing
 *   genresValid(picked)                    1 to 5 genres
 *
 * Works in the browser as window.DiscoCardEditor (needs js/store.js, js/card.js, js/avatar-picker.js,
 * js/genres-picker.js, js/counter.js, js/profile.js and js/logic.js) and in Node for the pure helpers.
 */
(function (root) {
  "use strict";

  const GENRES_MIN = 1;
  const GENRES_MAX = 5;

  /**
   * The changes to send: only the fields that differ. shownRoom is the room the form started with (a room
   * that is not ready is shown as Walnut; it only changes if another one is picked).
   */
  function changesFrom(form, member, shownRoom) {
    const changes = {};
    const f = form || {};
    const m = member || {};
    if (f.display_name !== m.display_name) changes.display_name = f.display_name;
    if (f.card_style !== shownRoom) changes.card_style = f.card_style;
    if (f.avatar !== m.avatar) changes.avatar = f.avatar;
    return changes;
  }

  /** The member with the choices of the form, for the preview card (an empty name shows the username). */
  function previewMember(member, form, taste) {
    const f = form || {};
    return Object.assign({}, member, taste ? { taste } : {}, f, { display_name: f.display_name || (member && member.username) });
  }

  function genresValid(picked) {
    const n = Array.isArray(picked) ? picked.length : 0;
    return n >= GENRES_MIN && n <= GENRES_MAX;
  }

  const pure = { GENRES_MIN, GENRES_MAX, changesFrom, previewMember, genresValid };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = pure;
    return;
  }

  // ---------- DOM (browser only) ----------

  const Store = root.DiscoStore;
  const Card = root.DiscoCard;
  const Pickers = root.DiscoAvatarPicker;
  const Genres = root.DiscoGenresPicker;
  const Counter = root.DiscoCounter;
  const Messages = root.RecsysProfile;
  const L = root.RecsysLogic;
  let uid = 0;
  let genresCache = null; // GET /genres, kept while the page is open

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function errorLine(name) {
    const p = el("p", "field__error");
    p.dataset.errorFor = name;
    p.hidden = true;
    return p;
  }

  function createCardForm(options) {
    const o = options || {};
    const member = o.member;
    const id = `card-editor-${++uid}`;
    const form = el("form", "dialog__body card-editor");
    form.noValidate = true;

    const title = el("h2", "dialog__title", "Edit your card");
    if (o.titleId) title.id = o.titleId;
    form.appendChild(title);

    const preview = el("div", "card-preview");
    if (o.preview !== false) form.appendChild(preview);

    const nameField = el("div", "field");
    const nameLabel = el("label", "", "Name on card (optional, up to 20)");
    nameLabel.htmlFor = `${id}-name`;
    const name = el("input");
    name.id = `${id}-name`;
    name.name = "display_name";
    name.type = "text";
    name.maxLength = 20;
    name.autocomplete = "nickname";
    name.value = member.display_name || "";
    nameField.append(nameLabel, name, errorLine("display_name"));
    form.appendChild(nameField);

    const user = el("p", "dialog__username", "Username: ");
    user.append(el("span", "tech", member.username || ""), " ", el("span", "hint", "(cannot be changed)"));
    form.appendChild(user);

    const roomSet = el("fieldset", "dialog__choice");
    roomSet.appendChild(el("legend", "", "Room"));
    const rooms = el("div", "room-options");
    roomSet.append(rooms, errorLine("card_style"));
    form.appendChild(roomSet);

    const avatarSet = el("fieldset", "dialog__choice");
    avatarSet.appendChild(el("legend", "", "Avatar"));
    const avatars = el("div", "avatar-options");
    avatarSet.append(avatars, errorLine("avatar"));
    form.appendChild(avatarSet);

    const formError = errorLine("form");
    formError.setAttribute("role", "alert");
    form.appendChild(formError);

    const actions = el("div", "dialog__actions");
    const cancel = el("button", "button button--secondary", "Cancel");
    cancel.type = "button";
    const save = el("button", "button button--primary", "Save");
    save.type = "submit";
    actions.append(cancel, save);
    form.appendChild(actions);

    Pickers.renderRooms(rooms, { selected: member.card_style, mode: o.mode });
    Pickers.render(avatars, { selected: member.avatar });

    const checked = (field) => {
      const input = form.querySelector(`input[name="${field}"]:checked`);
      return input ? input.value : "";
    };
    // A room that is not ready yet is shown as Walnut; it only changes if another one is picked.
    const shownRoom = checked("card_style");
    const read = () => ({ display_name: name.value.trim(), card_style: checked("card_style"), avatar: checked("avatar") });

    function showErrors(errors) {
      form.querySelectorAll("[data-error-for]").forEach((p) => {
        p.textContent = errors[p.dataset.errorFor] || "";
        p.hidden = !p.textContent;
      });
    }

    function update() {
      const now = read();
      if (o.preview !== false) {
        preview.textContent = "";
        preview.appendChild(Card.render(previewMember(member, now, typeof o.taste === "function" ? o.taste() : null)));
      }
      if (typeof o.onPreview === "function") o.onPreview(now);
    }

    form.addEventListener("input", update);
    form.addEventListener("change", update);
    cancel.addEventListener("click", () => o.onCancel && o.onCancel());
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const changes = changesFrom(read(), member, shownRoom);
      if (!Object.keys(changes).length) {
        if (o.onCancel) o.onCancel();
        return;
      }
      showErrors({});
      save.disabled = true;
      try {
        // The card, the header chip and the room follow by themselves (Store.onChange).
        const saved = await Store.updateCard(changes);
        if (o.onSaved) o.onSaved(saved);
      } catch (e) {
        const missing = e && (e.status === 404 || e.status === 405);
        showErrors(missing ? { form: "Coming soon" } : Counter.fieldErrorsFrom(e, "signup"));
        save.disabled = false;
      }
    });

    update();
    return { element: form, focus: () => name.focus({ preventScroll: true }), read };
  }

  function createGenresForm(options) {
    const o = options || {};
    const member = o.member;
    const box = el("div", "dialog__body genres-editor");
    const title = el("h2", "dialog__title", "Favourite genres");
    if (o.titleId) title.id = o.titleId;
    const hint = el("p", "hint", `Choose ${GENRES_MIN} to ${GENRES_MAX} genres you like most.`);
    const holder = el("div");
    const error = el("p", "field__error");
    error.setAttribute("role", "alert");
    error.hidden = true;
    const actions = el("div", "dialog__actions");
    const cancel = el("button", "button button--secondary", "Cancel");
    cancel.type = "button";
    const save = el("button", "button button--primary", "Save genres");
    save.type = "button";
    save.disabled = true;
    actions.append(cancel, save);
    box.append(title, hint, holder, error, actions);

    let picked = (member.favourite_genres || []).slice();
    const showError = (text) => {
      error.textContent = text || "";
      error.hidden = !text;
    };

    async function load() {
      showError("");
      holder.textContent = "";
      save.disabled = true;
      try {
        if (!genresCache) {
          const base = (o.apiBase || "").replace(/\/$/, "");
          const res = await fetch(`${base}/genres`, { headers: { Accept: "application/json" } });
          if (!res.ok) throw new Error(`/genres answered ${res.status}`);
          genresCache = L.filterableGenres((await res.json()).genres || []);
        }
      } catch (e) {
        showError("Be kind, rewind. The shop is closed for a moment.");
        return;
      }
      picked = (member.favourite_genres || []).slice();
      holder.appendChild(
        Genres.render({
          genres: genresCache,
          selected: picked,
          onChange: (selected) => {
            picked = selected;
            save.disabled = !genresValid(picked);
          },
        })
      );
      save.disabled = !genresValid(picked);
    }

    cancel.addEventListener("click", () => o.onCancel && o.onCancel());
    save.addEventListener("click", async () => {
      showError("");
      save.disabled = true;
      try {
        const saved = await Store.setGenres(picked);
        if (o.onSaved) o.onSaved(saved);
      } catch (e) {
        showError(Messages.profileErrorMessage(e && e.status, e && e.detail));
        save.disabled = !genresValid(picked);
      }
    });

    return { element: box, load };
  }

  root.DiscoCardEditor = Object.assign({ createCardForm, createGenresForm }, pure);
})(typeof window !== "undefined" ? window : globalThis);
