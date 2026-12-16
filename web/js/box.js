/*
 * DVD box of Videoclub Disco Loco (01_DESIGN.md §8): a real 3D DVD case (six faces,
 * CSS 3D, 135 × 190), slightly turned (rotateY(-14deg) with perspective) so its side
 * shows, title and year on hover / focus. The case is a real <button>; its accessible
 * name is "Title (Year)" (plus "TOP 4.4" when it has the sticker).
 *
 *   DiscoBox.render(movie, { sticker })  -> <button class="dvd">
 *     movie:   a shelf movie (DiscoShelfLogic.toShelfMovie) or a GET /movies row:
 *              { movie_id, title, year, genres, poster_url, mean_rating, n_ratings }
 *     sticker: false hides the TOP sticker; otherwise it shows when
 *              RecsysLogic.hasTopSticker(movie) says so.
 *
 *   DiscoBox.frontParts(movie, { sticker })  -> what is on the front of the case
 *     (poster, plastic sheen, title label, TOP sticker). js/dvd.js uses the same parts
 *     for the case in the hand, so the box that lands is the box on the shelf.
 *
 *   DiscoBox.ratingSticker(text)  the mustard "your rating" sticker (Your films, catalogue)
 *
 * The page adds the click handler. Works in the browser as window.DiscoBox
 * (needs js/logic.js and js/poster.js first).
 */
(function (root) {
  "use strict";

  const L = root.RecsysLogic;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  /** The accessible name of a box, e.g. "Heat (1995)" or "Heat (1995), TOP 4.4". */
  function nameOf(movie, withSticker) {
    const title = movie.title || "Unknown title";
    const year = Number.isInteger(movie.year) ? ` (${movie.year})` : "";
    return withSticker ? `${title}${year}, TOP ${L.stickerText(movie)}` : `${title}${year}`;
  }

  /** What the front of the case shows. The shelf box and the big case share it. */
  function frontParts(movie, options) {
    const { sticker = true } = options || {};
    const poster = root.RecsysPoster.render(
      { title: movie.title, year: movie.year, genres: movie.genres, posterUrl: L.posterUrlOf(movie.poster_url) },
      "card"
    );
    const sheen = el("span", "dvd__sheen");

    const label = el("span", "dvd__label");
    label.appendChild(el("span", "dvd__title", movie.title || "Unknown title"));
    if (Number.isInteger(movie.year)) label.appendChild(el("span", "dvd__year", String(movie.year)));
    const parts = [poster, sheen, label];

    if (sticker !== false && L.hasTopSticker(movie)) {
      const top = el("span", "sticker dvd__sticker");
      top.append(el("span", "sticker__mean", L.stickerText(movie)), el("span", "sticker__top", "TOP"));
      parts.push(top);
    }
    return parts;
  }

  function render(movie, options) {
    const { sticker = true } = options || {};
    const showSticker = sticker !== false && L.hasTopSticker(movie);
    const cover = L.coverFor(movie);

    const button = el("button", "dvd");
    button.type = "button";
    button.setAttribute("aria-label", nameOf(movie, showSticker));
    if (movie.movie_id != null) button.dataset.movieId = String(movie.movie_id);

    const box = el("span", "dvd__case");
    box.style.setProperty("--cover-colour", cover.colour);
    box.setAttribute("aria-hidden", "true");

    const front = el("span", "dvd__front");
    front.append(...frontParts(movie, { sticker }));

    // The other five faces: back, spine (left), side, top and bottom.
    const faces = ["back", "spine", "side", "top", "bottom"].map((name) => el("span", `dvd__face dvd__${name}`));
    box.append(...faces, front);
    button.appendChild(box);
    return button;
  }

  /** The mustard sticker of a member's own rating ("4.5★", "Seen ★4.5"). */
  function ratingSticker(text) {
    const sticker = el("span", "my-sticker", text);
    sticker.setAttribute("aria-hidden", "true");
    return sticker;
  }

  root.DiscoBox = { render, nameOf, frontParts, ratingSticker };
})(window);
