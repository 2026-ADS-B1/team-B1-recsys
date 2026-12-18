/*
 * Shared header, footer and toasts of Videoclub Disco Loco (01_DESIGN.md §6).
 *
 * A page has two empty placeholders and loads this script after them:
 *   <header id="site-header" class="site-header" data-active="catalogue"></header>
 *   <footer id="site-footer" class="site-footer"></footer>
 * The script builds the header and the footer by itself when it loads, so they
 * never depend on the page script. data-active: "shelf" | "catalogue" | "films",
 * or nothing. DiscoShell.mount({ active }) builds them again (e.g. another page).
 *
 * Also:
 *   DiscoShell.setModel(data)  footer text "Model: <model_name> v<model_version>"
 *                              (pages that get an answer of POST /recommend).
 *   DiscoShell.toast(text)     short message at the bottom centre for 3 seconds;
 *                              at most 2 at a time (the oldest goes first).
 *   DiscoShell.flash(text)     a toast for the next page (sessionStorage
 *                              "disco.flash"): the counter says "Welcome back,
 *                              <name>" on the shelf this way. mount() shows it.
 *
 * Below 640 px the header shows only the logo and a Menu button, which opens a
 * bottom sheet (js/sheet.js) with the links, the theme button and the member area.
 *
 * The theme button (sun / moon) switches dark and light with DiscoTheme; it is
 * hidden on pages that do not load js/theme.js.
 *
 * Member chip (js/store.js): a signed-in member sees their mini avatar and name;
 * the chip opens a small menu: Your films, Edit your card, Switch member, Sign
 * out. Links to pages that do not exist yet stay hidden (config.pages). A guest
 * sees Sign in and Become a member instead (both go to the counter, members.html;
 * also in the mobile Menu sheet). The chip follows DiscoStore.onChange (sign in /
 * out, card changes).
 *
 * Speaker button (js/music.js): off by default, aria-pressed, label "Music on/off"; it is also in the
 * mobile Menu sheet. The footer says "Music generated in your browser" (or the credits of a music file).
 *
 * Works in the browser as window.DiscoShell (needs js/config.js first,
 * js/rooms.js + js/theme.js for the theme button, and js/member.js +
 * js/store.js for the member chip). The pure helpers (navItems, logoHref,
 * activeFrom, modelLabel, memberMenuItems, guestActions, chipOf, takeFlash) are
 * also exported for the Node tests.
 */
(function (root) {
  "use strict";

  const TOAST_MS = 3000;
  const TOAST_MAX = 2;
  const GITHUB_URL = "https://github.com/2026-ADS-B1/team-B1-recsys";
  const NAV_IDS = ["shelf", "catalogue", "films"];
  const FLASH_KEY = "disco.flash";

  const Member =
    typeof module !== "undefined" && module.exports ? require("./member.js") : root.DiscoMember;

  /** The active header link from the data-active value of the placeholder (null if none or unknown). */
  function activeFrom(value) {
    const id = String(value || "").trim().toLowerCase();
    return NAV_IDS.includes(id) ? id : null;
  }

  /**
   * Links of the header, in order. A link is hidden while its page does not exist
   * (config.pages). active: id of the link of the current page, or null.
   */
  function navItems(config, active) {
    const pages = (config && config.pages) || {};
    return [
      { id: "shelf", label: "Your shelf", href: "shelf.html", hidden: !pages.shelf },
      { id: "catalogue", label: "Catalogue", href: "catalogue.html", hidden: false },
      { id: "films", label: "Your films", href: "films.html", hidden: !pages.films },
    ].map((item) => ({ ...item, active: item.id === active }));
  }

  /**
   * Items of the member menu, in order. Links to pages that do not exist yet are
   * hidden (config.pages); Sign out is a button (action "signout").
   */
  function memberMenuItems(config) {
    const pages = (config && config.pages) || {};
    return [
      { id: "films", label: "Your films", href: "films.html", hidden: !pages.films },
      { id: "card", label: "Edit your card", href: "films.html#edit-card", hidden: !pages.films },
      { id: "switch", label: "Switch member", href: "members.html", hidden: !pages.members },
      { id: "signout", label: "Sign out", action: "signout", hidden: false },
    ];
  }

  /**
   * What a guest sees instead of the member chip: Sign in and Become a member,
   * both at the counter. Hidden while the counter page does not exist.
   */
  function guestActions(config) {
    const hidden = !(config && config.pages && config.pages.members);
    return [
      { id: "signin", label: "Sign in", href: "members.html#sign-in", hidden },
      { id: "join", label: "Become a member", href: "members.html#join", hidden },
    ];
  }

  /**
   * The toast left by the previous page, or "" if none. It is removed, so it
   * shows only once. Storage errors (private mode) give "".
   */
  function takeFlash(storage) {
    if (!storage) return "";
    try {
      const text = storage.getItem(FLASH_KEY) || "";
      storage.removeItem(FLASH_KEY);
      return String(text);
    } catch (e) {
      return "";
    }
  }

  /** What the chip shows: { name, avatar } of a member, or null for a guest. */
  function chipOf(member) {
    if (!member) return null;
    return {
      name: Member.displayNameOf(member) || "Member",
      avatar: Member.cleanAvatar(member.avatar),
    };
  }

  /** Where the logo goes: the shelf when it exists, the current home page until then. */
  function logoHref(config) {
    return config && config.pages && config.pages.shelf ? "shelf.html" : "index.html";
  }

  /** The toasts to remove so that a new one fits: the oldest ones, keeping max - 1. */
  function toastsToDrop(shown, max) {
    const keep = Math.max(0, max - 1);
    return shown.slice(0, Math.max(0, shown.length - keep));
  }

  /**
   * What the 2D / 3D button shows, for the view you are in now ("3d" | "2d"): it names the other
   * view, like the sun / moon button. { target, text, label }.
   */
  function viewButtonInfo(mode) {
    return mode === "3d"
      ? { target: "2d", text: "2D", label: "Switch to the 2D pages" }
      : { target: "3d", text: "3D", label: "Switch to the 3D shop" };
  }

  /**
   * What the speaker button shows. It always reads "Music on/off" for screen readers; aria-pressed says which.
   * pulsing: the browser blocked the sound and a click is needed (the icon gently pulses).
   */
  function musicButtonInfo(on, blocked) {
    return {
      label: "Music on/off",
      pressed: Boolean(on),
      pulsing: Boolean(on && blocked),
      title: on && !blocked ? "Turn the music off" : "Turn the music on",
      text: on && !blocked ? "Music: on" : on ? "Music: tap to start" : "Music: off",
    };
  }

  /** Footer text for the model in use, e.g. "Model: recommender v3" ("" if unknown). */
  function modelLabel(data) {
    if (!data || !data.model_name) return "";
    const version = data.model_version ? ` v${data.model_version}` : "";
    return `Model: ${data.model_name}${version}`;
  }

  // ---------- DOM (browser only) ----------

  let modelEl = null;
  let musicEl = null;
  let toastRegion = null;
  let themeListening = false;

  // Static icons (trusted markup written here). The button shows where a click goes:
  // a sun in dark mode (go light), a moon in light mode (go dark).
  const SUN_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false">' +
    '<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  const MOON_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></svg>';
  const SPEAKER_ON_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>';
  const SPEAKER_OFF_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>';
  const MENU_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false">' +
    '<path d="M4 7h16M4 12h16M4 17h16"/></svg>';

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function externalLink(href, text) {
    const link = el("a", "", text);
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener";
    return link;
  }

  function buildHeader(header, config, active) {
    header.textContent = "";
    const inner = el("div", "site-header__inner container");

    const logo = el("a", "site-logo", "Videoclub Disco Loco");
    logo.href = logoHref(config);

    const nav = el("nav", "site-nav");
    nav.setAttribute("aria-label", "Main");
    navItems(config, active).forEach((item) => {
      const link = el("a", "site-nav__link", item.label);
      link.href = item.href;
      link.dataset.nav = item.id;
      link.hidden = item.hidden;
      if (item.active) {
        link.classList.add("site-nav__link--active");
        link.setAttribute("aria-current", "page");
      }
      nav.appendChild(link);
    });

    const tools = el("div", "site-header__tools");

    // Member chip (filled by renderChip, also after every change of the member).
    const chip = el("div", "member-chip");
    chip.id = "member-chip";
    chip.hidden = true;

    // Theme button (DiscoTheme). Hidden when the page does not load js/theme.js.
    const theme = el("button", "icon-button");
    theme.type = "button";
    theme.id = "theme-button";
    theme.dataset.themeButton = "icon";
    theme.hidden = !root.DiscoTheme;
    if (root.DiscoTheme) {
      theme.addEventListener("click", () => root.DiscoTheme.toggleMode());
      updateThemeButton(theme, root.DiscoTheme.getMode());
    }

    // Guests: Sign in and Become a member (renderChip shows or hides them).
    const guest = el("div", "site-header__guest");
    guest.id = "guest-actions";
    guestActions(config).forEach((item) => {
      const link = el(
        "a",
        item.id === "join" ? "button button--primary site-header__join" : "site-header__signin",
        item.label
      );
      link.href = item.href;
      link.dataset.guest = item.id;
      guest.appendChild(link);
    });
    guest.hidden = true;

    // 2D / 3D switch (DiscoView): shown only where the browser can do 3D.
    const view = el("button", "icon-button view-button");
    view.type = "button";
    view.id = "view-button";
    view.dataset.viewButton = "icon";
    view.hidden = !(root.DiscoView && root.DiscoView.available());
    if (!view.hidden) {
      view.addEventListener("click", () => root.DiscoView.toggle());
      updateViewButton(view, root.DiscoView.mode());
    }

    // Speaker (DiscoMusic): off by default. Hidden when the music flag is off or the browser has no Web Audio.
    const music = el("button", "icon-button music-button");
    music.type = "button";
    music.id = "music-button";
    music.dataset.musicButton = "icon";
    music.hidden = !musicAvailable();
    if (!music.hidden) {
      music.addEventListener("click", () => root.DiscoMusic.toggle());
      updateMusicButton(music);
    }

    tools.append(chip, view, music, theme, guest);

    // Mobile (< 640 px): the links and tools move into a bottom sheet.
    const menu = el("button", "icon-button site-header__menu");
    menu.type = "button";
    menu.id = "menu-button";
    menu.innerHTML = MENU_ICON;
    menu.setAttribute("aria-label", "Open the menu");
    menu.setAttribute("aria-haspopup", "dialog");
    menu.setAttribute("aria-expanded", "false");
    menu.hidden = !root.DiscoSheet;
    menu.addEventListener("click", () => openMenu(menu, config, active));

    inner.append(logo, nav, tools, menu);
    header.appendChild(inner);
    renderChip(config, currentMember());
  }

  // ---------- member chip ----------

  let chipConfig = {};
  let closeOpenMenu = null;

  function currentMember() {
    return root.DiscoStore ? root.DiscoStore.current() : null;
  }

  function avatarImg(avatar) {
    const img = el("img", "member-chip__avatar");
    img.src = `img/avatars/${avatar}.svg`;
    img.alt = "";
    img.width = 30;
    img.height = 30;
    return img;
  }

  async function signOut() {
    try {
      if (root.DiscoStore) await root.DiscoStore.signOut();
    } finally {
      // The page shows the guest view again.
      root.location.reload();
    }
  }

  // The menu items as links / buttons (header menu and mobile sheet).
  function menuNodes(config) {
    return memberMenuItems(config)
      .filter((item) => !item.hidden)
      .map((item) => {
        let node;
        if (item.action === "signout") {
          node = el("button", "member-menu__item", item.label);
          node.type = "button";
          node.addEventListener("click", signOut);
        } else {
          node = el("a", "member-menu__item", item.label);
          node.href = item.href;
        }
        node.dataset.memberItem = item.id;
        return node;
      });
  }

  /** Shows the chip of the member (or Become a member for a guest). */
  function renderChip(config, member) {
    chipConfig = config || chipConfig;
    const box = document.getElementById("member-chip");
    const guest = document.getElementById("guest-actions");
    if (closeOpenMenu) closeOpenMenu(false);
    const chip = chipOf(member);
    if (guest) guest.hidden = Boolean(chip) || guestActions(chipConfig).every((item) => item.hidden);
    if (!box) return;
    box.textContent = "";
    box.hidden = !chip;
    if (!chip) return;

    const button = el("button", "member-chip__button");
    button.type = "button";
    button.id = "member-chip-button";
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-controls", "member-menu");
    button.append(avatarImg(chip.avatar), el("span", "member-chip__name", chip.name));

    const list = el("ul", "member-menu");
    list.id = "member-menu";
    list.hidden = true;
    menuNodes(chipConfig).forEach((node) => {
      const li = el("li");
      li.appendChild(node);
      list.appendChild(li);
    });

    function onOutside(event) {
      if (!box.contains(event.target)) close(false);
    }
    function onKey(event) {
      if (event.key === "Escape") close(true);
    }
    function close(focusButton) {
      list.hidden = true;
      button.setAttribute("aria-expanded", "false");
      document.removeEventListener("click", onOutside);
      document.removeEventListener("keydown", onKey);
      closeOpenMenu = null;
      if (focusButton) button.focus();
    }
    function open() {
      list.hidden = false;
      button.setAttribute("aria-expanded", "true");
      document.addEventListener("click", onOutside);
      document.addEventListener("keydown", onKey);
      closeOpenMenu = close;
      const first = list.querySelector(".member-menu__item");
      if (first) first.focus();
    }
    button.addEventListener("click", () => (list.hidden ? open() : close(false)));

    box.append(button, list);
  }

  // The member area of the mobile sheet: who is signed in and the same menu items.
  function fillSheetMember(box, config) {
    const chip = chipOf(currentMember());
    box.textContent = "";
    box.hidden = !chip;
    if (!chip) return;
    const who = el("p", "sheet-member__who");
    who.append(avatarImg(chip.avatar), el("span", "", chip.name));
    box.appendChild(who);
    menuNodes(config).forEach((node) => box.appendChild(node));
  }

  // Content of the mobile menu sheet: links, theme button, member area.
  function buildMenu(config, active) {
    const box = el("div", "sheet-menu");

    const nav = el("nav", "sheet-menu__nav");
    nav.setAttribute("aria-label", "Main");
    navItems(config, active)
      .filter((item) => !item.hidden)
      .forEach((item) => {
        const link = el("a", "sheet-menu__link", item.label);
        link.href = item.href;
        if (item.active) {
          link.classList.add("sheet-menu__link--active");
          link.setAttribute("aria-current", "page");
        }
        nav.appendChild(link);
      });
    box.appendChild(nav);

    if (musicAvailable()) {
      const music = el("button", "button button--secondary sheet-menu__music");
      music.type = "button";
      music.dataset.musicButton = "text";
      music.addEventListener("click", () => root.DiscoMusic.toggle());
      updateMusicButton(music);
      box.appendChild(music);
    }

    if (root.DiscoTheme) {
      const theme = el("button", "button button--secondary sheet-menu__theme");
      theme.type = "button";
      theme.dataset.themeButton = "text";
      theme.addEventListener("click", () => root.DiscoTheme.toggleMode());
      updateThemeButton(theme, root.DiscoTheme.getMode());
      box.appendChild(theme);
    }

    // Member area: who is signed in and the member menu (empty for a guest).
    const member = el("div", "sheet-menu__member sheet-member");
    member.id = "sheet-member";
    fillSheetMember(member, config);
    box.appendChild(member);

    // Guests: Sign in and Become a member.
    if (member.hidden) {
      guestActions(config)
        .filter((item) => !item.hidden)
        .forEach((item) => {
          const cls = item.id === "join" ? "button button--primary" : "button button--secondary";
          const link = el("a", `${cls} sheet-menu__${item.id}`, item.label);
          link.href = item.href;
          box.appendChild(link);
        });
    }
    return box;
  }

  function openMenu(button, config, active) {
    if (!root.DiscoSheet) return;
    button.setAttribute("aria-expanded", "true");
    root.DiscoSheet.open(buildMenu(config, active), {
      label: "Menu",
      onClose: () => button.setAttribute("aria-expanded", "false"),
    });
  }

  // Icon button (header): sun / moon. Text button (menu sheet): the label as text.
  function updateThemeButton(button, mode) {
    if (!button || !root.DiscoTheme) return;
    const label = root.DiscoTheme.buttonLabel(mode);
    if (button.dataset.themeButton === "text") {
      button.textContent = label;
      return;
    }
    button.innerHTML = mode === "light" ? MOON_ICON : SUN_ICON;
    button.setAttribute("aria-label", label);
  }

  // 2D / 3D button (header): shows where a click goes, like the theme button. The icon is the
  // picture, the text is for screen readers (and for the title).
  const CUBE_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<path d="M12 2.5 20 7v10l-8 4.5L4 17V7z"/><path d="M4 7l8 4.5L20 7M12 11.5v10"/></svg>';
  const FLAT_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 10h16M9 10v9"/></svg>';

  function updateViewButton(button, mode) {
    if (!button) return;
    const info = viewButtonInfo(mode);
    button.innerHTML = (info.target === "3d" ? CUBE_ICON : FLAT_ICON) + `<span class="visually-hidden">${info.text}</span>`;
    button.setAttribute("aria-label", info.label);
    button.title = info.label;
  }

  function musicAvailable() {
    return Boolean(root.DiscoMusic && root.DiscoMusic.supported());
  }

  // Speaker button (header) and its text twin in the mobile menu: aria-pressed follows the music.
  function updateMusicButton(button) {
    if (!button || !musicAvailable()) return;
    const now = root.DiscoMusic.state();
    const info = musicButtonInfo(now.on, now.blocked);
    button.setAttribute("aria-pressed", String(info.pressed));
    button.classList.toggle("is-pulsing", info.pulsing);
    if (button.dataset.musicButton === "text") {
      button.textContent = info.text;
      return;
    }
    button.innerHTML = info.pressed ? SPEAKER_ON_ICON : SPEAKER_OFF_ICON;
    button.setAttribute("aria-label", info.label);
    button.title = info.title;
  }

  // Keep the speaker and the footer credit in step with the music.
  let musicListening = false;
  function listenToMusic() {
    if (musicListening) return;
    musicListening = true;
    document.addEventListener("disco:music", (event) => {
      document.querySelectorAll("[data-music-button]").forEach(updateMusicButton);
      if (musicEl && event.detail && event.detail.credit) musicEl.textContent = event.detail.credit;
    });
  }

  // Keep the 2D / 3D button in step with the view (the 3D shop starts, stops or gives up).
  let viewListening = false;
  function listenToView() {
    if (viewListening) return;
    viewListening = true;
    document.addEventListener("disco:view", () => {
      const button = document.getElementById("view-button");
      if (button && !button.hidden && root.DiscoView) updateViewButton(button, root.DiscoView.mode());
    });
  }

  // Keep the button in step with the mode (button click or system change).
  function listenToTheme() {
    if (themeListening) return;
    themeListening = true;
    document.addEventListener("disco:theme", (event) => {
      document
        .querySelectorAll("[data-theme-button]")
        .forEach((button) => updateThemeButton(button, event.detail.mode));
    });
  }

  function buildFooter(footer) {
    footer.textContent = "";
    const inner = el("div", "site-footer__inner container");

    const tmdb = el("p", "site-footer__tmdb");
    tmdb.append(
      "Movie posters and details from ",
      externalLink("https://www.themoviedb.org/", "TMDB"),
      ". This product uses the TMDB API but is not endorsed or certified by TMDB."
    );

    // Shown by the 3D street on the entry page (js/street3d.js) while it is used.
    const street = el("p", "site-footer__street", "3D street made with Three.js");
    street.hidden = true;

    const team = el("p", "site-footer__team");
    team.append("Made by Team B1 · ", externalLink(GITHUB_URL, "GitHub"));

    musicEl = el("p", "site-footer__music", "Music generated in your browser");
    musicEl.hidden = !musicAvailable();
    if (!musicEl.hidden) musicEl.textContent = root.DiscoMusic.state().credit;

    modelEl = el("p", "site-footer__model");
    modelEl.id = "footer-model";
    modelEl.hidden = true;

    inner.append(tmdb, musicEl, street, team, modelEl);
    footer.appendChild(inner);
  }

  /** Builds the header and the footer into their placeholders. */
  function mount(options) {
    const active = (options && options.active) || null;
    const config = root.DiscoConfig || {};
    const header = document.getElementById("site-header");
    const footer = document.getElementById("site-footer");
    if (header) buildHeader(header, config, active);
    if (footer) buildFooter(footer);
    listenToTheme();
    listenToView();
    listenToMusic();
    listenToStore();

    ensureToastRegion();
    showFlash();
  }

  function tabStorage() {
    try {
      return root.sessionStorage || null;
    } catch (e) {
      return null;
    }
  }

  /** Leaves a toast for the next page (e.g. "Welcome back, Carla" before going to the shelf). */
  function flash(text) {
    const storage = tabStorage();
    if (!storage || !text) return;
    try {
      storage.setItem(FLASH_KEY, String(text));
    } catch (e) {
      /* no toast on the next page */
    }
  }

  function showFlash() {
    const text = takeFlash(tabStorage());
    if (text) toast(text);
  }

  // The chip follows the member: sign in / out, card changes (also in another tab).
  let storeListening = false;
  function listenToStore() {
    if (storeListening || !root.DiscoStore) return;
    storeListening = true;
    root.DiscoStore.onChange((member) => renderChip(null, member));
  }

  // One live region for all toasts, present from the start so screen readers announce them.
  // aria-atomic="false": only the new toast is read, not the one still on screen.
  function ensureToastRegion() {
    if (toastRegion) return;
    toastRegion = el("div", "toast-region");
    toastRegion.setAttribute("role", "status");
    toastRegion.setAttribute("aria-live", "polite");
    toastRegion.setAttribute("aria-atomic", "false");
    document.body.appendChild(toastRegion);
  }

  /** Shows "Model: …" in the footer (from an answer of POST /recommend). */
  function setModel(data) {
    if (!modelEl) return;
    modelEl.textContent = modelLabel(data);
    modelEl.hidden = !modelEl.textContent;
  }

  /** A short message at the bottom centre, gone after 3 seconds. At most 2 on screen. */
  function toast(text) {
    ensureToastRegion();
    toastsToDrop(Array.from(toastRegion.children), TOAST_MAX).forEach((old) => old.remove());
    const box = el("div", "toast", String(text));
    toastRegion.appendChild(box);
    setTimeout(() => box.remove(), TOAST_MS);
  }

  const helpers = {
    TOAST_MS,
    TOAST_MAX,
    GITHUB_URL,
    NAV_IDS,
    navItems,
    logoHref,
    activeFrom,
    modelLabel,
    toastsToDrop,
    memberMenuItems,
    guestActions,
    chipOf,
    takeFlash,
    viewButtonInfo,
    musicButtonInfo,
    FLASH_KEY,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = helpers;
  } else {
    root.DiscoShell = { ...helpers, mount, setModel, toast, flash };

    // Build the header and the footer now (the script is loaded after the placeholders),
    // so that the page scripts after it already find them.
    const start = () => {
      const header = document.getElementById("site-header");
      mount({ active: activeFrom(header && header.dataset.active) });
    };
    if (document.getElementById("site-header") || document.readyState !== "loading") {
      start();
    } else {
      document.addEventListener("DOMContentLoaded", start, { once: true });
    }
  }
})(typeof window !== "undefined" ? window : globalThis);
