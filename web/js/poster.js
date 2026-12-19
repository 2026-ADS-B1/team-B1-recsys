/*
 * Poster of a movie card (task #196).
 *
 * Shows the TMDB poster when the movie has one. When there is none, or the
 * image fails to load, it shows a generated cover with the title, the year
 * and a colour by genre (RecsysLogic.coverFor). Used by every page that lists
 * movies, so all the cards look the same.
 *
 * Works in the browser as window.RecsysPoster. Needs js/logic.js first.
 */
(function (root) {
  "use strict";

  const L = root.RecsysLogic;

  /** The generated cover: a coloured box with the title and the year. */
  function cover(movie, size) {
    const info = L.coverFor(movie);
    const box = document.createElement("div");
    box.className = `poster poster--${size} poster--cover`;
    box.style.setProperty("--cover-colour", info.colour);
    box.setAttribute("role", "img");
    box.setAttribute("aria-label", `No poster for ${info.title}`);

    const title = document.createElement("span");
    title.className = "poster__title";
    title.textContent = info.title;
    box.appendChild(title);

    if (info.year) {
      const year = document.createElement("span");
      year.className = "poster__year";
      year.textContent = info.year;
      box.appendChild(year);
    }
    return box;
  }

  /**
   * Element with the poster of a movie ({ title, year, genres, posterUrl }).
   * size: "card" (recommendations, onboarding) or "thumb" (catalogue list).
   */
  function render(movie, size = "card") {
    if (!movie.posterUrl) return cover(movie, size);

    const img = document.createElement("img");
    img.className = `poster poster--${size}`;
    img.src = movie.posterUrl;
    img.alt = `Poster of ${movie.title}`;
    img.loading = "lazy";
    img.decoding = "async";
    img.addEventListener("error", () => img.replaceWith(cover(movie, size)), { once: true });
    return img;
  }

  root.RecsysPoster = { render };
})(window);
