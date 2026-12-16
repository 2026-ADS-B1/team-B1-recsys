/*
 * Session persistence, auth validation, and friendly auth messages (US6.11 / #189).
 *
 * Works in the browser (as window.RecsysSession) and in Node (module.exports)
 * so it can be tested with `node --test web/tests/*.test.js`.
 */
(function (root) {
  "use strict";

  const SESSION_KEY = "recsys.session";
  const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;

  function defaultStorage() {
    try {
      if (typeof localStorage !== "undefined") return localStorage;
    } catch (e) {
      return null;
    }
    return null;
  }

  /** Read the active { token, user } session, or null when browsing as a guest. */
  function getSession(storage) {
    const store = storage !== undefined ? storage : defaultStorage();
    if (!store) return null;
    try {
      const raw = store.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.token !== "string" || !parsed.token || !parsed.user) {
        return null;
      }
      return parsed;
    } catch (e) {
      return null;
    }
  }

  /** Persist { token, user } so the session survives moving between pages. */
  function saveSession(session, storage) {
    const store = storage !== undefined ? storage : defaultStorage();
    if (!store || !session || !session.token || !session.user) return null;
    store.setItem(SESSION_KEY, JSON.stringify({ token: session.token, user: session.user }));
    return session;
  }

  /** End the current session (called on log out). */
  function clearSession(storage) {
    const store = storage !== undefined ? storage : defaultStorage();
    if (!store) return;
    store.removeItem(SESSION_KEY);
  }

  /** Authorization header for authenticated API calls, or {} for a guest. */
  function authHeaders(session) {
    if (!session || !session.token) return {};
    return { Authorization: `Bearer ${session.token}` };
  }

  /** Client-side check before sending POST /auth/signup. */
  function validateSignup({ username, password, displayName } = {}) {
    const user = String(username || "");
    if (!USERNAME_RE.test(user)) {
      return {
        ok: false,
        message: "Username must be 3 to 20 characters using only letters, numbers, and _ (no spaces).",
      };
    }
    const pass = String(password || "");
    if (pass.length < 8) {
      return {
        ok: false,
        message: "Password must be at least 8 characters long.",
      };
    }
    const name = displayName ? String(displayName).trim() : "";
    if (name.length > 20) {
      return {
        ok: false,
        message: "Name on card must be at most 20 characters.",
      };
    }
    return { ok: true };
  }

  /** Friendly message for /auth/* error responses. */
  function authErrorMessage(action, status, detail) {
    if (action === "login" && status === 401) {
      return "Wrong username or password. Please check your credentials and try again.";
    }
    if (action === "signup" && status === 409) {
      return "That username is already taken. Please choose another one.";
    }
    if (action === "signup" && status === 422) {
      return (
        detail ||
        "Please check your username (3–20 letters, numbers or _) and password (at least 8 characters)."
      );
    }
    if (action === "demo" && status === 404) {
      return "That demo user is not available right now.";
    }
    return detail || "Something went wrong. Please try again.";
  }

  /** Greeting shown in the top bar and signed-in banner. */
  function welcomeText(user) {
    if (!user) return "";
    const name = user.display_name || user.username || "Member";
    return `Signed in as ${name}`;
  }

  /** Render the current session status + Log out button in the top bar on any page. */
  function renderTopbarSession(container, { apiBase = "", onLogout } = {}) {
    if (!container || typeof document === "undefined") return;
    const session = getSession();
    container.innerHTML = "";
    if (!session) {
      const badge = document.createElement("span");
      badge.className = "topbar__guest";
      badge.textContent = "Guest";
      container.appendChild(badge);
      return;
    }

    const who = document.createElement("span");
    who.className = "topbar__user";
    who.textContent = session.user.display_name || session.user.username;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "button button--ghost button--sm";
    btn.textContent = "Log out";
    btn.addEventListener("click", async () => {
      try {
        await fetch(`${apiBase}/auth/logout`, {
          method: "POST",
          headers: authHeaders(session),
        });
      } catch (e) {
        // Clear local session even if the server is unreachable.
      }
      clearSession();
      renderTopbarSession(container, { apiBase, onLogout });
      if (typeof onLogout === "function") onLogout();
    });

    container.append(who, btn);
  }

  const api = {
    SESSION_KEY,
    getSession,
    saveSession,
    clearSession,
    authHeaders,
    validateSignup,
    authErrorMessage,
    welcomeText,
    renderTopbarSession,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.RecsysSession = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
