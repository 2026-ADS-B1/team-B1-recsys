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
 *
 * Below 640 px the header shows only the logo and a Menu button, which opens a
 * bottom sheet (js/sheet.js) with the links, the theme button and the member area.
 *
 * The theme button (sun / moon) switches dark and light with DiscoTheme; it is
 * hidden on pages that do not load js/theme.js.
 *
 * Temporary (US6.11, Dídac): an empty <div id="session-bar"> at the right of the
 * header, filled by the page with RecsysSession.renderTopbarSession (js/session.js),
 * and a "My profile" link to profile.html. On mobile both are in the menu sheet.
 * The member chip (PR05/PR06) and Your films (PR09) replace them.
 *
 * Works in the browser as window.DiscoShell (needs js/config.js first, and
 * js/rooms.js + js/theme.js for the theme button). The pure
 * helpers (navItems, logoHref, activeFrom, modelLabel) are also exported for the Node tests.
 */
(function (root) {
  "use strict";

  const TOAST_MS = 3000;
  const TOAST_MAX = 2;
  const GITHUB_URL = "https://github.com/2026-ADS-B1/team-B1-recsys";
  const NAV_IDS = ["shelf", "catalogue", "films"];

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

  /** Where the logo goes: the shelf when it exists, the current home page until then. */
  function logoHref(config) {
    return config && config.pages && config.pages.shelf ? "shelf.html" : "index.html";
  }

  /** The toasts to remove so that a new one fits: the oldest ones, keeping max - 1. */
  function toastsToDrop(shown, max) {
    const keep = Math.max(0, max - 1);
    return shown.slice(0, Math.max(0, shown.length - keep));
  }

  /** Footer text for the model in use, e.g. "Model: recommender v3" ("" if unknown). */
  function modelLabel(data) {
    if (!data || !data.model_name) return "";
    const version = data.model_version ? ` v${data.model_version}` : "";
    return `Model: ${data.model_name}${version}`;
  }

  // ---------- DOM (browser only) ----------

  let modelEl = null;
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

    // Temporary link to Dídac's profile page, until Your films (PR09) replaces it.
    const profile = el("a", "site-nav__link", "My profile");
    profile.href = "profile.html";
    profile.dataset.nav = "profile";
    if (isProfilePage()) {
      profile.classList.add("site-nav__link--active");
      profile.setAttribute("aria-current", "page");
    }
    nav.appendChild(profile);

    const tools = el("div", "site-header__tools");

    // Session status and Log out (js/session.js fills it on each page).
    const session = el("div", "site-header__session");
    session.id = "session-bar";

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

    // Become a member: the counter page comes in PR06. Hidden until then.
    const join = el("a", "button button--primary site-header__join", "Become a member");
    join.href = "members.html";
    join.id = "become-member";
    join.hidden = !(config && config.pages && config.pages.members);

    tools.append(session, theme, join);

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
    const profile = el("a", "sheet-menu__link", "My profile");
    profile.href = "profile.html";
    if (isProfilePage()) {
      profile.classList.add("sheet-menu__link--active");
      profile.setAttribute("aria-current", "page");
    }
    nav.appendChild(profile);
    box.appendChild(nav);

    // Session status and Log out (temporary, js/session.js). Log out reloads the
    // page so that the page shows the guest view again.
    if (root.RecsysSession) {
      const session = el("div", "site-header__session sheet-menu__session");
      root.RecsysSession.renderTopbarSession(session, {
        apiBase: apiBase(),
        onLogout: () => root.location.reload(),
      });
      box.appendChild(session);
    }

    if (root.DiscoTheme) {
      const theme = el("button", "button button--secondary sheet-menu__theme");
      theme.type = "button";
      theme.dataset.themeButton = "text";
      theme.addEventListener("click", () => root.DiscoTheme.toggleMode());
      updateThemeButton(theme, root.DiscoTheme.getMode());
      box.appendChild(theme);
    }

    // Member area: the member chip and its menu come in PR05/PR06 (empty until then).
    const member = el("div", "sheet-menu__member");
    member.id = "sheet-member";
    member.hidden = true;
    box.appendChild(member);

    if (config && config.pages && config.pages.members) {
      const join = el("a", "button button--primary sheet-menu__join", "Become a member");
      join.href = "members.html";
      box.appendChild(join);
    }
    return box;
  }

  function isProfilePage() {
    return /\/profile\.html$/.test(root.location ? root.location.pathname : "");
  }

  // Same API address as the pages (?api=… for a remote API, empty = same origin).
  function apiBase() {
    const search = root.location ? root.location.search : "";
    return (new URLSearchParams(search).get("api") || "").replace(/\/$/, "");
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

    const team = el("p", "site-footer__team");
    team.append("Made by Team B1 · ", externalLink(GITHUB_URL, "GitHub"));

    modelEl = el("p", "site-footer__model");
    modelEl.id = "footer-model";
    modelEl.hidden = true;

    inner.append(tmdb, team, modelEl);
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

    ensureToastRegion();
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
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = helpers;
  } else {
    root.DiscoShell = { ...helpers, mount, setModel, toast };

    // Build the header and the footer now (the script is loaded after the placeholders),
    // so that the page scripts after it already find #session-bar.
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
