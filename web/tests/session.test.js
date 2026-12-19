// Tests for session persistence and auth helpers. Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../js/session.js");

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
}

test("session is saved, kept across reads, and cleared on logout", () => {
  const storage = memoryStorage();
  assert.equal(S.getSession(storage), null);

  const session = { token: "1.abc.sig", user: { id: 1, username: "carla", display_name: "Carla" } };
  S.saveSession(session, storage);

  assert.deepEqual(S.getSession(storage), session);
  assert.deepEqual(S.authHeaders(S.getSession(storage)), { Authorization: "Bearer 1.abc.sig" });

  S.clearSession(storage);
  assert.equal(S.getSession(storage), null);
  assert.deepEqual(S.authHeaders(S.getSession(storage)), {});
});

test("corrupted storage returns null safely", () => {
  const storage = memoryStorage();
  storage.setItem(S.SESSION_KEY, "{not valid json");
  assert.equal(S.getSession(storage), null);
});

test("validateSignup checks username, password length, and display name length", () => {
  assert.deepEqual(S.validateSignup({ username: "carla_99", password: "password123" }), { ok: true });
  assert.deepEqual(
    S.validateSignup({ username: "carla_99", password: "password123", displayName: "Carla López" }),
    { ok: true }
  );

  assert.equal(S.validateSignup({ username: "ab", password: "password123" }).ok, false);
  assert.equal(S.validateSignup({ username: "bad name", password: "password123" }).ok, false);
  assert.equal(S.validateSignup({ username: "carla_99", password: "short" }).ok, false);
  assert.equal(
    S.validateSignup({ username: "carla_99", password: "password123", displayName: "A".repeat(21) }).ok,
    false
  );
});

test("authErrorMessage gives clear messages for wrong login and taken username", () => {
  assert.match(S.authErrorMessage("login", 401, ""), /wrong username or password/i);
  assert.match(S.authErrorMessage("signup", 409, ""), /already taken/i);
  assert.equal(S.authErrorMessage("signup", 422, "Password too short"), "Password too short");
  assert.match(S.authErrorMessage("demo", 404, ""), /demo user/i);
});

test("welcomeText prefers display_name and falls back to username", () => {
  assert.equal(S.welcomeText({ username: "carla_99", display_name: "Carla" }), "Signed in as Carla");
  assert.equal(S.welcomeText({ username: "carla_99" }), "Signed in as carla_99");
  assert.equal(S.welcomeText(null), "");
});
