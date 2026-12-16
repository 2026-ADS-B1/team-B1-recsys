/*
 * DVD box of Videoclub Disco Loco (01_DESIGN.md §8): the poster as the front of a
 * DVD case, slightly turned (rotateY(-14deg) with perspective) so the spine shows,
 * title and year on hover / focus. The case is a real <button>; its accessible
 * name is "Title (Year)" (plus "TOP 4.4" when it has the sticker).
 *
 *   DiscoBox.render(movie, { sticker })  -> <button class="dvd">
 *     movie:   a shelf movie (DiscoShelfLogic.toShelfMovie) or a GET /movies row:
 *              { movie_id, title, year, genres, poster_url, mean_rating, n_ratings }
 *     sticker: false hides the TOP sticker; otherwise it shows when
 *              RecsysLogic.hasTopSticker(movie) says so.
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
    front.appendChild(
      root.RecsysPoster.render(
        { title: movie.title, year: movie.year, genres: movie.genres, posterUrl: L.posterUrlOf(movie.poster_url) },
        "card"
      )
    );

    const label = el("span", "dvd__label");
    label.appendChild(el("span", "dvd__title", movie.title || "Unknown title"));
    if (Number.isInteger(movie.year)) label.appendChild(el("span", "dvd__year", String(movie.year)));
    front.appendChild(label);

    if (showSticker) {
      const top = el("span", "sticker dvd__sticker");
      top.append(el("span", "sticker__mean", L.stickerText(movie)), el("span", "sticker__top", "TOP"));
      front.appendChild(top);
    }

    box.append(front, el("span", "dvd__spine"));
    button.appendChild(box);
    return button;
  }

  root.DiscoBox = { render, nameOf };
})(window);
