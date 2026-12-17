/*
 * The member card of Videoclub Disco Loco (01_DESIGN.md §5).
 *
 *   DiscoCard.render(member, options) -> <article class="member-card …">
 *     member   the me shape of js/store.js (or a demo member); member.taste is
 *              the Taste text (DiscoMember.tasteOf), "still deciding" if missing
 *     options  size: "small" | "normal" | "big" (default "normal")
 *              room: the room to show (default: the member's card_style); a room
 *                    that is not ready yet shows Walnut, the Room field still
 *                    says the member's room
 *              mode: "dark" | "light" (default: the page mode, and it follows it)
 *              assetBase: folder of img/ (default ""; "../" from web/dev/)
 *   DiscoCard.print(card) -> Promise: the card slides out of a slot (~2 s) and the
 *     fields are typed one by one. With reduced motion it appears at once.
 *
 * The card sets data-room / data-mode on itself, so its colours come from the
 * room tokens even when the page shows another room (the counter fans cards of
 * every room). Class card--<room> (the member's room) is a hook for the room
 * decorations; they are in styles/rooms/<id>.css (js/theme.js ensureRoomCss loads
 * that file for the card).
 *
 * Browser only: window.DiscoCard (needs js/rooms.js and js/member.js).
 */
(function (root) {
  "use strict";

  const Rooms = root.DiscoRooms;
  const Member = root.DiscoMember;
  const SIZES = ["small", "normal", "big"];
  const SLIDE_MS = 1000;
  const TYPE_MS = 1000;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function pageMode() {
    const mode = document.documentElement.getAttribute("data-mode");
    return mode === "light" ? "light" : "dark";
  }

  function field(label, value, key) {
    const row = el("div", `member-card__field member-card__field--${key}`);
    row.append(el("dt", "member-card__label", label), el("dd", "member-card__value", value));
    return row;
  }

  /** The card element of a member. */
  function render(member, options) {
    const opts = options || {};
    const data = member || {};
    const size = SIZES.includes(opts.size) ? opts.size : "normal";
    const chosen = Member.cleanRoom(opts.room || data.card_style);
    const shown = Rooms.resolveRoom(chosen);
    // The card's decorations are in the room's CSS, which the page may not have loaded.
    if (root.DiscoTheme && root.DiscoTheme.ensureRoomCss) root.DiscoTheme.ensureRoomCss(shown, "card");
    const name = Member.displayNameOf(data) || "Member";
    const base = opts.assetBase || "";

    const card = el("article", `member-card member-card--${size} card--${chosen}`);
    card.setAttribute("data-room", shown);
    if (opts.mode === "dark" || opts.mode === "light") {
      card.setAttribute("data-mode", opts.mode);
    } else {
      card.setAttribute("data-mode", pageMode());
      card.dataset.followMode = "";
    }
    card.setAttribute("aria-label", `Member card of ${name}`);

    const stripe = el("div", "member-card__stripe");
    stripe.setAttribute("aria-hidden", "true");
    stripe.appendChild(el("span", "member-card__stripe-text", "MEMBER"));

    const body = el("div", "member-card__body");

    const top = el("div", "member-card__top");
    top.appendChild(el("span", "member-card__logo", "Videoclub Disco Loco"));
    if (data.member_no) top.appendChild(el("span", "member-card__no", `No. ${data.member_no}`));

    const main = el("div", "member-card__main");
    const photo = el("div", "member-card__photo");
    const img = el("img", "member-card__avatar");
    img.src = `${base}img/avatars/${Member.cleanAvatar(data.avatar)}.svg`;
    img.alt = "";
    img.width = 58;
    img.height = 72;
    img.decoding = "async";
    photo.appendChild(img);

    const fields = el("dl", "member-card__fields");
    fields.append(
      field("Name", name, "name"),
      field("Room", Rooms.displayName(chosen), "room"),
      field("Taste", data.taste || Member.STILL_DECIDING, "taste"),
      field("Since", Member.formatSince(data.since) || "—", "since")
    );
    main.append(photo, fields);

    const barcode = el("div", "member-card__barcode");
    barcode.setAttribute("aria-hidden", "true");

    body.append(top, main, barcode);
    card.append(stripe, body);
    return card;
  }

  function reducedMotion() {
    return Boolean(root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  /**
   * The print animation: the card comes out of a slot, then the fields are typed.
   * Resolves when it is done. The text is always in the DOM for screen readers
   * (aria-label on the card); only the visible letters are animated.
   */
  async function print(card) {
    if (!card) return;
    if (card.dataset.printing) return;
    let slot = card.parentElement;
    if (!slot || !slot.classList.contains("card-slot")) {
      slot = el("div", "card-slot");
      card.replaceWith(slot);
      slot.appendChild(card);
    }
    if (reducedMotion()) return;

    card.dataset.printing = "true";
    const values = Array.from(card.querySelectorAll(".member-card__value"));
    const texts = values.map((v) => v.textContent);
    values.forEach((v) => {
      v.textContent = "";
    });

    card.classList.remove("member-card--printed");
    void card.offsetWidth; // restart the animation
    card.classList.add("member-card--printing");
    await wait(SLIDE_MS);

    const total = texts.reduce((sum, t) => sum + t.length, 0) || 1;
    const step = Math.max(12, Math.floor(TYPE_MS / total));
    for (let i = 0; i < values.length; i += 1) {
      for (let c = 1; c <= texts[i].length; c += 1) {
        values[i].textContent = texts[i].slice(0, c);
        // Hidden tab: finish at once, no timers running for nothing.
        if (!document.hidden) await wait(step);
      }
    }
    card.classList.remove("member-card--printing");
    card.classList.add("member-card--printed");
    delete card.dataset.printing;
  }

  // Cards without a fixed mode follow the page mode.
  document.addEventListener("disco:theme", (event) => {
    const mode = event.detail && event.detail.mode;
    if (mode !== "dark" && mode !== "light") return;
    document.querySelectorAll(".member-card[data-follow-mode]").forEach((card) => {
      card.setAttribute("data-mode", mode);
    });
  });

  root.DiscoCard = { SIZES, render, print };
})(typeof window !== "undefined" ? window : globalThis);
