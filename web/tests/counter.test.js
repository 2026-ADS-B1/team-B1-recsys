// Tests of the counter helpers (js/counter.js). Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../js/counter.js");
const Member = require("../js/member.js");

const GOOD = { display_name: "Lola", username: "lola_01", password: "popcorn123", password2: "popcorn123" };

// ---------- validateApplication ----------

test("a good application form has no errors", () => {
  assert.deepEqual(C.validateApplication(GOOD), {});
  assert.deepEqual(C.validateApplication({ ...GOOD, display_name: "" }), {});
});

test("a bad username, a short password and different passwords give one error per field", () => {
  const errors = C.validateApplication({ display_name: "", username: "lo la", password: "short", password2: "shorter" });
  assert.deepEqual(errors, {
    username: C.MESSAGES.username,
    password: C.MESSAGES.password,
    password2: "Passwords do not match.",
  });
});

test("the username needs 3 to 20 letters, numbers or _", () => {
  ["ab", "a".repeat(21), "lola!", "lóla", ""].forEach((username) => {
    assert.ok(C.validateApplication({ ...GOOD, username }).username, username);
  });
  ["abc", "a".repeat(20), "Lola_99"].forEach((username) => {
    assert.equal(C.validateApplication({ ...GOOD, username }).username, undefined, username);
  });
});

test("the name on the card is optional and at most 20 characters (spaces around do not count)", () => {
  assert.equal(C.validateApplication({ ...GOOD, display_name: "x".repeat(21) }).display_name, C.MESSAGES.nameTooLong);
  assert.deepEqual(C.validateApplication({ ...GOOD, display_name: `  ${"x".repeat(20)}  ` }), {});
});

test("the form checks the same rules as the store for name, username and password", () => {
  const cases = [
    GOOD,
    { ...GOOD, username: "ab" },
    { ...GOOD, username: "with space" },
    { ...GOOD, password: "1234567", password2: "1234567" },
    { ...GOOD, display_name: "y".repeat(21) },
  ];
  cases.forEach((form) => {
    const pageSaysOk = Object.keys(C.validateApplication(form)).length === 0;
    let storeSaysOk = true;
    try {
      Member.validateSignUp(form);
    } catch (e) {
      storeSaysOk = false;
      assert.equal(C.validateApplication(form)[e.field], e.detail, JSON.stringify(form));
    }
    assert.equal(pageSaysOk, storeSaysOk, JSON.stringify(form));
  });
});

// ---------- fieldErrorsFrom ----------

test("a 409 on sign up says the username is taken, next to the username", () => {
  assert.deepEqual(C.fieldErrorsFrom({ status: 409, detail: "Username already exists" }, "signup"), {
    username: "That username is taken.",
  });
});

test("a 401 on sign in says wrong username or password, under the password", () => {
  assert.deepEqual(C.fieldErrorsFrom({ status: 401, detail: "Invalid credentials" }, "signin"), {
    password: "Wrong username or password.",
  });
});

test("an error about one field goes next to that field, others go under the form", () => {
  assert.deepEqual(C.fieldErrorsFrom({ status: 422, detail: "Too long.", field: "display_name" }, "signup"), {
    display_name: "Too long.",
  });
  assert.deepEqual(C.fieldErrorsFrom({ status: 422, detail: "Odd.", field: "body" }, "signup"), { form: "Odd." });
  assert.deepEqual(C.fieldErrorsFrom({ status: 0, detail: "Be kind, rewind." }, "signin"), { form: "Be kind, rewind." });
  assert.ok(C.fieldErrorsFrom(null, "signup").form);
});

// ---------- fanLayout ----------

test("the fan is symmetric: the left cards turn left, the right cards turn right", () => {
  const fan = C.fanLayout(6);
  assert.equal(fan.length, 6);
  fan.forEach((card, i) => {
    const mirror = fan[fan.length - 1 - i];
    assert.equal(card.rotate, -mirror.rotate);
    assert.equal(card.x, -mirror.x);
    assert.equal(card.y, mirror.y);
  });
  assert.ok(fan[0].rotate < 0 && fan[5].rotate > 0);
});

test("the fan goes from left to right and the outer cards sit lower", () => {
  const fan = C.fanLayout(6);
  for (let i = 1; i < fan.length; i += 1) {
    assert.ok(fan[i].rotate > fan[i - 1].rotate);
    assert.ok(fan[i].x > fan[i - 1].x);
  }
  assert.ok(fan[0].y > fan[2].y);
});

test("with an odd number of cards the middle one stands straight", () => {
  assert.deepEqual(C.fanLayout(5)[2], { rotate: 0, x: 0, y: 0 });
  assert.deepEqual(C.fanLayout(1), [{ rotate: 0, x: 0, y: 0 }]);
});

test("the outer cards never turn more than 18 degrees, even with many cards", () => {
  [2, 6, 12, 30].forEach((n) => {
    C.fanLayout(n).forEach((card) => assert.ok(Math.abs(card.rotate) <= 18, `${n}: ${card.rotate}`));
  });
});

test("no cards give an empty fan", () => {
  assert.deepEqual(C.fanLayout(0), []);
  assert.deepEqual(C.fanLayout(-2), []);
  assert.deepEqual(C.fanLayout("6"), []);
});

// ---------- small texts ----------

test("each avatar has a label with its name, for the picker without names", () => {
  assert.equal(C.avatarLabel("fox"), "Fox avatar");
  assert.equal(C.avatarLabel("3d-glasses"), "3D glasses avatar");
  assert.equal(C.avatarLabel("rain-cloud"), "Rain cloud avatar");
  Member.AVATARS.forEach((id) => assert.match(C.avatarLabel(id), /^[A-Z0-9].* avatar$/));
  assert.equal(new Set(Member.AVATARS.map(C.avatarLabel)).size, Member.AVATARS.length);
});

test("the welcome toast uses the display name, or the username", () => {
  assert.equal(C.welcomeText({ display_name: "Tiziano", username: "tiziano" }), "Welcome back, Tiziano");
  assert.equal(C.welcomeText({ display_name: "", username: "lola_01" }), "Welcome back, lola_01");
  assert.equal(C.welcomeText(null), "Welcome back");
});

// ---------- carryParams ----------

test("links to other pages keep ?store= and ?api= of this address", () => {
  assert.equal(C.carryParams("shelf.html", "?store=mock"), "shelf.html?store=mock");
  assert.equal(
    C.carryParams("members.html#sign-in", "?api=http://localhost:8000&store=mock&room=cherry"),
    "members.html?store=mock&api=http%3A%2F%2Flocalhost%3A8000#sign-in"
  );
});

test("links stay as they are when there is nothing to keep", () => {
  assert.equal(C.carryParams("shelf.html", ""), "shelf.html");
  assert.equal(C.carryParams("members.html#join", "?room=linen"), "members.html#join");
  assert.equal(C.carryParams("shelf.html?store=api", "?store=mock"), "shelf.html?store=api");
});

test("the entry sign follows the member: sign in, switch member, sign out", () => {
  const didac = { id: 1, display_name: "Dídac", username: "didac" };
  const carla = { id: 2, display_name: "Carla", username: "carla" };
  assert.deepEqual(C.entryView(didac), { signedIn: true, welcome: "Welcome back, Dídac" });
  assert.deepEqual(C.entryView(carla), { signedIn: true, welcome: "Welcome back, Carla" });
  assert.deepEqual(C.entryView(null), { signedIn: false, welcome: "" });
  assert.equal(C.entryView(undefined).signedIn, false);
  // the name on the card can change while the member stays the same
  assert.equal(C.entryView({ ...carla, display_name: "Carla P" }).welcome, "Welcome back, Carla P");
});
