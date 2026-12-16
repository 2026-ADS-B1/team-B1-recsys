/*
 * Recommendations & start page of the web app (US6.5 + US6.11 #189).
 *
 * Talks to:
 *   GET /genres, GET /moods      -> filter selectors
 *   GET /auth/demo-users         -> demo user cards
 *   POST /auth/demo|login|signup -> start a session (Bearer token in localStorage)
 *   POST /auth/logout            -> end the session
 *   POST /recommend              -> recommended movies (uses Bearer token when signed in)
 * The page logic (payload, cards, messages) is in js/logic.js; the session in js/session.js.
 * Loading, empty and "shop closed" states come from js/states.js (DiscoStates);
 * the 404 (unknown user) and 422 (bad choice) messages stay in #message.
 */
(function () {
  "use strict";

  const L = window.RecsysLogic;
  const States = window.DiscoStates;
  const S = window.RecsysSession;

  const API_BASE = (new URLSearchParams(window.location.search).get("api") || "").replace(/\/$/, "");

  const els = {
    sessionBar: document.getElementById("session-bar"),
    form: document.getElementById("recommend-form"),
    signedInPanel: document.getElementById("signed-in-panel"),
    signedInText: document.getElementById("signed-in-text"),
    logoutBtn: document.getElementById("logout-btn"),
    entryPanel: document.getElementById("entry-panel"),
    entryRadios: document.querySelectorAll('input[name="entry-mode"]'),
    guestPanel: document.getElementById("guest-panel"),
    demoPanel: document.getElementById("demo-panel"),
    demoUsersList: document.getElementById("demo-users-list"),
    demoError: document.getElementById("demo-error"),
    loginPanel: document.getElementById("login-panel"),
    loginUsername: document.getElementById("login-username"),
    loginPassword: document.getElementById("login-password"),
    loginError: document.getElementById("login-error"),
    loginSubmit: document.getElementById("login-submit"),
    signupPanel: document.getElementById("signup-panel"),
    signupDisplayName: document.getElementById("signup-display-name"),
    signupUsername: document.getElementById("signup-username"),
    signupPassword: document.getElementById("signup-password"),
    signupError: document.getElementById("signup-error"),
    signupSubmit: document.getElementById("signup-submit"),
    filterRadios: document.querySelectorAll('input[name="filter"]'),
    genreField: document.getElementById("genre-field"),
    moodField: document.getElementById("mood-field"),
    genre: document.getElementById("genre"),
    mood: document.getElementById("mood"),
    submit: document.getElementById("submit"),
    message: document.getElementById("message"),
    state: document.getElementById("page-state"),
    results: document.getElementById("results"),
    summary: document.getElementById("summary"),
    model: document.getElementById("model"),
    cards: document.getElementById("cards"),
  };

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

  // null when the API cannot be reached, so the page can show the closed-shop state.
  async function loadList(path, key) {
    try {
      const response = await fetchWithTimeout(`${API_BASE}${path}`, {});
      if (!response.ok) return null;
      const data = await response.json();
      const list = data[key];
      return Array.isArray(list) ? list : Object.keys(list || {});
    } catch (error) {
      return null;
    }
  }

  function currentChoices() {
    const checked = document.querySelector('input[name="filter"]:checked');
    const session = S.getSession();
    return {
      isGuest: !session,
      userId: session ? session.user.display_name || session.user.username : "",
      filterType: checked ? checked.value : "none",
      genre: els.genre.value,
      mood: els.mood.value,
    };
  }

  function showMessage(kind, text) {
    els.message.className = `message message--${kind}`;
    els.message.textContent = text;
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
    if (loading) {
      els.results.hidden = true;
      States.loading(els.state);
    } else if (els.state.querySelector(".state--loading")) {
      States.clear(els.state);
    }
  }

  // The API could not be reached: closed-shop state, Try again repeats the last action.
  function showClosed(retry) {
    els.results.hidden = true;
    clearMessage();
    States.error(els.state, { onRetry: retry });
  }

  // ---------- session & entry modes ----------

  function syncSessionUI() {
    // The header member chip follows the session saved by this page.
    if (window.DiscoStore) window.DiscoStore.refresh();
    const session = S.getSession();
    S.renderTopbarSession(els.sessionBar, {
      apiBase: API_BASE,
      onLogout: () => {
        syncSessionUI();
        els.results.hidden = true;
        clearMessage();
      },
    });
    if (session) {
      els.signedInPanel.hidden = false;
      els.entryPanel.hidden = true;
      els.signedInText.textContent = S.welcomeText(session.user);
    } else {
      els.signedInPanel.hidden = true;
      els.entryPanel.hidden = false;
      els.signedInText.textContent = "";
    }
  }

  function updateEntryPanels() {
    const checked = document.querySelector('input[name="entry-mode"]:checked');
    const mode = checked ? checked.value : "guest";
    els.guestPanel.hidden = mode !== "guest";
    els.demoPanel.hidden = mode !== "demo";
    els.loginPanel.hidden = mode !== "login";
    els.signupPanel.hidden = mode !== "signup";
    els.demoError.hidden = true;
    els.loginError.hidden = true;
    els.signupError.hidden = true;
  }

  function updateFilterFields() {
    const { filterType } = currentChoices();
    els.genreField.hidden = filterType !== "genre";
    els.moodField.hidden = filterType !== "mood";
  }

  async function readErrorDetail(response) {
    try {
      const data = await response.json();
      if (typeof data.detail === "string") return data.detail;
      if (Array.isArray(data.detail) && data.detail[0] && data.detail[0].msg) {
        return data.detail[0].msg;
      }
      return "";
    } catch (e) {
      return "";
    }
  }

  function renderDemoUsers(demoUsers) {
    els.demoUsersList.innerHTML = "";
    if (!demoUsers || demoUsers.length === 0) {
      const empty = document.createElement("p");
      empty.className = "hint";
      empty.textContent = "No demo users available right now.";
      els.demoUsersList.appendChild(empty);
      return;
    }
    demoUsers.forEach((demo) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "demo-card";

      const title = document.createElement("strong");
      title.className = "demo-card__name";
      title.textContent = demo.name;

      const tagline = document.createElement("span");
      tagline.className = "demo-card__tagline";
      tagline.textContent = demo.tagline;

      btn.append(title, tagline);
      btn.addEventListener("click", () => onDemoLogin(demo.demo_id));
      els.demoUsersList.appendChild(btn);
    });
  }

  async function onDemoLogin(demoId) {
    els.demoError.hidden = true;
    try {
      const response = await fetchWithTimeout(`${API_BASE}/auth/demo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ demo_id: demoId }),
      });
      if (!response.ok) {
        const detail = await readErrorDetail(response);
        els.demoError.textContent = S.authErrorMessage("demo", response.status, detail);
        els.demoError.hidden = false;
        return;
      }
      const data = await response.json();
      S.saveSession({ token: data.token, user: data.user });
      syncSessionUI();
      els.form.requestSubmit();
    } catch (error) {
      els.demoError.textContent = L.errorForNetwork(error && error.name === "AbortError").message;
      els.demoError.hidden = false;
    }
  }

  async function onLogin() {
    els.loginError.hidden = true;
    const username = els.loginUsername.value.trim();
    const password = els.loginPassword.value;
    if (!username || !password) {
      els.loginError.textContent = "Please enter both your username and password.";
      els.loginError.hidden = false;
      return;
    }
    try {
      const response = await fetchWithTimeout(`${API_BASE}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      if (!response.ok) {
        const detail = await readErrorDetail(response);
        els.loginError.textContent = S.authErrorMessage("login", response.status, detail);
        els.loginError.hidden = false;
        return;
      }
      const data = await response.json();
      S.saveSession({ token: data.token, user: data.user });
      els.loginPassword.value = "";
      syncSessionUI();
      els.form.requestSubmit();
    } catch (error) {
      els.loginError.textContent = L.errorForNetwork(error && error.name === "AbortError").message;
      els.loginError.hidden = false;
    }
  }

  async function onSignup() {
    els.signupError.hidden = true;
    const displayName = els.signupDisplayName.value.trim();
    const username = els.signupUsername.value.trim();
    const password = els.signupPassword.value;
    const check = S.validateSignup({ username, password, displayName });
    if (!check.ok) {
      els.signupError.textContent = check.message;
      els.signupError.hidden = false;
      return;
    }
    try {
      const payload = { username, password };
      if (displayName) payload.display_name = displayName;
      const response = await fetchWithTimeout(`${API_BASE}/auth/signup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const detail = await readErrorDetail(response);
        els.signupError.textContent = S.authErrorMessage("signup", response.status, detail);
        els.signupError.hidden = false;
        return;
      }
      const data = await response.json();
      S.saveSession({ token: data.token, user: data.user });
      els.signupPassword.value = "";
      syncSessionUI();
      els.form.requestSubmit();
    } catch (error) {
      els.signupError.textContent = L.errorForNetwork(error && error.name === "AbortError").message;
      els.signupError.hidden = false;
    }
  }

  async function onLogoutClick() {
    const session = S.getSession();
    try {
      await fetchWithTimeout(`${API_BASE}/auth/logout`, {
        method: "POST",
        headers: S.authHeaders(session),
      });
    } catch (error) {
      // Clear local session even if the server is unreachable.
    }
    S.clearSession();
    syncSessionUI();
    els.results.hidden = true;
    clearMessage();
  }

  async function onSubmit(event) {
    event.preventDefault();
    clearMessage();
    States.clear(els.state);
    const choices = currentChoices();
    const session = S.getSession();

    setLoading(true);
    try {
      const response = await fetchWithTimeout(`${API_BASE}/recommend`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...S.authHeaders(session),
        },
        body: JSON.stringify(
          L.buildPayload({
            isGuest: true,
            filterType: choices.filterType,
            genre: choices.genre,
            mood: choices.mood,
          })
        ),
      });

      if (!response.ok) {
        const detail = await readErrorDetail(response);
        const error = L.errorForStatus(response.status, detail, choices.userId);
        setLoading(false);
        els.results.hidden = true;
        showMessage("error", error.message);
        return;
      }

      const data = await response.json();
      window.DiscoShell.setModel(data);
      const cards = L.toCards(data);
      els.summary.textContent = L.summaryText(choices);
      els.model.textContent = L.modelText(data);
      els.model.hidden = !els.model.textContent;
      setLoading(false);
      if (cards.length === 0) {
        els.results.hidden = true;
        States.empty(els.state, States.messageFor("empty", "shelf"));
        return;
      }
      renderCards(cards);
      els.results.hidden = false;
    } catch (error) {
      setLoading(false);
      showClosed(retrySubmit);
    } finally {
      setLoading(false);
    }
  }

  // Try again after a failed request: fill the selectors first if they are still empty.
  async function retrySubmit() {
    if (els.genre.options.length === 0 && els.mood.options.length === 0) {
      const ok = await loadLists();
      if (!ok) return;
    }
    els.form.requestSubmit();
  }

  // ---------- start ----------

  async function init() {
    els.entryRadios.forEach((radio) => radio.addEventListener("change", updateEntryPanels));
    els.filterRadios.forEach((radio) => radio.addEventListener("change", updateFilterFields));
    els.loginSubmit.addEventListener("click", onLogin);
    els.signupSubmit.addEventListener("click", onSignup);
    els.logoutBtn.addEventListener("click", onLogoutClick);
    els.form.addEventListener("submit", onSubmit);

    syncSessionUI();
    updateEntryPanels();
    updateFilterFields();
    await loadLists();
  }

  // Genres, moods and demo users. If the API is closed, Try again asks again.
  async function loadLists() {
    States.loading(els.state);
    const [genres, moods, demoUsers] = await Promise.all([
      loadList("/genres", "genres"),
      loadList("/moods", "moods"),
      loadList("/auth/demo-users", "demo_users"),
    ]);
    renderDemoUsers(demoUsers);
    if (genres === null && moods === null) {
      showClosed(loadLists);
      return false;
    }
    States.clear(els.state);
    fillSelect(els.genre, (genres || []).slice().sort());
    fillSelect(els.mood, (moods || []).slice().sort());
    return true;
  }

  init();
})();
