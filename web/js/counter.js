/*
 * Counter helpers of Videoclub Disco Loco (members.html, 01_DESIGN.md §7).
 *
 * Pure logic, no DOM and no fetch:
 *   validateApplication(form)  field errors of the "Become a member" form, the
 *                              same rules as the store (js/member.js), plus
 *                              "Repeat password"; {} when the form is good
 *   fieldErrorsFrom(error, action)
 *                              a store error { status, detail, field } as field
 *                              errors for the form (409 -> "That username is taken")
 *   fanLayout(n)               rotation and offset of each card of the fan
 *   avatarLabel(id)            "Fox avatar", "3D glasses avatar"
 *   welcomeText(member)        "Welcome back, Carla"
 *   entryView(member)          what the entry sign shows now: { signedIn, welcome } (read again whenever the member changes)
 *   carryParams(href, search)  a link to another page that keeps ?store= and ?api=
 *
 * Works in the browser as window.DiscoCounter and in Node with require() for the tests.
 */
(function (root) {
  "use strict";

  const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
  const NAME_MAX = 20;
  const PASSWORD_MIN = 8;

  /** The texts shown next to the fields (same as js/member.js where both check). */
  const MESSAGES = Object.freeze({
    nameTooLong: "Name on card must be at most 20 characters.",
    username: "Username must be 3 to 20 characters: letters, numbers and _.",
    password: "Password must be at least 8 characters long.",
    repeat: "Passwords do not match.",
    taken: "That username is taken.",
    wrongLogin: "Wrong username or password.",
    noUsername: "Please enter your username.",
    noPassword: "Please enter your password.",
  });

  // Form field ids. The API names its fields like the store; card_style is the Room field.
  const FIELDS = ["display_name", "username", "password", "password2", "card_style", "avatar"];

  /**
   * Checks the application form: { display_name, username, password, password2 }.
   * Returns { field: message } for every field with a problem, or {}.
   */
  function validateApplication(form) {
    const data = form || {};
    const errors = {};
    const name = String(data.display_name == null ? "" : data.display_name).trim();
    if (name.length > NAME_MAX) errors.display_name = MESSAGES.nameTooLong;
    const username = String(data.username == null ? "" : data.username).trim();
    if (!USERNAME_RE.test(username)) errors.username = MESSAGES.username;
    const password = String(data.password == null ? "" : data.password);
    if (password.length < PASSWORD_MIN) errors.password = MESSAGES.password;
    const repeat = String(data.password2 == null ? "" : data.password2);
    if (repeat !== password) errors.password2 = MESSAGES.repeat;
    return errors;
  }

  /**
   * A store error as errors for the form: { field: message }, or { form: message }
   * when it is not about one field. action: "signup" or "signin".
   */
  function fieldErrorsFrom(error, action) {
    const e = error || {};
    const detail = String(e.detail || "Something went wrong. Please try again.");
    if (action === "signup" && e.status === 409) return { username: MESSAGES.taken };
    if (action === "signin" && e.status === 401) return { password: MESSAGES.wrongLogin };
    if (e.field && FIELDS.includes(e.field)) return { [e.field]: detail };
    return { form: detail };
  }

  /**
   * The fan of n cards: for each card, from left to right,
   *   rotate  degrees (negative = turned left), symmetric around the middle card
   *   x       offset from the centre, in % of the card width
   *   y       px down: the outer cards sit lower, like cards held in a hand
   * At most 18 degrees for the outer cards.
   */
  function fanLayout(n) {
    const count = Number.isInteger(n) && n > 0 ? n : 0;
    if (!count) return [];
    const middle = (count - 1) / 2;
    const step = count > 1 ? Math.min(7, 36 / (count - 1)) : 0;
    const spread = count > 1 ? Math.min(36, 180 / (count - 1)) : 0;
    const round = (v) => Math.round(v * 100) / 100 || 0; // no -0
    return Array.from({ length: count }, (_, i) => {
      const k = i - middle;
      return {
        rotate: round(k * step),
        x: round(k * spread),
        y: round(k * k * 4),
      };
    });
  }

  /** "fox" -> "Fox avatar", "3d-glasses" -> "3D glasses avatar". */
  function avatarLabel(id) {
    const words = String(id || "")
      .trim()
      .toLowerCase()
      .split("-")
      .filter(Boolean)
      .map((w) => (w === "3d" ? "3D" : w));
    if (!words.length) return "Avatar";
    const text = words.join(" ");
    return `${text.charAt(0).toUpperCase()}${text.slice(1)} avatar`;
  }

  /** "Welcome back, Carla" (display name, or the username). */
  function welcomeText(member) {
    const m = member || {};
    const name = String(m.display_name || "").trim() || String(m.username || "").trim();
    return name ? `Welcome back, ${name}` : "Welcome back";
  }

  /** What the entry sign over the street shows for the member who is signed in now (null: a guest). */
  function entryView(member) {
    return member ? { signedIn: true, welcome: welcomeText(member) } : { signedIn: false, welcome: "" };
  }

  /**
   * A link to another page of the shop that keeps the test switches of this
   * address (?store=mock, ?api=…). Other parameters and the #hash of href stay.
   */
  function carryParams(href, search) {
    const from = new URLSearchParams(search || "");
    const [pathAndQuery, hash] = String(href || "").split("#");
    const [path, query] = pathAndQuery.split("?");
    const params = new URLSearchParams(query || "");
    ["store", "api"].forEach((key) => {
      const value = from.get(key);
      if (value && !params.has(key)) params.set(key, value);
    });
    const text = params.toString();
    return `${path}${text ? `?${text}` : ""}${hash != null ? `#${hash}` : ""}`;
  }

  const api = {
    MESSAGES,
    NAME_MAX,
    PASSWORD_MIN,
    validateApplication,
    fieldErrorsFrom,
    fanLayout,
    avatarLabel,
    welcomeText,
    entryView,
    carryParams,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.DiscoCounter = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
