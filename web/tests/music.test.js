// Tests of the pure helpers of js/music.js (no Web Audio here) and of audio/tracks.json.
// Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const M = require("../js/music.js");
const Rooms = require("../js/rooms.js");

const WEB = path.join(__dirname, "..");
const tracks = JSON.parse(fs.readFileSync(path.join(WEB, "audio", "tracks.json"), "utf8"));

test("a themed room has its own flavour, plain rooms and guests share the general one", () => {
  ["coquette", "noir", "haunted", "punk", "cottage", "retro-platformer", "retro-maze"].forEach((id) => {
    assert.equal(M.flavourFor(id), id);
  });
  ["walnut", "ebony", "cherry", "linen", "lavender", "", null, undefined, "not-a-room"].forEach((id) => {
    assert.equal(M.flavourFor(id), "general");
  });
  assert.equal(M.flavourFor(" Noir "), "noir");
});

test("the street mix is muffled and quiet, the shop is open", () => {
  const street = M.mixFor("street", "night");
  assert.equal(street.cutoff, 600);
  assert.equal(street.gainDb, -8);
  assert.ok(street.rain > 0 && street.traffic > 0);
  assert.equal(M.mixFor("window", "night").cutoff, 1200);
  assert.equal(M.mixFor("counter", "night").gainDb, -2);
  assert.equal(M.mixFor("shelf", "night").gainDb, 0);
  assert.equal(M.mixFor("aisle", "night").gainDb, 0);
  assert.ok(M.mixFor("shelf", "night").cutoff >= 10000);
});

test("Your films is more intimate: quieter, more reverb, softer drums", () => {
  const corner = M.mixFor("corner", "night");
  const shelf = M.mixFor("shelf", "night");
  assert.equal(corner.gainDb, -3);
  assert.ok(corner.reverb > shelf.reverb);
  assert.ok(corner.drums < shelf.drums);
});

test("the shop has no street sounds", () => {
  ["counter", "shelf", "aisle", "corner"].forEach((place) => {
    const mix = M.mixFor(place, "night");
    assert.equal(mix.rain + mix.traffic + mix.birds, 0);
  });
});

test("rain only at night, birds only by day, outside", () => {
  const night = M.mixFor("street", "night");
  const day = M.mixFor("street", "day");
  assert.ok(night.rain > 0 && night.birds === 0);
  assert.ok(day.rain === 0 && day.birds > 0);
  assert.equal(M.mixFor("shelf", "day").birds, 0);
});

test("night is darker and wetter than day", () => {
  ["street", "window", "shelf", "corner"].forEach((place) => {
    const night = M.mixFor(place, "night");
    const day = M.mixFor(place, "day");
    assert.ok(night.cutoff < day.cutoff, place);
    assert.ok(night.reverb > day.reverb, place);
  });
});

test("an unknown place gets the shelf mix and an unknown mode is night", () => {
  assert.deepEqual(M.mixFor("moon", "night"), M.mixFor("shelf", "night"));
  assert.deepEqual(M.mixFor("street"), M.mixFor("street", "night"));
});

test("each 2D page has a place", () => {
  assert.equal(M.placeOfPage("/index.html"), "street");
  assert.equal(M.placeOfPage("/"), "street");
  assert.equal(M.placeOfPage("/shelf.html"), "shelf");
  assert.equal(M.placeOfPage("/catalogue.html"), "aisle");
  assert.equal(M.placeOfPage("/films.html"), "corner");
  assert.equal(M.placeOfPage("/members.html"), "counter");
});

test("the crossfade is equal power: the sum of the squares stays 1", () => {
  assert.deepEqual(M.crossfadeGains(0, 2), { out: 1, in: 0 });
  const end = M.crossfadeGains(2, 2);
  assert.ok(Math.abs(end.out) < 1e-9 && end.in === 1);
  for (const t of [0.3, 0.8, 1, 1.7]) {
    const g = M.crossfadeGains(t, 2);
    assert.ok(Math.abs(g.out * g.out + g.in * g.in - 1) < 1e-9);
  }
  const mid = M.crossfadeGains(1, 2);
  assert.ok(Math.abs(mid.out - mid.in) < 1e-9);
});

test("the crossfade stays between 0 and 1 outside its time and never divides by zero", () => {
  assert.deepEqual(M.crossfadeGains(-5, 2), { out: 1, in: 0 });
  const after = M.crossfadeGains(9, 2);
  assert.ok(after.in === 1 && Math.abs(after.out) < 1e-9);
  assert.equal(M.crossfadeGains(1, 0).in, 1);
});

test("a ramp goes straight from one value to the other and stops at the ends", () => {
  assert.equal(M.rampValues(0, 10, 0, 4), 0);
  assert.equal(M.rampValues(0, 10, 1, 4), 2.5);
  assert.equal(M.rampValues(10, 0, 3, 4), 2.5);
  assert.equal(M.rampValues(0, 10, 4, 4), 10);
  assert.equal(M.rampValues(0, 10, 99, 4), 10);
  assert.equal(M.rampValues(0, 10, -3, 4), 0);
  assert.equal(M.rampValues(3, 7, 1, 0), 7);
});

test("tracks.json has every room and every entry is valid", () => {
  const result = M.validateTracks(tracks, Rooms.ROOMS);
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
});

test("a missing flavour or a broken entry is reported", () => {
  const withoutNoir = { tracks: { ...tracks.tracks } };
  delete withoutNoir.tracks.noir;
  const missing = M.validateTracks(withoutNoir, Rooms.ROOMS);
  assert.equal(missing.ok, false);
  assert.ok(missing.errors.some((e) => e.startsWith("noir")));

  const broken = JSON.parse(JSON.stringify(tracks));
  broken.tracks.punk.preset.tempo = 400;
  broken.tracks.cottage.preset.progression[1] = "H#9";
  broken.tracks.haunted.preset.drums = "polka";
  const result = M.validateTracks(broken, ["punk", "cottage", "haunted"]);
  assert.equal(result.ok, false);
  ["punk", "cottage", "haunted"].forEach((id) => assert.ok(result.errors.some((e) => e.startsWith(id)), id));
  assert.equal(M.validateTracks(null, []).ok, false);
});

test("a plain room needs only the general entry", () => {
  const onlyGeneral = { tracks: { general: tracks.tracks.general } };
  assert.equal(M.validateTracks(onlyGeneral, ["walnut", "ebony", { id: "linen" }]).ok, true);
  assert.equal(M.validateTracks(onlyGeneral, ["noir"]).ok, false);
});

test("a file entry needs a path in audio/ and a credit", () => {
  const good = { type: "file", src: "audio/rain-cafe.mp3", credit: "Someone, CC0, https://example.org" };
  assert.deepEqual(M.validEntry(good), []);
  assert.ok(M.validEntry({ ...good, credit: "" }).length > 0);
  assert.ok(M.validEntry({ ...good, src: "https://example.org/x.mp3" }).length > 0);
  assert.ok(M.validEntry({ ...good, src: "audio/../secret.mp3" }).length > 0);
  assert.ok(M.validEntry({ type: "stream" }).length > 0);
});

test("the footer says the music is generated, or credits the files", () => {
  assert.equal(M.creditLine(tracks.tracks), "Music generated in your browser");
  const withFile = { ...tracks.tracks, noir: { type: "file", src: "audio/noir.mp3", credit: "A. Writer, CC0" } };
  const line = M.creditLine(withFile);
  assert.ok(line.includes("A. Writer, CC0"));
  assert.ok(line.includes("generated in your browser"));
  assert.equal(M.creditLine({ general: { type: "file", src: "audio/a.mp3", credit: "A, CC0" } }), "Music: A, CC0");
});

test("chord names become notes", () => {
  assert.deepEqual(M.parseChord("Dmaj7").intervals, [0, 4, 7, 11]);
  assert.equal(M.parseChord("Dmaj7").pc, 2);
  assert.equal(M.parseChord("Bbmaj7").pc, 10);
  assert.equal(M.parseChord("B♭maj7").pc, 10);
  assert.equal(M.parseChord("Bm7").pc, 11);
  assert.equal(M.parseChord("D/F#").bassPc, 6);
  assert.equal(M.parseChord("Am(add9)").quality, "m(add9)");
  assert.equal(M.parseChord("H7"), null);
  assert.equal(M.parseChord("Cfoo"), null);
});

test("every room's pattern is 8 bars, seeded and the same every time", () => {
  Object.entries(tracks.tracks).forEach(([id, entry]) => {
    const a = M.buildPattern(entry.preset);
    const b = M.buildPattern(entry.preset);
    assert.equal(a.steps.length, 128, id);
    assert.deepEqual(a, b, id);
    assert.ok(a.steps.some((s) => Object.keys(s.drums).length), `${id} has drums`);
    assert.ok(a.steps.some((s) => s.bass), `${id} has a bass`);
  });
  const changed = M.buildPattern({ ...tracks.tracks.coquette.preset, seed: 999 });
  assert.notDeepEqual(changed, M.buildPattern(tracks.tracks.coquette.preset));
});

test("melody and arpeggio notes are always chord tones", () => {
  Object.entries(tracks.tracks).forEach(([id, entry]) => {
    const pattern = M.buildPattern(entry.preset);
    pattern.steps.forEach((step, i) => {
      const chord = pattern.chords[Math.floor(i / 32)];
      const allowed = chord.notes.map((n) => n % 12);
      step.lead.forEach((n) => assert.ok(allowed.includes(n.midi % 12), `${id} lead at step ${i}`));
      if (step.arp) assert.ok(allowed.includes(step.arp.midi % 12), `${id} arp at step ${i}`);
    });
  });
});

test("each room is built from the voices the design names", () => {
  const p = (id) => tracks.tracks[id].preset;
  assert.equal(p("general").tempo, 78);
  assert.equal(p("coquette").lead, "musicbox");
  assert.equal(p("noir").bass, "walking");
  assert.equal(p("noir").texture, "rain");
  assert.equal(p("haunted").lead, "theremin");
  assert.equal(p("haunted").drums, "halftime");
  assert.equal(p("punk").chords, "stab");
  assert.equal(p("cottage").arp, "pluck");
  assert.equal(p("cottage").drums, "shaker");
  assert.equal(p("retro-platformer").lead, "pulse");
  assert.equal(p("retro-maze").bass, "triangle");
  assert.equal(p("retro-maze").texture, "bitcrush");
  const tempos = Object.values(tracks.tracks).map((t) => t.preset.tempo);
  assert.ok(Math.min(...tempos) >= 66 && Math.max(...tempos) <= 90, "all lo-fi tempos, one shop");
});

test("the swing delays the off-beat eighth notes a little, and the loop is 8 bars long", () => {
  assert.equal(M.stepOffset(0, 78, 0.55), 0);
  const beat = 60 / 78;
  assert.ok(Math.abs(M.stepOffset(2, 78, 0.55) - 0.55 * beat) < 1e-9);
  assert.ok(Math.abs(M.stepOffset(4, 78, 0.55) - beat) < 1e-9);
  assert.ok(Math.abs(M.loopSeconds(78) - 32 * beat) < 1e-9);
  let last = -1;
  for (let i = 0; i < 128; i++) {
    const t = M.stepOffset(i, 78, 0.55);
    assert.ok(t > last);
    last = t;
  }
  assert.ok(last < M.loopSeconds(78));
});

test("the master level is about -18 dB", () => {
  assert.equal(M.MASTER_DB, -18);
  assert.ok(Math.abs(M.dbToGain(-18) - 0.126) < 0.001);
  assert.equal(M.dbToGain(0), 1);
});

test("the speaker choice is kept in the tab and bad data means off", () => {
  const data = {};
  const storage = { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => (data[k] = v) };
  assert.deepEqual(M.readSaved(storage), { on: false });
  assert.equal(M.writeSaved(storage, true), true);
  assert.deepEqual(M.readSaved(storage), { on: true });
  M.writeSaved(storage, false);
  assert.deepEqual(M.readSaved(storage), { on: false });
  data[M.SAVE_KEY] = "not json";
  assert.deepEqual(M.readSaved(storage), { on: false });
  assert.deepEqual(M.readSaved(null), { on: false });
  assert.equal(M.writeSaved({ setItem() { throw new Error("private mode"); } }, true), false);
});

test("every page with the header loads the music after the theme and before the shell", () => {
  fs.readdirSync(WEB)
    .filter((name) => name.endsWith(".html"))
    .forEach((name) => {
      const html = fs.readFileSync(path.join(WEB, name), "utf8");
      if (!html.includes("js/shell.js")) return;
      const at = (file) => html.indexOf(`js/${file}?v=`);
      assert.ok(at("music.js") > at("theme.js") && at("music.js") < at("shell.js"), name);
      assert.ok(at("music.js") > at("config.js"), name);
    });
});
