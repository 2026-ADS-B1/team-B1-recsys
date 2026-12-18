/*
 * Lo-fi music of Videoclub Disco Loco (01_DESIGN.md §13), made in the browser with Web Audio.
 * No audio files, no network request for audio, no library. Everything is original.
 *
 * The music follows two things, and only these:
 *   the ROOM of the member  -> the flavour (tempo, key, chords, voices, one texture layer)
 *   the PLACE you are in    -> the mix (filter, level, reverb, drums, street ambience)
 * It does NOT follow mood or genre filters.
 *
 *   DiscoMusic.toggle()                 the header speaker: on / off (off by default)
 *   DiscoMusic.setRoom(roomId)          crossfades (2 s) to the flavour of that room
 *   DiscoMusic.setPlace(place, s, o)    the mix of a place, ramped over s seconds (o.delay: wait first)
 *   DiscoMusic.setMode("day"|"night")   a touch brighter by day, darker and wetter at night
 *   DiscoMusic.duck(true|false)         -6 dB while a DVD case is open, back over 0.8 s
 *   DiscoMusic.doorBell()               the little bell on the shop door
 *   DiscoMusic.counterBell()            the brass bell on the desk
 *   DiscoMusic.state()                  { on, blocked, flavour, place, credit }
 * and the event "disco:music" (detail = state()) when any of this changes.
 *
 * The flavours are in audio/tracks.json (one entry per flavour: "general" and the 7 themed rooms).
 * An entry is { type: "generated", preset } or { type: "file", src, credit } (a royalty-free file
 * that replaces a generated flavour; see web/README.md).
 *
 * The pure helpers (flavourFor, mixFor, validateTracks, crossfadeGains, rampValues, parseChord,
 * buildPattern, ...) are also exported for the Node tests; no Web Audio is touched by them.
 * Needs js/config.js; js/theme.js (room and mode) is optional.
 */
(function (root) {
  "use strict";

  // ---------- pure helpers ----------

  const GENERAL = "general";
  const THEMED_FLAVOURS = ["coquette", "noir", "haunted", "punk", "cottage", "retro-platformer", "retro-maze"];
  const PLACES = ["street", "window", "counter", "shelf", "aisle", "corner"];
  const CREDIT_GENERATED = "Music generated in your browser";
  const SAVE_KEY = "disco.music";
  const MASTER_DB = -18;
  const STEPS = 128; // 8 bars of 16 steps
  const STEPS_PER_BAR = 16;

  const LEADS = ["none", "musicbox", "theremin", "pulse"];
  const CHORD_VOICES = ["epiano", "pad", "horn", "stab", "none"];
  const ARPS = ["none", "pluck", "pulse"];
  const BASSES = ["round", "walking", "triangle", "square"];
  const DRUMS = ["boombap", "brush", "jazz", "halftime", "tight", "shaker", "chip"];
  const TEXTURES = ["crackle", "sparkle", "rain", "wind", "hiss", "fire", "bitcrush"];

  function norm(value) {
    return String(value == null ? "" : value).trim().toLowerCase();
  }

  function clamp(n, lo, hi) {
    return Math.min(hi, Math.max(lo, n));
  }

  /** The flavour of a room: a themed room has its own, plain rooms and guests share "general". */
  function flavourFor(roomId) {
    const id = norm(roomId);
    return THEMED_FLAVOURS.includes(id) ? id : GENERAL;
  }

  /** The place of a 2D page (the 3D shop tells its places itself). */
  function placeOfPage(pathname) {
    const page = String(pathname || "").split("/").pop() || "index.html";
    return (
      {
        "index.html": "street",
        "shelf.html": "shelf",
        "catalogue.html": "aisle",
        "films.html": "corner",
        "profile.html": "corner",
        "members.html": "counter",
        "onboarding.html": "shelf",
      }[page] || "shelf"
    );
  }

  // The mix of each place at night (the base). Day is a touch brighter and drier (see mixFor).
  //   cutoff  Hz of the low-pass on the music      gainDb  level of the music
  //   reverb  send to the reverb                    drums   level of the drums (0..1)
  //   rain, traffic, birds  street ambience levels (0..1); cars pass only when traffic is on
  const FULL = 12000;
  const BASE_MIX = {
    street: { cutoff: 600, gainDb: -8, reverb: 0.14, drums: 1, rain: 0.6, traffic: 0.5, birds: 0.5 },
    window: { cutoff: 1200, gainDb: -6, reverb: 0.14, drums: 1, rain: 0.4, traffic: 0.3, birds: 0.35 },
    counter: { cutoff: FULL, gainDb: -2, reverb: 0.18, drums: 1, rain: 0, traffic: 0, birds: 0 },
    shelf: { cutoff: FULL, gainDb: 0, reverb: 0.18, drums: 1, rain: 0, traffic: 0, birds: 0 },
    aisle: { cutoff: FULL, gainDb: 0, reverb: 0.18, drums: 1, rain: 0, traffic: 0, birds: 0 },
    corner: { cutoff: FULL, gainDb: -3, reverb: 0.3, drums: 0.6, rain: 0, traffic: 0, birds: 0 },
  };

  /**
   * The mix of a place for "day" or "night" (anything else is night).
   * Night: darker filter and more reverb, light rain outside. Day: cutoff x1.15, reverb x0.8,
   * a few birds outside instead of the rain.
   */
  function mixFor(place, mode) {
    const base = BASE_MIX[norm(place)] || BASE_MIX.shelf;
    const day = norm(mode) === "day";
    const outside = base.traffic > 0;
    return {
      cutoff: day ? Math.min(20000, Math.round(base.cutoff * 1.15)) : base.cutoff,
      gainDb: base.gainDb,
      reverb: day ? Math.round(base.reverb * 0.8 * 1000) / 1000 : base.reverb,
      drums: base.drums,
      rain: day || !outside ? 0 : base.rain,
      traffic: base.traffic,
      birds: day && outside ? base.birds : 0,
    };
  }

  /** Equal-power crossfade at time t of a fade that lasts duration seconds: { out, in } (0..1). */
  function crossfadeGains(t, duration) {
    const p = duration > 0 ? clamp(t / duration, 0, 1) : 1;
    return { out: Math.cos((p * Math.PI) / 2), in: Math.sin((p * Math.PI) / 2) };
  }

  /** A straight ramp from -> to, read at time t of duration seconds (clamped at both ends). */
  function rampValues(from, to, t, duration) {
    if (!(duration > 0)) return to;
    return from + (to - from) * clamp(t / duration, 0, 1);
  }

  function dbToGain(db) {
    return Math.pow(10, db / 20);
  }

  // ----- chords -----

  const QUALITIES = {
    "": [0, 4, 7],
    m: [0, 3, 7],
    "6": [0, 4, 7, 9],
    m6: [0, 3, 7, 9],
    "7": [0, 4, 7, 10],
    maj7: [0, 4, 7, 11],
    m7: [0, 3, 7, 10],
    "7sus4": [0, 5, 7, 10],
    "7b9": [0, 4, 7, 10, 13],
    add9: [0, 4, 7, 14],
    "m(add9)": [0, 3, 7, 14],
    m9: [0, 3, 7, 10, 14],
    maj9: [0, 4, 7, 11, 14],
  };
  const PITCH_CLASS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

  function pitchClass(letter, accidental) {
    const base = PITCH_CLASS[letter];
    if (base === undefined) return null;
    return (base + (accidental === "#" ? 1 : accidental === "b" ? -1 : 0) + 12) % 12;
  }

  /** "Bbmaj7", "Am(add9)", "D/F#" -> { name, pc, bassPc, quality, intervals } or null. */
  function parseChord(name) {
    const text = String(name == null ? "" : name).replace(/♭/g, "b").replace(/♯/g, "#").trim();
    const m = /^([A-G])([#b]?)([^/]*)(?:\/([A-G])([#b]?))?$/.exec(text);
    if (!m) return null;
    const intervals = QUALITIES[m[3]];
    if (!intervals) return null;
    return {
      name: text,
      pc: pitchClass(m[1], m[2]),
      bassPc: m[4] ? pitchClass(m[4], m[5]) : null,
      quality: m[3],
      intervals: intervals.slice(),
    };
  }

  // ----- seeded patterns -----

  /** A small seeded random generator (0..1), so every room always plays the same melody. */
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Seconds from the start of the loop to step i (0..127): gentle swing on the eighth notes. */
  function stepOffset(i, tempo, swing) {
    const beat = 60 / tempo;
    const s = clamp(swing == null ? 0.55 : swing, 0.5, 0.7);
    const beatIndex = Math.floor(i / 4);
    const sub = i % 4;
    const offsets = [0, (s * beat) / 2, s * beat, s * beat + ((1 - s) * beat) / 2];
    return beatIndex * beat + offsets[sub];
  }

  function loopSeconds(tempo) {
    return (STEPS / 4) * (60 / tempo);
  }

  /** The chord as MIDI notes (root between E3 and D#4) and its bass note. */
  function voicing(chord) {
    let root = 48 + chord.pc;
    if (root < 52) root += 12;
    return {
      root,
      pcs: chord.intervals.map((i) => (chord.pc + i) % 12),
      notes: chord.intervals.map((i) => root + i),
      bass: 36 + (chord.bassPc == null ? chord.pc : chord.bassPc),
    };
  }

  function toneRange(v, lo, hi) {
    const out = [];
    for (let m = lo; m <= hi; m++) if (v.pcs.includes(m % 12)) out.push(m);
    return out;
  }

  const COMP_EPIANO = [
    [[0, 6, 0.8], [7, 3, 0.55], [10, 4, 0.6]],
    [[0, 9, 0.8], [11, 4, 0.55]],
    [[0, 5, 0.8], [6, 2, 0.5], [8, 5, 0.6]],
  ];
  const COMP_STAB = [
    [[0, 2, 0.9], [6, 2, 0.7], [10, 2, 0.8]],
    [[0, 2, 0.9], [3, 2, 0.6], [8, 2, 0.8], [14, 1, 0.6]],
  ];

  function melody(v, rng, count, lo, hi, maxLen) {
    const slots = [0, 2, 3, 6, 8, 10, 12, 14, 16, 18, 19, 22, 24, 26, 28, 30];
    for (let i = slots.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [slots[i], slots[j]] = [slots[j], slots[i]];
    }
    const chosen = slots.slice(0, count).sort((a, b) => a - b);
    const pool = toneRange(v, lo, hi);
    let idx = Math.floor(rng() * pool.length);
    const moves = [-2, -1, -1, 0, 1, 1, 2];
    return chosen.map((k, n) => {
      idx = clamp(idx + moves[Math.floor(rng() * moves.length)], 0, pool.length - 1);
      const next = n + 1 < chosen.length ? chosen[n + 1] : 32;
      return { k, midi: pool[idx], len: Math.max(1, Math.min(maxLen, next - k - 1)), vel: 0.5 + rng() * 0.3 };
    });
  }

  function pingPong(n, length) {
    if (length <= 1) return 0;
    const period = 2 * (length - 1);
    const p = n % period;
    return p < length ? p : period - p;
  }

  function bassBar(kind, v, next, bar, rng) {
    const out = [];
    const r = v.bass;
    const approach = next.bass + (next.bass > r ? -1 : 1);
    if (kind === "walking") {
      const third = r + (v.pcs.includes((r + 3) % 12) ? 3 : 4);
      out.push([0, 4, 0.85, r], [4, 4, 0.65, third], [8, 4, 0.7, r + 7], [12, 4, 0.6, bar === 1 ? approach : r + 5]);
    } else if (kind === "triangle" || kind === "square") {
      out.push([0, 3, 0.9, r], [3, 2, 0.6, r], [6, 2, 0.7, r + 7], [8, 3, 0.8, r], [11, 2, 0.6, r + 12], [14, 2, 0.6, r + 7]);
    } else {
      out.push([0, 6, 0.9, r]);
      out.push(rng() < 0.5 ? [7, 2, 0.5, r + 7] : [7, 2, 0.5, r]);
      out.push([10, 4, 0.75, bar === 0 ? r : r + 7]);
      if (bar === 1) out.push([14, 2, 0.45, approach]);
    }
    return out;
  }

  function drumHits(style, bar, k, rng) {
    const d = {};
    const h = () => 0.8 + rng() * 0.4; // a little human
    const odd = bar % 2 === 1;
    const fill = bar === 7;
    switch (style) {
      case "brush":
        if (k === 0 && !odd) d.kick = 0.5;
        if (k === 10 && odd) d.kick = 0.3;
        if (k === 4 || k === 12) d.snare = 0.5 * h();
        if (k % 2 === 0) d.hat = 0.2 * h();
        break;
      case "jazz":
        if (k % 4 === 0) d.kick = 0.15;
        if ([0, 4, 6, 8, 12, 14].includes(k)) d.ride = (k % 4 === 0 ? 0.5 : 0.35) * h();
        if (k === 4 || k === 12) {
          d.snare = 0.45 * h();
          d.hat = 0.22;
        }
        if (k === 8) d.snare = 0.18;
        break;
      case "halftime":
        if (k === 0) d.kick = 0.9;
        if (k === 10 && !odd) d.kick = 0.6;
        if (k === 8) d.snare = 0.9;
        if (k === 4 || k === 12) d.hat = 0.2 * h();
        break;
      case "tight":
        if (k === 0) d.kick = 1;
        if (k === 6 && !odd) d.kick = 0.7;
        if (k === 10) d.kick = 0.9;
        if (k === 4 || k === 12) d.snare = 0.95;
        if (k % 2 === 0) d.hat = 0.4 * h();
        break;
      case "shaker":
        if (k === 0 && !odd) d.kick = 0.5;
        if (k === 8) d.kick = 0.3;
        if (k === 12 && odd) d.rim = 0.35;
        if (k % 2 === 0) d.shaker = (k % 8 === 0 ? 0.4 : 0.28) * h();
        if (k === 3 || k === 11) d.shaker = 0.08;
        break;
      case "chip":
        if (k === 0) d.kick = 1;
        if (k === 10) d.kick = 0.8;
        if (k === 4 || k === 12) d.snare = 0.8;
        if (k % 2 === 0) d.hat = 0.3;
        break;
      default: // boombap
        if (k === 0) d.kick = 1;
        if (k === 7 && !odd) d.kick = 0.45;
        if (k === 10) d.kick = 0.8;
        if (k === 15 && fill) d.kick = 0.35;
        if (k === 4) d.snare = 0.9;
        if (k === 12) {
          if (bar === 3 || bar === 7) d.rim = 0.7;
          else d.snare = 0.9;
        }
        if (k === 15 && odd) d.snare = 0.2;
        if (k % 2 === 0) d.hat = (k % 4 === 0 ? 0.5 : 0.3) * h();
    }
    return d;
  }

  /**
   * The 8 bars of a preset as 128 steps: { chords, steps }. Each step has
   *   chord { notes, len, vel }|null   bass { midi, len, vel }|null   lead [{ midi, len, vel }]
   *   arp { midi, len, vel }|null      drums { kick, snare, rim, hat, ride, shaker } (0..1)
   * len is in steps. The same preset always gives the same pattern (seeded).
   */
  function buildPattern(preset) {
    const rng = mulberry32(preset.seed || 1);
    const chords = preset.progression.map(parseChord);
    const voiced = chords.map(voicing);
    const steps = Array.from({ length: STEPS }, () => ({ chord: null, bass: null, lead: [], arp: null, drums: {} }));
    const lead = preset.lead || "none";
    const arp = preset.arp || "none";

    voiced.forEach((v, ci) => {
      const next = voiced[(ci + 1) % voiced.length];
      const base = ci * 32;

      // chords
      const voice = preset.chords || "epiano";
      if (voice === "epiano" || voice === "stab") {
        const table = voice === "stab" ? COMP_STAB : COMP_EPIANO;
        for (let bar = 0; bar < 2; bar++) {
          const pattern = voice === "stab" ? table[(bar + Math.floor(rng() * 2)) % 2] : bar === 1 ? table[1] : table[rng() < 0.5 ? 0 : 2];
          pattern.forEach(([k, len, vel]) => {
            const step = steps[base + bar * 16 + k];
            step.chord = { notes: v.notes.slice(), len, vel };
            if (lead === "musicbox") step.lead.push({ midi: v.notes[v.notes.length - 1] + 12, len: Math.min(len, 4), vel: vel * 0.8 });
          });
        }
      } else if (voice === "pad" || voice === "horn") {
        steps[base].chord = { notes: v.notes.slice(0, 4), len: 30, vel: 0.7 };
      }

      // melody
      if (lead === "musicbox") melody(v, rng, 3, 72, 88, 6).forEach((n) => steps[base + n.k].lead.push({ midi: n.midi, len: n.len, vel: n.vel }));
      if (lead === "theremin") melody(v, rng, 2, 69, 84, 14).forEach((n) => steps[base + n.k].lead.push({ midi: n.midi, len: n.len, vel: n.vel }));
      if (lead === "pulse") melody(v, rng, 7, 72, 88, 5).forEach((n) => steps[base + n.k].lead.push({ midi: n.midi, len: n.len, vel: n.vel }));

      // arpeggio
      if (arp !== "none") {
        const sub = toneRange(v, arp === "pluck" ? 55 : 60, 84).slice(0, arp === "pluck" ? 5 : 4);
        for (let k = 0; k < 32; k += 2) {
          if (arp === "pulse" && rng() < 0.1) continue;
          const midi = sub[pingPong(k / 2, sub.length)];
          steps[base + k].arp = { midi, len: arp === "pluck" ? 6 : 2, vel: arp === "pluck" ? (k % 8 === 0 ? 0.6 : 0.42) : 0.4 };
        }
      }

      // bass
      for (let bar = 0; bar < 2; bar++) {
        bassBar(preset.bass || "round", v, next, bar, rng).forEach(([k, len, vel, midi]) => {
          steps[base + bar * 16 + k].bass = { midi, len, vel };
        });
      }
    });

    for (let bar = 0; bar < 8; bar++) {
      for (let k = 0; k < STEPS_PER_BAR; k++) {
        steps[bar * STEPS_PER_BAR + k].drums = drumHits(preset.drums || "boombap", bar, k, rng);
      }
    }
    return { chords: voiced, steps };
  }

  // ----- tracks.json -----

  function validPreset(p) {
    const errors = [];
    if (!p || typeof p !== "object") return ["preset missing"];
    if (!(Number(p.tempo) >= 50 && Number(p.tempo) <= 120)) errors.push("tempo must be 50-120");
    if (!Array.isArray(p.progression) || p.progression.length !== 4 || p.progression.some((c) => !parseChord(c))) {
      errors.push("progression needs 4 valid chords (2 bars each = 8 bars)");
    }
    const oneOf = (key, list) => {
      if (p[key] !== undefined && !list.includes(p[key])) errors.push(`${key} must be one of ${list.join(", ")}`);
    };
    oneOf("chords", CHORD_VOICES);
    oneOf("lead", LEADS);
    oneOf("arp", ARPS);
    oneOf("bass", BASSES);
    oneOf("drums", DRUMS);
    oneOf("texture", TEXTURES);
    if (p.seed !== undefined && !Number.isInteger(p.seed)) errors.push("seed must be a whole number");
    return errors;
  }

  /** The problems of one entry of tracks.json (empty list when it is fine). */
  function validEntry(entry) {
    if (!entry || typeof entry !== "object") return ["entry missing"];
    if (entry.type === "generated") return validPreset(entry.preset);
    if (entry.type === "file") {
      const errors = [];
      if (typeof entry.src !== "string" || !/^audio\/[\w.-]+\.(mp3|ogg|m4a|wav)$/.test(entry.src)) {
        errors.push('src must look like "audio/name.mp3"');
      }
      if (typeof entry.credit !== "string" || !entry.credit.trim()) errors.push("a file needs a credit (author, licence, link)");
      return errors;
    }
    return ['type must be "generated" or "file"'];
  }

  /**
   * Checks the content of audio/tracks.json ({ tracks: { general, coquette, ... } }) against the
   * rooms (ids or { id }): every room must find its flavour, and every entry must be valid.
   * Returns { ok, errors: [text] }.
   */
  function validateTracks(json, rooms) {
    const errors = [];
    const tracks = json && typeof json === "object" ? json.tracks : null;
    if (!tracks || typeof tracks !== "object") return { ok: false, errors: ["tracks missing"] };
    const needed = new Set([GENERAL]);
    (rooms || []).forEach((room) => needed.add(flavourFor(room && typeof room === "object" ? room.id : room)));
    needed.forEach((id) => {
      if (!tracks[id]) errors.push(`${id}: missing`);
    });
    Object.keys(tracks).forEach((id) => {
      if (!tracks[id]) return;
      validEntry(tracks[id]).forEach((problem) => errors.push(`${id}: ${problem}`));
    });
    return { ok: errors.length === 0, errors };
  }

  /** The footer line: "Music generated in your browser", or the credits of the files used. */
  function creditLine(tracks) {
    const entries = Object.values(tracks || {});
    const credits = entries.filter((e) => e && e.type === "file" && e.credit).map((e) => String(e.credit).trim());
    if (!credits.length) return CREDIT_GENERATED;
    const unique = credits.filter((c, i) => credits.indexOf(c) === i);
    const rest = entries.some((e) => e && e.type === "generated");
    return `Music: ${unique.join(" · ")}${rest ? " · Other tracks generated in your browser" : ""}`;
  }

  /** What sessionStorage says about the music: { on }. Errors and nonsense give off. */
  function readSaved(storage) {
    try {
      const data = JSON.parse(storage.getItem(SAVE_KEY));
      return { on: Boolean(data && data.on === true) };
    } catch (e) {
      return { on: false };
    }
  }

  function writeSaved(storage, on) {
    try {
      storage.setItem(SAVE_KEY, JSON.stringify({ on: Boolean(on) }));
      return true;
    } catch (e) {
      return false;
    }
  }

  const helpers = {
    GENERAL,
    THEMED_FLAVOURS,
    PLACES,
    CREDIT_GENERATED,
    SAVE_KEY,
    MASTER_DB,
    STEPS,
    flavourFor,
    placeOfPage,
    mixFor,
    crossfadeGains,
    rampValues,
    dbToGain,
    parseChord,
    mulberry32,
    stepOffset,
    loopSeconds,
    buildPattern,
    validateTracks,
    validEntry,
    creditLine,
    readSaved,
    writeSaved,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = helpers;
    return;
  }

  // ---------- the engine (browser only) ----------

  const Config = root.DiscoConfig || {};
  const AudioCtx = root.AudioContext || root.webkitAudioContext;
  const ownScript = document.currentScript && document.currentScript.src;

  // Used only if audio/tracks.json cannot be read (offline, edited by mistake).
  const FALLBACK = {
    type: "generated",
    preset: {
      tempo: 78,
      swing: 0.55,
      progression: ["Dmaj7", "Bm7", "Gmaj7", "A7sus4"],
      chords: "epiano",
      bass: "round",
      drums: "boombap",
      texture: "crackle",
      seed: 11,
    },
  };

  const E = {
    ctx: null,
    on: false,
    blocked: false,
    tracks: null,
    flavour: GENERAL,
    place: placeOfPage(root.location && root.location.pathname),
    mode: "night",
    player: null,
    ducked: false,
    lastBell: 0,
    placeTimer: null,
    ambTimer: null,
    lastCar: 0,
    gestureArmed: false,
  };

  function storage() {
    try {
      return root.sessionStorage;
    } catch (e) {
      return null;
    }
  }

  function emit() {
    document.dispatchEvent(new CustomEvent("disco:music", { detail: state() }));
  }

  function state() {
    return {
      on: E.on,
      blocked: E.blocked,
      flavour: E.flavour,
      place: E.place,
      credit: creditLine(E.tracks || {}),
    };
  }

  function supported() {
    return Boolean(AudioCtx) && Config.music === true;
  }

  // ----- tracks.json -----

  function tracksUrl() {
    const url = new URL("audio/tracks.json", ownScript ? new URL("../", ownScript) : root.location.href);
    if (ownScript) url.search = new URL(ownScript).search;
    return url.href;
  }

  let tracksPromise = null;
  function loadTracks() {
    if (!tracksPromise) {
      tracksPromise = fetch(tracksUrl())
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`tracks.json ${res.status}`))))
        .then((json) => {
          const check = validateTracks(json, root.DiscoRooms ? root.DiscoRooms.ROOMS : []);
          if (!check.ok) console.warn("music: tracks.json has problems", check.errors);
          E.tracks = json.tracks;
        })
        .catch((e) => {
          console.warn("music: using the built-in track", e);
          E.tracks = { [GENERAL]: FALLBACK };
        })
        .then(emit);
    }
    return tracksPromise;
  }

  function entryFor(flavour) {
    const tracks = E.tracks || {};
    const entry = tracks[flavour] || tracks[GENERAL] || FALLBACK;
    return validEntry(entry).length ? FALLBACK : entry;
  }

  // ----- the graph -----

  function ramp(param, value, seconds, log) {
    const ctx = E.ctx;
    const now = ctx.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    const end = now + Math.max(seconds, 0.02);
    if (log) param.exponentialRampToValueAtTime(Math.max(value, 0.0001), end);
    else param.linearRampToValueAtTime(value, end);
  }

  function noiseBuffer(ctx, seconds, levels) {
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    const data = buf.getChannelData(0);
    let hold = 0;
    for (let i = 0; i < data.length; i++) {
      if (levels) {
        if (i % levels === 0) hold = Math.random() * 2 - 1; // sample and hold: the 8-bit noise channel
        data[i] = hold;
      } else {
        data[i] = Math.random() * 2 - 1;
      }
    }
    return buf;
  }

  function impulse(ctx, seconds) {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const data = buf.getChannelData(c);
      let low = 0;
      for (let i = 0; i < length; i++) {
        low += (Math.random() * 2 - 1 - low) * 0.35; // darker tail
        data[i] = low * Math.pow(1 - i / length, 2.6);
      }
    }
    return buf;
  }

  function crushCurve(levels) {
    const curve = new Float32Array(2048);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.round(x * levels) / levels;
    }
    return curve;
  }

  function driveCurve(amount) {
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * amount);
    }
    return curve;
  }

  function pulseWave(ctx, duty) {
    const n = 32;
    const real = new Float32Array(n);
    const imag = new Float32Array(n);
    for (let k = 1; k < n; k++) {
      real[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * duty);
      imag[k] = (2 / (k * Math.PI)) * (1 - Math.cos(k * Math.PI * duty));
    }
    return ctx.createPeriodicWave(real, imag);
  }

  function ensureContext() {
    if (E.ctx) return true;
    if (!supported()) return false;
    let ctx;
    try {
      ctx = new AudioCtx();
    } catch (e) {
      return false;
    }
    E.ctx = ctx;
    const g = (value) => {
      const node = ctx.createGain();
      node.gain.value = value;
      return node;
    };
    const filter = (type, freq, q) => {
      const node = ctx.createBiquadFilter();
      node.type = type;
      node.frequency.value = freq;
      if (q) node.Q.value = q;
      return node;
    };

    E.noise = noiseBuffer(ctx, 2);
    E.chipNoise = noiseBuffer(ctx, 2, 6);
    E.click = (() => {
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.004), ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 3);
      return buf;
    })();
    E.pulses = { 0.125: pulseWave(ctx, 0.125), 0.25: pulseWave(ctx, 0.25), 0.5: pulseWave(ctx, 0.5) };
    E.ks = new Map();

    // music: bus -> low-pass of the place -> level of the place -> duck -> compressor -> out
    E.bus = g(1);
    E.placeLP = filter("lowpass", mixFor(E.place, E.mode).cutoff, 0.5);
    E.placeGain = g(dbToGain(mixFor(E.place, E.mode).gainDb));
    E.duckGain = g(E.ducked ? 0.5 : 1);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.knee.value = 24;
    comp.ratio.value = 3;
    comp.attack.value = 0.02;
    comp.release.value = 0.3;
    const musicOut = g(1.6);
    E.send = g(mixFor(E.place, E.mode).reverb);
    const verb = ctx.createConvolver();
    verb.buffer = impulse(ctx, 1.9);
    E.bus.connect(E.placeLP);
    E.bus.connect(E.send);
    E.send.connect(verb);
    verb.connect(E.placeLP);
    E.placeLP.connect(E.placeGain);
    E.placeGain.connect(E.duckGain);
    E.duckGain.connect(comp);
    comp.connect(musicOut);

    // master: about -18 dB and a soft low-pass, shared by the music, the street and the bells
    E.master = g(dbToGain(MASTER_DB));
    const masterLP = filter("lowpass", 9500, 0.4);
    musicOut.connect(E.master);
    E.master.connect(masterLP);
    masterLP.connect(ctx.destination);

    // street ambience (not muffled: it is the street itself) and the bells
    E.amb = g(1);
    E.amb.connect(E.master);
    E.fx = g(1);
    E.fx.connect(E.master);
    E.rainGain = g(0);
    E.trafficGain = g(0);
    E.rainGain.connect(E.amb);
    E.trafficGain.connect(E.amb);
    const rain = ctx.createBufferSource();
    rain.buffer = E.noise;
    rain.loop = true;
    const rainHP = filter("highpass", 700, 0.5);
    const rainLP = filter("lowpass", 5200, 0.5);
    rain.connect(rainHP);
    rainHP.connect(rainLP);
    rainLP.connect(E.rainGain);
    rain.start(0, 0.3);
    const hum = ctx.createBufferSource();
    hum.buffer = E.noise;
    hum.loop = true;
    const humLP = filter("lowpass", 170, 0.7);
    hum.connect(humLP);
    humLP.connect(E.trafficGain);
    hum.start(0, 1.1);
    return true;
  }

  // ----- small builders for the voices -----

  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

  function gainNode(dest) {
    const node = E.ctx.createGain();
    node.gain.value = 0;
    if (dest) node.connect(dest);
    return node;
  }

  function filterNode(type, freq, q, dest) {
    const node = E.ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = freq;
    if (q) node.Q.value = q;
    if (dest) node.connect(dest);
    return node;
  }

  function oscNode(type, freq, t, end, dest) {
    const o = E.ctx.createOscillator();
    if (type && type.pulse) o.setPeriodicWave(E.pulses[type.pulse]);
    else o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.start(t);
    o.stop(end);
    if (dest) o.connect(dest);
    return o;
  }

  function noiseNode(t, end, dest, chip) {
    const s = E.ctx.createBufferSource();
    s.buffer = chip ? E.chipNoise : E.noise;
    s.loop = true;
    s.start(t, Math.random() * 1.5);
    s.stop(end);
    if (dest) s.connect(dest);
    return s;
  }

  /** Quick rise, exponential fall (plucks, drums). */
  function decayEnv(g, t, peak, attack, decay) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  /** Rise, hold, fall (sustained notes). */
  function holdEnv(g, t, peak, attack, hold, release) {
    const top = t + Math.max(attack, hold);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.setValueAtTime(peak, top);
    g.gain.exponentialRampToValueAtTime(0.0001, top + release);
  }

  // ----- voices (each plays one note or hit at time t into dest) -----

  const VOICES = {
    epiano(dest, t, midi, dur, vel) {
      const f = mtof(midi);
      const end = t + Math.max(dur, 0.65) + 0.4;
      const amp = gainNode(dest);
      const lp = filterNode("lowpass", 3400, 0.5, amp);
      lp.frequency.setValueAtTime(3400, t);
      lp.frequency.exponentialRampToValueAtTime(1500, t + 0.5);
      const a = gainNode(lp);
      a.gain.value = 0.55;
      const b = gainNode(lp);
      b.gain.value = 0.45;
      oscNode("sine", f * 0.9977, t, end, a);
      oscNode("triangle", f * 1.0023, t, end, b);
      amp.gain.setValueAtTime(0.0001, t);
      amp.gain.linearRampToValueAtTime(0.11 * vel, t + 0.006);
      amp.gain.exponentialRampToValueAtTime(0.045 * vel, t + 0.6);
      amp.gain.setValueAtTime(0.045 * vel, t + Math.max(dur, 0.65));
      amp.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, 0.65) + 0.3);
    },
    musicbox(dest, t, midi, dur, vel) {
      const f = mtof(midi);
      const amp = gainNode(dest);
      decayEnv(amp, t, 0.075 * vel, 0.003, 0.9);
      oscNode("sine", f, t, t + 1.1, amp);
      const bell = gainNode(amp);
      bell.gain.value = 0.22;
      oscNode("sine", f * 4.01, t, t + 0.4, bell);
    },
    sparkle(dest, t, midi) {
      const f = mtof(midi);
      const amp = gainNode(dest);
      decayEnv(amp, t, 0.035, 0.002, 1.3);
      oscNode("sine", f, t, t + 1.5, amp);
      const over = gainNode(amp);
      over.gain.value = 0.3;
      oscNode("sine", f * 2.76, t, t + 0.7, over);
    },
    horn(dest, t, midi, dur, vel) {
      const f = mtof(midi);
      const end = t + dur + 1;
      const lp = filterNode("lowpass", 520, 2, null);
      lp.frequency.setValueAtTime(400, t);
      lp.frequency.linearRampToValueAtTime(760, t + 0.9);
      const amp = gainNode(dest);
      lp.connect(amp);
      holdEnv(amp, t, 0.032 * vel, 0.6, dur, 0.9);
      oscNode("sawtooth", f * 0.9965, t, end, lp);
      oscNode("sawtooth", f * 1.0035, t, end, lp);
    },
    pad(dest, t, midi, dur, vel) {
      const f = mtof(midi);
      const end = t + dur + 1.2;
      const lp = filterNode("lowpass", 1300, 0.4, null);
      const amp = gainNode(dest);
      lp.connect(amp);
      holdEnv(amp, t, 0.05 * vel, 0.9, dur, 1.1);
      oscNode("triangle", f * 0.997, t, end, lp);
      oscNode("sine", f * 1.003, t, end, lp);
    },
    stab(dest, t, midi, dur, vel) {
      const f = mtof(midi);
      const end = t + dur + 0.15;
      const shaper = E.ctx.createWaveShaper();
      shaper.curve = E.drive || (E.drive = driveCurve(3.5));
      const lp = filterNode("lowpass", 1900, 0.7, null);
      const amp = gainNode(dest);
      shaper.connect(lp);
      lp.connect(amp);
      decayEnv(amp, t, 0.05 * vel, 0.003, Math.max(0.1, dur));
      oscNode("sawtooth", f * 0.997, t, end, shaper);
      oscNode("square", f * 1.003, t, end, shaper);
    },
    pluck(dest, t, midi, dur, vel) {
      let buf = E.ks.get(midi);
      if (!buf) {
        buf = karplusStrong(mtof(midi), midi);
        E.ks.set(midi, buf);
      }
      const src = E.ctx.createBufferSource();
      src.buffer = buf;
      const lp = filterNode("lowpass", 3600, 0.4, null);
      const amp = gainNode(dest);
      src.connect(lp);
      lp.connect(amp);
      amp.gain.setValueAtTime(0.5 * vel, t);
      amp.gain.setValueAtTime(0.5 * vel, t + Math.max(dur, 0.4));
      amp.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, 0.4) + 0.5);
      src.start(t);
      src.stop(t + Math.max(dur, 0.4) + 0.6);
    },
    pulse(dest, t, midi, dur, vel, duty) {
      const f = mtof(midi);
      const end = t + dur + 0.1;
      const lp = filterNode("lowpass", 5200, 0.3, null);
      const amp = gainNode(dest);
      lp.connect(amp);
      amp.gain.setValueAtTime(0.0001, t);
      amp.gain.linearRampToValueAtTime(0.04 * vel, t + 0.004);
      amp.gain.exponentialRampToValueAtTime(0.024 * vel, t + 0.09);
      amp.gain.setValueAtTime(0.024 * vel, t + Math.max(dur, 0.1));
      amp.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, 0.1) + 0.05);
      oscNode({ pulse: duty || 0.25 }, f, t, end, lp);
    },
    theremin(dest, t, midi, dur, vel, from) {
      const f = mtof(midi);
      const end = t + dur + 0.8;
      const amp = gainNode(dest);
      holdEnv(amp, t, 0.03 * vel, 0.35, dur, 0.6);
      const o = oscNode("sine", from || f, t, end, amp);
      if (from) o.frequency.linearRampToValueAtTime(f, t + 0.22);
      const lfo = oscNode("sine", 5.3, t, end, null);
      const depth = gainNode(o.detune);
      depth.gain.setValueAtTime(0, t);
      depth.gain.linearRampToValueAtTime(22, t + 0.9);
      lfo.connect(depth);
    },
    bass(dest, t, midi, dur, vel, kind) {
      const f = mtof(midi);
      const end = t + Math.max(dur, 0.26) + 0.2;
      const lp = filterNode("lowpass", kind === "triangle" ? 700 : 420, 0.6, null);
      const amp = gainNode(dest);
      lp.connect(amp);
      const peak = (kind === "walking" ? 0.4 : kind === "square" ? 0.22 : 0.36) * vel;
      amp.gain.setValueAtTime(0.0001, t);
      amp.gain.linearRampToValueAtTime(peak, t + 0.012);
      amp.gain.exponentialRampToValueAtTime(peak * 0.55, t + 0.25);
      amp.gain.setValueAtTime(peak * 0.55, t + Math.max(dur, 0.26));
      amp.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, 0.26) + 0.12);
      if (kind === "triangle") oscNode("triangle", f, t, end, lp);
      else if (kind === "square") oscNode({ pulse: 0.5 }, f, t, end, lp);
      else {
        oscNode("sine", f, t, end, lp);
        const up = gainNode(lp);
        up.gain.value = 0.28;
        oscNode("triangle", f, t, end, up);
      }
    },
  };

  /** A plucked string (Karplus-Strong), made once per note and kept. */
  function karplusStrong(freq, seed) {
    const ctx = E.ctx;
    const sr = ctx.sampleRate;
    const n = Math.max(2, Math.round(sr / freq));
    const length = Math.floor(sr * 1.6);
    const buf = ctx.createBuffer(1, length, sr);
    const data = buf.getChannelData(0);
    const rng = mulberry32(seed * 977);
    const line = new Float32Array(n);
    for (let i = 0; i < n; i++) line[i] = rng() * 2 - 1;
    let p = 0;
    for (let i = 0; i < length; i++) {
      const next = (p + 1) % n;
      data[i] = line[p];
      line[p] = 0.5 * (line[p] + line[next]) * 0.9965;
      p = next;
    }
    return buf;
  }

  const DRUM_VOICES = {
    kick(dest, t, vel, kit) {
      const amp = gainNode(dest);
      const chip = kit.chip;
      decayEnv(amp, t, 0.8 * vel, 0.002, chip ? 0.16 : 0.34);
      const o = oscNode(chip ? "triangle" : "sine", chip ? 110 : 140, t, t + 0.5, amp);
      o.frequency.exponentialRampToValueAtTime(chip ? 40 : 46, t + (chip ? 0.08 : 0.11));
    },
    snare(dest, t, vel, kit) {
      const amp = gainNode(dest);
      if (kit.brush) {
        const bp = filterNode("bandpass", 4200, 0.6, amp);
        decayEnv(amp, t, 0.22 * vel, 0.03, 0.2);
        noiseNode(t, t + 0.3, bp);
        return;
      }
      const decay = kit.dry ? 0.1 : kit.chip ? 0.12 : 0.17;
      const bp = filterNode(kit.chip ? "highpass" : "bandpass", kit.chip ? 900 : 1800, 0.8, amp);
      decayEnv(amp, t, 0.3 * vel, 0.002, decay);
      noiseNode(t, t + decay + 0.05, bp, kit.chip);
      if (!kit.chip) {
        const tone = gainNode(dest);
        decayEnv(tone, t, 0.14 * vel, 0.002, 0.09);
        oscNode("triangle", 185, t, t + 0.15, tone);
      }
    },
    rim(dest, t, vel) {
      const amp = gainNode(dest);
      decayEnv(amp, t, 0.2 * vel, 0.001, 0.035);
      oscNode("triangle", 820, t, t + 0.08, amp);
      const bp = filterNode("bandpass", 2600, 1, amp);
      noiseNode(t, t + 0.06, bp);
    },
    hat(dest, t, vel, kit) {
      const amp = gainNode(dest);
      const decay = kit.brush ? 0.12 : kit.dry ? 0.022 : kit.chip ? 0.02 : 0.035;
      const hp = filterNode("highpass", kit.brush ? 4500 : 7500, 0.5, amp);
      decayEnv(amp, t, 0.1 * vel, kit.brush ? 0.02 : 0.001, decay);
      noiseNode(t, t + decay + 0.06, hp, kit.chip);
    },
    ride(dest, t, vel) {
      const amp = gainNode(dest);
      decayEnv(amp, t, 0.05 * vel, 0.002, 0.5);
      const bp = filterNode("bandpass", 9000, 1.2, amp);
      noiseNode(t, t + 0.6, bp);
      const ping = gainNode(dest);
      decayEnv(ping, t, 0.016 * vel, 0.002, 0.4);
      oscNode("sine", 5900, t, t + 0.5, ping);
    },
    shaker(dest, t, vel) {
      const amp = gainNode(dest);
      const bp = filterNode("bandpass", 6500, 1.2, amp);
      decayEnv(amp, t, 0.07 * vel, 0.012, 0.07);
      noiseNode(t, t + 0.15, bp);
    },
  };

  const KITS = {
    boombap: {},
    brush: { brush: true },
    jazz: { brush: true },
    halftime: {},
    tight: { dry: true },
    shaker: {},
    chip: { chip: true },
  };

  // ----- one flavour playing (a generated player) -----

  function textureNodes(player, preset) {
    const ctx = E.ctx;
    const t = ctx.currentTime;
    const keep = (node) => player.stops.push(node);
    const bed = (type, freq, q, level, lfoRate) => {
      const src = ctx.createBufferSource();
      src.buffer = E.noise;
      src.loop = true;
      const f = filterNode(type, freq, q, null);
      const amp = gainNode(player.out);
      amp.gain.value = level;
      src.connect(f);
      f.connect(amp);
      src.start(t, Math.random());
      keep(src);
      if (lfoRate) {
        const lfo = oscNode("sine", lfoRate, t, t + 1e6, null);
        const depth = gainNode(amp.gain);
        depth.gain.value = level * 0.5;
        lfo.connect(depth);
        keep(lfo);
      }
      return amp;
    };
    const texture = preset.texture || "crackle";
    if (texture === "crackle" || texture === "sparkle") bed("highpass", 3000, 0.5, 0.006);
    if (texture === "rain") bed("lowpass", 3800, 0.5, 0.03, 0.13);
    if (texture === "wind") bed("bandpass", 380, 0.8, 0.045, 0.09);
    if (texture === "hiss") bed("highpass", 4500, 0.5, 0.014);
    if (texture === "fire") bed("lowpass", 900, 0.5, 0.008);
    if (texture === "rain") bed("highpass", 6000, 0.5, 0.006); // the drops on the glass
  }

  function createGenerated(entry, flavour) {
    const ctx = E.ctx;
    const preset = entry.preset;
    const pattern = buildPattern(preset);
    const tempo = Number(preset.tempo);
    const swing = preset.swing == null ? 0.55 : Number(preset.swing);
    const stepSec = 60 / tempo / 4;
    const texture = preset.texture || "crackle";
    const kit = Object.assign({}, KITS[preset.drums] || {});

    const out = ctx.createGain();
    out.gain.value = 1;
    const input = ctx.createGain();
    input.connect(out);
    const player = { flavour, out, stops: [], timer: null, kind: "generated" };

    if (texture === "bitcrush") {
      const shaper = ctx.createWaveShaper();
      shaper.curve = crushCurve(24);
      const wet = ctx.createGain();
      wet.gain.value = 0.35;
      input.connect(shaper);
      shaper.connect(wet);
      wet.connect(out);
    }
    const tremolo = ctx.createGain();
    tremolo.gain.value = 0.9;
    tremolo.connect(input);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 4.2;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 0.1;
    lfo.connect(lfoDepth);
    lfoDepth.connect(tremolo.gain);
    lfo.start();
    player.stops.push(lfo);
    const drumBus = ctx.createGain();
    drumBus.gain.value = mixFor(E.place, E.mode).drums;
    drumBus.connect(input);
    player.drumBus = drumBus;
    const crackle = ctx.createGain();
    crackle.gain.value = flavour === GENERAL ? 1 : 0.5;
    crackle.connect(input);
    textureNodes(player, preset);

    const chordIn = !preset.chords || preset.chords === "epiano" ? tremolo : input;
    const loopLen = loopSeconds(tempo);
    let loopStart = ctx.currentTime + 0.12;
    let step = 0;
    let lastTheremin = null;

    function hit(name, t, vel) {
      const voice = DRUM_VOICES[name];
      if (voice && vel > 0) voice(drumBus, t, vel, kit);
    }

    function playStep(i, t) {
      const s = pattern.steps[i];
      const human = () => (Math.random() - 0.5) * 0.012;
      if (s.chord) {
        const voice = VOICES[preset.chords === "stab" ? "stab" : preset.chords === "horn" ? "horn" : preset.chords === "pad" ? "pad" : "epiano"];
        const dur = s.chord.len * stepSec;
        s.chord.notes.forEach((midi, n) => voice(chordIn, t + n * 0.011 + human(), midi, dur, s.chord.vel));
      }
      if (s.bass) VOICES.bass(input, t, s.bass.midi, s.bass.len * stepSec, s.bass.vel, preset.bass || "round");
      s.lead.forEach((n) => {
        const dur = n.len * stepSec;
        if (preset.lead === "musicbox") VOICES.musicbox(input, t + human(), n.midi, dur, n.vel);
        else if (preset.lead === "theremin") {
          VOICES.theremin(input, t, n.midi, dur, n.vel, lastTheremin ? mtof(lastTheremin) : null);
          lastTheremin = n.midi;
        } else if (preset.lead === "pulse") VOICES.pulse(input, t, n.midi, dur, n.vel, 0.25);
      });
      if (s.arp) {
        const dur = s.arp.len * stepSec;
        if (preset.arp === "pluck") VOICES.pluck(input, t + human(), s.arp.midi, dur, s.arp.vel);
        else VOICES.pulse(input, t, s.arp.midi, dur, s.arp.vel, 0.125);
      }
      Object.keys(s.drums).forEach((name) => hit(name, t + (name === "kick" ? 0 : human()), s.drums[name]));

      // texture events
      const dust = texture === "fire" ? 0.55 : texture === "crackle" || texture === "sparkle" ? 0.2 : 0.06;
      if (Math.random() < dust) {
        const src = ctx.createBufferSource();
        src.buffer = E.click;
        src.playbackRate.value = 0.6 + Math.random() * 1.2;
        const amp = ctx.createGain();
        amp.gain.value = (texture === "fire" ? 0.12 : 0.06) * (0.3 + Math.random());
        src.connect(amp);
        amp.connect(crackle);
        src.start(t + Math.random() * stepSec);
      }
      if (texture === "sparkle" && i % 64 === 0) {
        [96, 100, 103, 108].forEach((midi, n) => VOICES.sparkle(input, t + 0.5 + n * 0.14, midi));
      }
      if (texture === "wind" && i === 96) {
        const amp = gainNode(input);
        decayEnv(amp, t, 0.03, 0.25, 0.5);
        const bp = filterNode("bandpass", 420, 7, amp);
        const o = oscNode("sawtooth", 95, t, t + 1, bp);
        o.frequency.linearRampToValueAtTime(68, t + 0.8);
      }
      if (texture === "fire" && Math.random() < 0.1) {
        for (let n = 0; n < 3; n++) {
          const amp = gainNode(input);
          decayEnv(amp, t + n * 0.075, 0.007, 0.004, 0.04);
          oscNode("sine", 4300 + n * 40, t + n * 0.075, t + n * 0.075 + 0.07, amp);
        }
      }
    }

    function tick() {
      const horizon = ctx.currentTime + 0.25;
      while (loopStart + stepOffset(step, tempo, swing) < horizon) {
        playStep(step, loopStart + stepOffset(step, tempo, swing));
        step += 1;
        if (step >= STEPS) {
          step = 0;
          loopStart += loopLen; // the next loop follows without a gap
        }
      }
    }
    tick();
    player.timer = setInterval(tick, 40);
    player.dispose = () => {
      clearInterval(player.timer);
      player.stops.forEach((node) => {
        try {
          node.stop();
        } catch (e) {
          /* already stopped */
        }
      });
      setTimeout(() => out.disconnect(), 500);
    };
    return player;
  }

  function createFile(entry, flavour) {
    const ctx = E.ctx;
    const audio = new Audio();
    audio.loop = true;
    audio.preload = "auto";
    audio.src = entry.src;
    const out = ctx.createGain();
    const node = ctx.createMediaElementSource(audio);
    node.connect(out);
    audio.play().catch(() => {});
    return {
      flavour,
      out,
      kind: "file",
      drumBus: null,
      dispose() {
        audio.pause();
        node.disconnect();
        out.disconnect();
      },
    };
  }

  function makePlayer(flavour) {
    const entry = entryFor(flavour);
    const player = entry.type === "file" ? createFile(entry, flavour) : createGenerated(entry, flavour);
    player.tail = player.out;
    player.out.connect(E.bus);
    return player;
  }

  /** Fades a player in or out with an equal-power curve. A new gain stage each time, so fades never clash. */
  function fadePlayer(player, direction, seconds) {
    const ctx = E.ctx;
    const stage = ctx.createGain();
    const points = 32;
    const curve = new Float32Array(points);
    for (let i = 0; i < points; i++) {
      const g = crossfadeGains((i / (points - 1)) * seconds, seconds);
      curve[i] = direction === "in" ? g.in : g.out;
    }
    stage.gain.value = curve[0];
    player.tail.disconnect();
    player.tail.connect(stage);
    stage.connect(E.bus);
    player.tail = stage;
    stage.gain.setValueCurveAtTime(curve, ctx.currentTime, Math.max(seconds, 0.05));
  }

  function retire(player, seconds) {
    fadePlayer(player, "out", seconds);
    setTimeout(() => player.dispose(), seconds * 1000 + 300);
  }

  // ----- the place -----

  function applyMix(seconds) {
    if (!E.ctx) return;
    const m = mixFor(E.place, E.mode);
    const s = E.on ? seconds : 0.02;
    ramp(E.placeLP.frequency, m.cutoff, s, true);
    ramp(E.placeGain.gain, dbToGain(m.gainDb), s, false);
    ramp(E.send.gain, m.reverb, s, false);
    ramp(E.rainGain.gain, 0.09 * m.rain, s, false);
    ramp(E.trafficGain.gain, 0.2 * m.traffic, s, false);
    if (E.player && E.player.drumBus) ramp(E.player.drumBus.gain, m.drums, s, false);
  }

  function setPlace(place, seconds, options) {
    const id = PLACES.includes(norm(place)) ? norm(place) : "shelf";
    const delay = (options && options.delay) || 0;
    clearTimeout(E.placeTimer);
    E.placeTimer = null;
    if (id === E.place && !delay) return;
    const apply = () => {
      E.place = id;
      applyMix(seconds == null ? 0.6 : seconds);
      emit();
    };
    if (delay > 0 && E.on) E.placeTimer = setTimeout(apply, delay * 1000);
    else apply();
  }

  function setMode(mode) {
    const next = norm(mode) === "day" ? "day" : "night";
    if (next === E.mode) return;
    E.mode = next;
    applyMix(1.5);
  }

  function duck(on) {
    E.ducked = Boolean(on);
    if (!E.ctx) return;
    ramp(E.duckGain.gain, E.ducked ? 0.5 : 1, E.ducked ? 0.15 : 0.8, false);
  }

  // ----- the street: birds and a car now and then -----

  function chirp(level) {
    const ctx = E.ctx;
    const t = ctx.currentTime + 0.05;
    const base = 2800 + Math.random() * 1800;
    const count = 2 + Math.floor(Math.random() * 3);
    for (let n = 0; n < count; n++) {
      const at = t + n * 0.13;
      const amp = gainNode(E.amb);
      decayEnv(amp, at, 0.03 * level, 0.01, 0.07);
      const o = oscNode("sine", base, at, at + 0.12, amp);
      o.frequency.linearRampToValueAtTime(base * (1.15 + Math.random() * 0.3), at + 0.08);
    }
  }

  function carPass(level) {
    const ctx = E.ctx;
    const t = ctx.currentTime + 0.05;
    const bp = filterNode("bandpass", 260, 1.5, null);
    bp.frequency.setValueAtTime(260, t);
    bp.frequency.linearRampToValueAtTime(760, t + 1.6);
    bp.frequency.linearRampToValueAtTime(240, t + 3.8);
    const amp = gainNode(E.amb);
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.linearRampToValueAtTime(0.22 * level, t + 1.6);
    amp.gain.linearRampToValueAtTime(0.0001, t + 3.8);
    bp.connect(amp);
    noiseNode(t, t + 4, bp);
  }

  function ambienceTick() {
    E.ambTimer = null;
    if (!E.on || !E.ctx) return;
    if (!document.hidden && E.ctx.state === "running") {
      const m = mixFor(E.place, E.mode);
      if (m.birds > 0.05 && Math.random() < 0.7) chirp(m.birds);
      const now = performance.now();
      if (m.traffic > 0.2 && now - E.lastCar > 14000 && Math.random() < 0.3) {
        E.lastCar = now;
        carPass(m.traffic);
      }
    }
    E.ambTimer = setTimeout(ambienceTick, 2000 + Math.random() * 3000);
  }

  // ----- the bells -----

  function bellOk() {
    if (!E.on || !E.ctx || E.ctx.state !== "running") return false;
    const now = performance.now();
    if (now - E.lastBell < 1000) return false;
    E.lastBell = now;
    return true;
  }

  function strike(t, freq, peak, decay, ratios) {
    const amp = gainNode(E.fx);
    decayEnv(amp, t, peak, 0.002, decay);
    ratios.forEach(([ratio, level]) => {
      const part = gainNode(amp);
      part.gain.value = level;
      oscNode("sine", freq * ratio, t, t + decay + 0.1, part);
    });
  }

  /** The little bell on a spring over the shop door: three quick tinkles. */
  function doorBell() {
    if (!bellOk()) return;
    const t = E.ctx.currentTime + 0.02;
    [0, 0.085, 0.19].forEach((at, n) => {
      const f = (n % 2 ? 3350 : 2900) * (1 + (Math.random() - 0.5) * 0.02);
      strike(t + at, f, 0.28, 0.4, [[1, 1], [2.76, 0.35], [5.4, 0.12]]);
    });
  }

  /** The brass bell on the desk: one soft ding. */
  function counterBell() {
    if (!bellOk()) return;
    const t = E.ctx.currentTime + 0.02;
    strike(t, 1760, 0.4, 1.5, [[1, 1], [2.32, 0.4], [3.87, 0.22], [5.4, 0.1]]);
  }

  // ----- on / off -----

  function setBlocked(value) {
    E.blocked = value;
    if (value) armGesture();
    emit();
  }

  function armGesture() {
    if (E.gestureArmed) return;
    E.gestureArmed = true;
    const handler = (event) => {
      // a click on the speaker itself is handled by toggle()
      if (event.target && event.target.closest && event.target.closest("[data-music-button]")) return;
      disarm();
      if (E.blocked) begin();
    };
    const disarm = () => {
      E.gestureArmed = false;
      ["pointerdown", "keydown", "touchend"].forEach((name) => document.removeEventListener(name, handler, true));
    };
    ["pointerdown", "keydown", "touchend"].forEach((name) => document.addEventListener(name, handler, true));
  }

  async function begin() {
    if (!ensureContext()) return false;
    await loadTracks();
    try {
      await E.ctx.resume();
    } catch (e) {
      /* handled below */
    }
    if (E.ctx.state !== "running") {
      E.on = true;
      setBlocked(true);
      return false;
    }
    E.on = true;
    E.blocked = false;
    writeSaved(storage(), true);
    E.master.gain.cancelScheduledValues(E.ctx.currentTime);
    E.master.gain.setValueAtTime(dbToGain(MASTER_DB), E.ctx.currentTime);
    if (E.player) {
      E.player.dispose();
      E.player = null;
    }
    E.player = makePlayer(E.flavour);
    fadePlayer(E.player, "in", 1.5);
    applyMix(0);
    clearTimeout(E.ambTimer);
    E.ambTimer = setTimeout(ambienceTick, 1200);
    emit();
    return true;
  }

  function stop() {
    E.on = false;
    E.blocked = false;
    writeSaved(storage(), false);
    clearTimeout(E.ambTimer);
    clearTimeout(E.placeTimer);
    if (E.ctx && E.player) {
      retire(E.player, 0.5);
      E.player = null;
      ramp(E.rainGain.gain, 0, 0.4, false);
      ramp(E.trafficGain.gain, 0, 0.4, false);
      const ctx = E.ctx;
      setTimeout(() => {
        if (!E.on && ctx.state === "running") ctx.suspend().catch(() => {});
      }, 900);
    }
    emit();
  }

  /** The speaker button: off -> on, on -> off; a blocked start is started by the click. */
  function toggle() {
    if (!supported()) return Promise.resolve(false);
    if (E.on && !E.blocked) {
      stop();
      return Promise.resolve(false);
    }
    return begin();
  }

  function setRoom(roomId) {
    const flavour = flavourFor(roomId);
    if (flavour === E.flavour) return;
    E.flavour = flavour;
    if (!E.on || !E.ctx || !E.player || E.blocked) {
      emit();
      return;
    }
    const old = E.player;
    E.player = makePlayer(flavour);
    fadePlayer(E.player, "in", 2);
    retire(old, 2);
    applyMix(0.02);
    emit();
  }

  document.addEventListener("visibilitychange", () => {
    if (!E.ctx || !E.on || E.blocked) return;
    if (document.hidden) E.ctx.suspend().catch(() => {});
    else E.ctx.resume().catch(() => {});
  });

  document.addEventListener("disco:theme", (event) => {
    const detail = event.detail || {};
    if (detail.room) setRoom(detail.room);
    if (detail.mode) setMode(detail.mode === "light" ? "day" : "night");
  });

  function init() {
    if (!supported()) return;
    if (root.DiscoTheme) {
      E.flavour = flavourFor(root.DiscoTheme.getRoom());
      E.mode = root.DiscoTheme.getMode() === "light" ? "day" : "night";
    }
    loadTracks();
    if (!readSaved(storage()).on) return;
    // Music was on on the previous page: continue. If the browser says no, the speaker pulses.
    const policy = navigator.getAutoplayPolicy ? navigator.getAutoplayPolicy("audiocontext") : "allowed";
    if (policy === "disallowed") {
      E.on = true;
      setBlocked(true);
    } else {
      begin();
    }
  }

  root.DiscoMusic = Object.assign({}, helpers, {
    supported,
    state,
    toggle,
    start: begin,
    stop,
    setRoom,
    setPlace,
    setMode,
    duck,
    doorBell,
    counterBell,
  });

  init();
})(typeof window !== "undefined" ? window : globalThis);
