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
 *   DiscoShell.toast(text)     short message at the bottom centre for 3 seconds.
 *
 * Works in the browser as window.DiscoShell (needs js/config.js first). The pure
 * helpers (navItems, logoHref, activeFrom, modelLabel) are also exported for the Node tests.
 */
(function (root) {
  "use strict";

  const TOAST_MS = 3000;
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

  /** Footer text for the model in use, e.g. "Model: recommender v3" ("" if unknown). */
  function modelLabel(data) {
    if (!data || !data.model_name) return "";
    const version = data.model_version ? ` v${data.model_version}` : "";
    return `Model: ${data.model_name}${version}`;
  }

  // ---------- DOM (browser only) ----------

  let modelEl = null;
  let toastRegion = null;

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
    const inner = el("div", "site-header__inner");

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

    // Theme button: wired in PR02 (DiscoTheme). Hidden until then.
    const theme = el("button", "icon-button", "◐");
    theme.type = "button";
    theme.id = "theme-button";
    theme.setAttribute("aria-label", "Switch between dark and light");
    theme.hidden = true;

    // Become a member: the counter page comes in PR06. Hidden until then.
    const join = el("a", "button button--primary site-header__join", "Become a member");
    join.href = "members.html";
    join.id = "become-member";
    join.hidden = !(config && config.pages && config.pages.members);

    tools.append(theme, join);
    inner.append(logo, nav, tools);
    header.appendChild(inner);
  }

  function buildFooter(footer) {
    footer.textContent = "";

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

    footer.append(tmdb, team, modelEl);
  }

  /** Builds the header and the footer into their placeholders. */
  function mount(options) {
    const active = (options && options.active) || null;
    const config = root.DiscoConfig || {};
    const header = document.getElementById("site-header");
    const footer = document.getElementById("site-footer");
    if (header) buildHeader(header, config, active);
    if (footer) buildFooter(footer);

    ensureToastRegion();
  }

  // One live region for all toasts, present from the start so screen readers announce them.
  function ensureToastRegion() {
    if (toastRegion) return;
    toastRegion = el("div", "toast-region");
    toastRegion.setAttribute("role", "status");
    toastRegion.setAttribute("aria-live", "polite");
    document.body.appendChild(toastRegion);
  }

  /** Shows "Model: …" in the footer (from an answer of POST /recommend). */
  function setModel(data) {
    if (!modelEl) return;
    modelEl.textContent = modelLabel(data);
    modelEl.hidden = !modelEl.textContent;
  }

  /** A short message at the bottom centre, gone after 3 seconds. */
  function toast(text) {
    ensureToastRegion();
    toastRegion.textContent = "";
    const box = el("div", "toast", String(text));
    toastRegion.appendChild(box);
    setTimeout(() => box.remove(), TOAST_MS);
  }

  const helpers = { TOAST_MS, GITHUB_URL, NAV_IDS, navItems, logoHref, activeFrom, modelLabel };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = helpers;
  } else {
    root.DiscoShell = { ...helpers, mount, setModel, toast };

    // Build the header and the footer now (the script is loaded after the placeholders).
    const start = () => {
      const header = document.getElementById("site-header");
      mount({ active: activeFrom(header && header.dataset.active) });
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", start, { once: true });
    } else {
      start();
    }
  }
})(typeof window !== "undefined" ? window : globalThis);
