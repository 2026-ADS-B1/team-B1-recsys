// Tests of the pure helpers of the card editor (js/card-editor.js). Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const E = require("../js/card-editor.js");

const member = { display_name: "Carla", username: "carla", card_style: "ebony", avatar: "fox" };

test("nothing changed: nothing to send", () => {
  assert.deepEqual(E.changesFrom({ display_name: "Carla", card_style: "ebony", avatar: "fox" }, member, "ebony"), {});
});

test("only the fields that changed are sent", () => {
  assert.deepEqual(E.changesFrom({ display_name: "Carla P", card_style: "ebony", avatar: "fox" }, member, "ebony"), { display_name: "Carla P" });
  assert.deepEqual(E.changesFrom({ display_name: "Carla", card_style: "noir", avatar: "owl" }, member, "ebony"), { card_style: "noir", avatar: "owl" });
});

test("a room that is shown as Walnut is only sent when another one is picked", () => {
  const odd = { ...member, card_style: "some-future-room" };
  assert.deepEqual(E.changesFrom({ display_name: "Carla", card_style: "walnut", avatar: "fox" }, odd, "walnut"), {});
  assert.deepEqual(E.changesFrom({ display_name: "Carla", card_style: "linen", avatar: "fox" }, odd, "walnut"), { card_style: "linen" });
});

test("an emptied name is sent as an empty name (the card then shows the username)", () => {
  assert.deepEqual(E.changesFrom({ display_name: "", card_style: "ebony", avatar: "fox" }, member, "ebony"), { display_name: "" });
});

test("the preview card shows the choices of the form, and the username when the name is empty", () => {
  const shown = E.previewMember(member, { display_name: "", card_style: "noir", avatar: "owl" }, "Loves thrillers");
  assert.equal(shown.display_name, "carla");
  assert.equal(shown.card_style, "noir");
  assert.equal(shown.avatar, "owl");
  assert.equal(shown.taste, "Loves thrillers");
  assert.equal(member.card_style, "ebony"); // the member itself is not changed
  assert.equal(E.previewMember(member, { display_name: "Cá", card_style: "ebony", avatar: "fox" }).display_name, "Cá");
});

test("favourite genres: from 1 to 5", () => {
  assert.equal(E.genresValid([]), false);
  assert.equal(E.genresValid(["Drama"]), true);
  assert.equal(E.genresValid(["a", "b", "c", "d", "e"]), true);
  assert.equal(E.genresValid(["a", "b", "c", "d", "e", "f"]), false);
  assert.equal(E.genresValid(null), false);
});
