/*
 * Recommendations page of the web app (replaces the Streamlit page of US6.5).
 *
 * The page only talks to the recommendation API:
 *   GET /genres, GET /moods  -> lists for the selectors
 *   POST /recommend          -> the recommended movies
 * The page logic (payload, cards, messages) is in js/logic.js.
 */
(function () {
  "use strict";

  const L = window.RecsysLogic;

  // Same address as the API (the API serves this page). Can be changed with ?api=http://host:port
  const API_BASE = (new URLSearchParams(window.location.search).get("api") || "").replace(/\/$/, "");

  const els = {
    form: document.getElementById("recommend-form"),
    guest: document.getElementById("guest"),
    userId: document.getElementById("user-id"),
    userIdField: document.getElementById("user-id-field"),
    userIdError: document.getElementById("user-id-error"),
    filterRadios: document.querySelectorAll('input[name="filter"]'),
    genreField: document.getElementById("genre-field"),
    moodField: document.getElementById("mood-field"),
    genre: document.getElementById("genre"),
    mood: document.getElementById("mood"),
    submit: document.getElementById("submit"),
    message: document.getElementById("message"),
    results: document.getElementById("results"),
    summary: document.getElementById("summary"),
    model: document.getElementById("model"),
    cards: document.getElementById("cards"),
  };

  // ---------- helpers ----------

  function fetchWithTimeout(url, options) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), L.TIMEOUT_MS);
    return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
  }

  function fillSelect(select, values) {
    select.innerHTML = "";
    values.forEach((value) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value.charAt(0).toUpperCase() + value.slice(1);
      select.appendChild(option);
    });
  }

  async function loadList(path, key) {
    try {
      const response = await fetchWithTimeout(`${API_BASE}${path}`, {});
      if (!response.ok) return [];
      const data = await response.json();
      const list = data[key];
      // /moods answers {mood: [genres]}, /genres answers [genre]
      return Array.isArray(list) ? list : Object.keys(list || {});
    } catch (error) {
      return [];
    }
  }

  function currentChoices() {
    const checked = document.querySelector('input[name="filter"]:checked');
    return {
      isGuest: els.guest.checked,
      userId: els.userId.value.trim(),
      filterType: checked ? checked.value : "none",
      genre: els.genre.value,
      mood: els.mood.value,
    };
  }

  // ---------- showing things ----------

  function showMessage(kind, text, withGuestButton) {
    els.message.className = `message message--${kind}`;
    els.message.textContent = text;
    if (withGuestButton) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button button--secondary";
      button.textContent = "👉 Continue as guest";
      button.addEventListener("click", () => {
        els.guest.checked = true;
        updateUserIdField();
        els.form.requestSubmit();
      });
      els.message.appendChild(document.createElement("br"));
      els.message.appendChild(button);
    }
    els.message.hidden = false;
  }

  function clearMessage() {
    els.message.hidden = true;
    els.message.textContent = "";
  }

  function renderCards(cards) {
    els.cards.innerHTML = "";
    cards.forEach((card) => {
      const article = document.createElement("article");
      article.className = "card";

      const rank = document.createElement("span");
      rank.className = "card__rank";
      rank.textContent = `#${card.rank}`;

      const title = document.createElement("h3");
      title.className = "card__title";
      title.textContent = card.title;

      const meta = document.createElement("p");
      meta.className = "card__meta";
      meta.textContent = card.year ? String(card.year) : "Year unknown";

      const genres = document.createElement("div");
      genres.className = "card__genres";
      card.genres.forEach((g) => {
        const chip = document.createElement("span");
        chip.className = "chip";
        chip.textContent = g;
        genres.appendChild(chip);
      });

      const badge = document.createElement("span");
      badge.className = `badge badge--${card.badge.kind}`;
      badge.textContent = card.badge.label;

      const score = document.createElement("p");
      score.className = "card__score";
      score.textContent = `Score ${card.score}`;

      const poster = window.RecsysPoster.render(card, "card");

      article.append(poster, rank, badge, title, meta, genres, score);
      els.cards.appendChild(article);
    });
  }

  function setLoading(loading) {
    els.submit.disabled = loading;
    els.submit.textContent = loading ? "Finding movies…" : "Get recommendations";
  }

  // ---------- form behaviour ----------

  function updateUserIdField() {
    els.userIdField.hidden = els.guest.checked;
    els.userIdError.hidden = true;
  }

  function updateFilterFields() {
    const { filterType } = currentChoices();
    els.genreField.hidden = filterType !== "genre";
    els.moodField.hidden = filterType !== "mood";
  }

  async function onSubmit(event) {
    event.preventDefault();
    clearMessage();
    const choices = currentChoices();

    if (!choices.isGuest && !L.isValidUserId(choices.userId)) {
      els.userIdError.hidden = false;
      return;
    }

    setLoading(true);
    try {
      const response = await fetchWithTimeout(`${API_BASE}/recommend`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(L.buildPayload(choices)),
      });

      if (!response.ok) {
        let detail = "";
        try {
          detail = (await response.json()).detail || "";
        } catch (e) {
          detail = "";
        }
        const error = L.errorForStatus(response.status, detail, choices.userId);
        els.results.hidden = true;
        showMessage(error.kind === "unknown_user" ? "warning" : "error", error.message, error.kind === "unknown_user");
        return;
      }

      const data = await response.json();
      window.DiscoShell.setModel(data);
      const cards = L.toCards(data);
      els.summary.textContent = L.summaryText(choices);
      els.model.textContent = L.modelText(data);
      els.model.hidden = !els.model.textContent;
      if (cards.length === 0) {
        els.results.hidden = true;
        showMessage("info", "No recommendations found for your choices. Try another genre or mood.");
        return;
      }
      renderCards(cards);
      els.results.hidden = false;
    } catch (error) {
      els.results.hidden = true;
      const problem = L.errorForNetwork(error && error.name === "AbortError");
      showMessage("error", problem.message);
    } finally {
      setLoading(false);
    }
  }

  // ---------- start ----------

  async function init() {
    // Header and footer. No header link is active: this page becomes the shelf in PR05.
    window.DiscoShell.mount({ active: null });
    els.guest.addEventListener("change", updateUserIdField);
    els.filterRadios.forEach((radio) => radio.addEventListener("change", updateFilterFields));
    els.form.addEventListener("submit", onSubmit);
    updateUserIdField();
    updateFilterFields();

    const [genres, moods] = await Promise.all([loadList("/genres", "genres"), loadList("/moods", "moods")]);
    fillSelect(els.genre, genres.slice().sort());
    fillSelect(els.mood, moods.slice().sort());
    if (genres.length === 0 && moods.length === 0) {
      showMessage("error", L.errorForNetwork(false).message);
    }
  }

  init();
})();
