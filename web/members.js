/*
 * The counter of Videoclub Disco Loco (members.html, 01_DESIGN.md §7).
 * It replaces Dídac's temporary sign-in panel of index.html (#189).
 *
 * Everything goes through js/store.js (DiscoStore):
 *   demoMembers()        the 6 team cards, fanned out
 *   signInDemo(id)       click / Enter on a card
 *   signIn({…})          the Sign in form
 *   signUp({…})          the Become a member application form
 *   signOut()            before signing in as somebody else (a demo session is
 *                        reset by the API when it ends)
 *   current(), mode      who is here now; "mock" shows the demo-mode note
 * After a sign in the page goes to the shelf and leaves the toast
 * "Welcome back, <name>" (DiscoShell.flash). After a sign up the card prints
 * (DiscoCard.print) and Start your card goes on (onboarding when it exists,
 * the shelf until then).
 *
 * The pure helpers (form rules, fan layout, texts) are in js/counter.js.
 */
(function () {
  "use strict";

  const Store = window.DiscoStore;
  const Card = window.DiscoCard;
  const Counter = window.DiscoCounter;
  const Member = window.DiscoMember;
  const Rooms = window.DiscoRooms;
  const States = window.DiscoStates;
  const Shell = window.DiscoShell;
  const config = window.DiscoConfig || {};
  const pages = config.pages || {};
  const search = window.location.search;

  const els = {
    fan: document.getElementById("counter-fan"),
    caption: document.getElementById("fan-caption"),
    fanState: document.getElementById("fan-state"),
    signedIn: document.getElementById("counter-signed-in"),
    signinForm: document.getElementById("signin-form"),
    joinForm: document.getElementById("join-form"),
    joinDesk: document.getElementById("join-desk"),
    demoNote: document.getElementById("demo-mode-note"),
    rooms: document.getElementById("room-options"),
    avatars: document.getElementById("avatar-options"),
    preview: document.getElementById("card-preview"),
    printStage: document.getElementById("print-stage"),
    printStatus: document.getElementById("print-status"),
    printCard: document.getElementById("print-card"),
    startCard: document.getElementById("start-card"),
  };

  let busy = false;

  // ---------- small helpers ----------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  const hrefTo = (page) => Counter.carryParams(page, search);
  const go = (page) => window.location.assign(hrefTo(page));

  function pageMode() {
    return document.documentElement.getAttribute("data-mode") === "light" ? "light" : "dark";
  }

  /** While a request runs, every button that signs somebody in waits. */
  function setBusy(on) {
    busy = on;
    document
      .querySelectorAll(".counter-fan__pick, #signin-submit, #join-submit")
      .forEach((button) => {
        button.disabled = on;
      });
    document.querySelector(".counter-page").setAttribute("aria-busy", on ? "true" : "false");
  }

  /** Before signing in as somebody else, the current member signs out (the API resets a demo session). */
  async function leaveCurrent() {
    if (!Store.current()) return;
    try {
      await Store.signOut();
    } catch (e) {
      /* the store clears the session anyway */
    }
  }

  function welcomeAndGo(member) {
    Shell.flash(Counter.welcomeText(member));
    go("shelf.html");
  }

  // ---------- field errors ----------

  function inputOf(errorEl) {
    return errorEl.parentElement ? errorEl.parentElement.querySelector("input:not([type=radio])") : null;
  }

  /** Shows { field: message } next to each field; the first field with an error gets the focus. */
  function showErrors(form, errors) {
    let first = null;
    form.querySelectorAll("[data-error-for]").forEach((p) => {
      const message = errors[p.dataset.errorFor] || "";
      p.textContent = message;
      p.hidden = !message;
      const input = inputOf(p);
      if (input) {
        if (message) input.setAttribute("aria-invalid", "true");
        else input.removeAttribute("aria-invalid");
        if (message && !first) first = input;
      }
    });
    if (first) first.focus();
  }

  // Typing in a field clears its own error.
  function clearErrorOnInput(form) {
    form.addEventListener("input", (event) => {
      const name = event.target && event.target.name;
      if (!name) return;
      const p = form.querySelector(`[data-error-for="${name}"]`);
      if (p && !p.hidden) {
        p.hidden = true;
        p.textContent = "";
        event.target.removeAttribute("aria-invalid");
      }
    });
  }

  // ---------- who is here ----------

  function renderSignedIn(member) {
    els.signedIn.textContent = "";
    els.signedIn.hidden = !member;
    if (!member) return;
    const shelf = el("a", "", "go to your shelf");
    shelf.href = hrefTo("shelf.html");
    els.signedIn.append(
      `Signed in as ${Member.displayNameOf(member)}. Pick another card to switch member, or `,
      shelf,
      "."
    );
  }

  // ---------- the team cards ----------

  function cardLabel(member) {
    const parts = [`Sign in as ${member.display_name}`];
    const details = [];
    if (member.member_no) details.push(`No. ${member.member_no}`);
    details.push(`${Rooms.displayName(member.card_style)} room`);
    parts.push(details.join(", "));
    if (member.tagline) parts.push(member.tagline);
    return parts.join(". ");
  }

  function setCaption(member) {
    els.caption.textContent = member
      ? `${member.display_name}${member.tagline ? ` — ${member.tagline}` : ""}`
      : "";
  }

  function renderFan(members) {
    els.fan.textContent = "";
    const layout = Counter.fanLayout(members.length);
    members.forEach((member, i) => {
      const spot = layout[i];
      const item = el("li", "counter-fan__item");
      item.style.setProperty("--r", `${spot.rotate}deg`);
      item.style.setProperty("--x", `${spot.x}%`);
      item.style.setProperty("--y", `${spot.y}px`);
      item.style.setProperty("--z", String(i + 1));

      // The card is the picture; the button on top of it is what you press.
      const card = Card.render(Object.assign({ username: member.demo_id }, member));
      card.setAttribute("aria-hidden", "true");

      const pick = el("button", "counter-fan__pick");
      pick.type = "button";
      pick.dataset.demoId = member.demo_id;
      pick.setAttribute("aria-label", cardLabel(member));
      pick.addEventListener("click", () => signInDemo(member));
      pick.addEventListener("focus", () => setCaption(member));
      pick.addEventListener("mouseenter", () => setCaption(member));

      item.append(card, pick);
      els.fan.appendChild(item);
    });
  }

  async function loadTeam() {
    States.loading(els.fanState);
    try {
      const members = await Store.demoMembers();
      if (!members.length) {
        States.empty(els.fanState, {
          title: "The team is out for lunch",
          hint: "Sign in or become a member below.",
        });
        return;
      }
      States.clear(els.fanState);
      renderFan(members);
      if (busy) setBusy(true);
    } catch (e) {
      States.error(els.fanState, { onRetry: loadTeam });
    }
  }

  function showFanMessage(text) {
    States.clear(els.fanState);
    els.fanState.hidden = false;
    els.fanState.appendChild(el("p", "field__error counter-fan__error", text));
  }

  async function signInDemo(member) {
    if (busy) return;
    setBusy(true);
    els.caption.textContent = `Opening the door for ${member.display_name}…`;
    try {
      await leaveCurrent();
      welcomeAndGo(await Store.signInDemo(member.demo_id));
    } catch (e) {
      setBusy(false);
      setCaption(null);
      showFanMessage((e && e.detail) || "That card did not work. Please try again.");
    }
  }

  // ---------- sign in ----------

  async function onSignIn(event) {
    event.preventDefault();
    if (busy) return;
    const form = els.signinForm;
    const username = form.elements.username.value.trim();
    const password = form.elements.password.value;
    const errors = {};
    if (!username) errors.username = Counter.MESSAGES.noUsername;
    if (!password) errors.password = Counter.MESSAGES.noPassword;
    showErrors(form, errors);
    if (Object.keys(errors).length) return;

    setBusy(true);
    try {
      await leaveCurrent();
      welcomeAndGo(await Store.signIn({ username, password }));
    } catch (e) {
      setBusy(false);
      showErrors(form, Counter.fieldErrorsFrom(e, "signin"));
    }
  }

  // ---------- become a member ----------

  function checked(name) {
    const input = els.joinForm.querySelector(`input[name="${name}"]:checked`);
    return input ? input.value : "";
  }

  function application() {
    const f = els.joinForm.elements;
    return {
      display_name: f.display_name.value,
      username: f.username.value,
      password: f.password.value,
      password2: f.password2.value,
      card_style: checked("card_style") || Member.DEFAULT_ROOM,
      avatar: checked("avatar") || Member.DEFAULT_AVATAR,
    };
  }

  function buildRooms() {
    els.rooms.textContent = "";
    Rooms.list().forEach((room, i) => {
      const label = el("label", "room-option");
      const input = el("input");
      input.type = "radio";
      input.name = "card_style";
      input.value = room.id;
      input.checked = i === 0;
      const swatch = el("span", "room-option__swatch");
      swatch.setAttribute("aria-hidden", "true");
      swatch.setAttribute("data-room", room.id);
      swatch.setAttribute("data-mode", pageMode());
      label.append(input, swatch, el("span", "room-option__name", room.name));
      els.rooms.appendChild(label);
    });
  }

  function buildAvatars() {
    els.avatars.textContent = "";
    Member.AVATARS.forEach((id) => {
      const label = el("label", "avatar-option");
      const input = el("input");
      input.type = "radio";
      input.name = "avatar";
      input.value = id;
      input.checked = id === Member.DEFAULT_AVATAR;
      input.setAttribute("aria-label", Counter.avatarLabel(id));
      const img = el("img", "avatar-option__img");
      img.src = `img/avatars/${id}.svg`;
      img.alt = "";
      img.width = 52;
      img.height = 52;
      label.append(input, img);
      els.avatars.appendChild(label);
    });
  }

  function updatePreview() {
    const form = application();
    const name = form.display_name.trim() || form.username.trim() || "Your name";
    const card = Card.render({
      display_name: name.slice(0, Counter.NAME_MAX),
      card_style: form.card_style,
      avatar: form.avatar,
      member_no: null,
      since: Member.sinceOf(new Date()),
    });
    els.preview.textContent = "";
    els.preview.appendChild(card);
  }

  async function showPrint(member) {
    els.joinDesk.hidden = true;
    els.printStage.hidden = false;
    els.printStatus.textContent = "Printing your card…";
    els.printCard.textContent = "";
    const card = Card.render(member);
    els.printCard.appendChild(card);
    els.printStage.scrollIntoView({ block: "nearest" });
    await Card.print(card);
    els.printStatus.textContent = `Welcome to the club, ${Member.displayNameOf(member)}. Here is your card.`;
    els.startCard.href = hrefTo(pages.onboarding ? "onboarding.html" : "shelf.html");
    els.startCard.hidden = false;
    els.startCard.focus();
  }

  async function onJoin(event) {
    event.preventDefault();
    if (busy) return;
    const form = application();
    const errors = Counter.validateApplication(form);
    showErrors(els.joinForm, errors);
    if (Object.keys(errors).length) return;

    setBusy(true);
    let member;
    try {
      await leaveCurrent();
      member = await Store.signUp({
        username: form.username.trim(),
        password: form.password,
        display_name: form.display_name.trim() || null,
        card_style: form.card_style,
        avatar: form.avatar,
      });
    } catch (e) {
      setBusy(false);
      showErrors(els.joinForm, Counter.fieldErrorsFrom(e, "signup"));
      return;
    }
    setBusy(false);
    await showPrint(member);
  }

  // ---------- start ----------

  els.demoNote.hidden = Store.mode !== "mock";
  renderSignedIn(Store.current());
  Store.onChange(renderSignedIn);

  els.fan.addEventListener("mouseleave", () => {
    if (!busy) setCaption(null);
  });

  buildRooms();
  buildAvatars();
  updatePreview();
  els.joinForm.addEventListener("input", updatePreview);
  els.joinForm.addEventListener("change", updatePreview);
  clearErrorOnInput(els.joinForm);
  clearErrorOnInput(els.signinForm);
  els.joinForm.addEventListener("submit", onJoin);
  els.signinForm.addEventListener("submit", onSignIn);

  // The room swatches follow dark / light.
  document.addEventListener("disco:theme", (event) => {
    const mode = event.detail && event.detail.mode;
    if (mode !== "dark" && mode !== "light") return;
    els.rooms.querySelectorAll(".room-option__swatch").forEach((s) => s.setAttribute("data-mode", mode));
  });

  // members.html#sign-in and #join (header, entry): start typing there
  // (also when the header link is pressed on this page).
  function focusFromHash() {
    const id = { "#sign-in": "signin-username", "#join": "join-name" }[window.location.hash];
    const field = id && document.getElementById(id);
    if (field && !field.closest("[hidden]")) field.focus();
  }
  focusFromHash();
  window.addEventListener("hashchange", focusFromHash);

  loadTeam();
})();
