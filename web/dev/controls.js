/*
 * Dev page web/dev/controls.html: the stars (member and guest) and the genres
 * picker, with a fake store so nothing is saved.
 */
(function () {
  "use strict";

  window.DiscoStore = { rate: async () => {}, unrate: async () => {}, onChange: () => () => {} };

  const movie = { movie_id: 1, title: "Toy Story (1995)", my_rating: null };
  window.DiscoStars.render(document.getElementById("stars-member"), movie, { canRate: true, seenButton: true });
  window.DiscoStars.render(document.getElementById("stars-guest"), movie, { canRate: false, seenButton: true });

  const Picker = window.DiscoGenresPicker;
  const picked = document.getElementById("genres-picked");
  document.getElementById("genres").appendChild(
    Picker.render({
      genres: Object.keys(Picker.ICONS),
      selected: ["Comedy", "Drama"],
      onChange: (selected) => (picked.textContent = `Picked: ${selected.join(", ")}`),
    })
  );
})();
