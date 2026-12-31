"use strict";

/* Schema and uniqueness checks for the ready-made kids boards.
   Run: node --test quiz-show/boards.test.js */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const DIR = path.join(__dirname, "games");
const NEW = ["kids-quiz-show-4.json", "kids-quiz-show-5.json", "kids-quiz-show-6.json"];
const POINTS = { first: [100, 200, 300, 400, 500], second: [200, 400, 600, 800, 1000] };

const norm = (s) => String(s).toLowerCase().replace(/\(accept[^)]*\)/gi, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const core = (q) => norm(q).replace(/^(what|who|where|when) (is|are|was|were) (a |an |the )?/, "").trim();

function read(file) {
  return JSON.parse(fs.readFileSync(path.join(DIR, file), "utf8"));
}
function cluesOf(game, file) {
  const out = [];
  for (const rd of ["first", "second"]) {
    for (const cat of game.game.rounds[rd].cats) {
      for (const c of cat.clues) out.push({ file, cat: cat.name, q: c.question, a: c.answer });
    }
  }
  out.push({ file, cat: game.game.final.category, q: game.game.final.question, a: game.game.final.answer });
  return out;
}

test("kids boards 4-6 match the quiz-show schema and are registered", () => {
  const index = read("index.json");
  const listed = new Map(index.games.map((g) => [g.file, g]));
  for (const file of NEW) {
    const g = read(file);
    const line = listed.get(file);
    assert.ok(line, file + " is missing from games/index.json");
    assert.equal(line.title, g.title);
    assert.equal(line.audience, "Kids");
    assert.equal(g.audience, "Kids");
    assert.equal(g.game.rounds.first.cats.length, 6);
    assert.equal(g.game.rounds.second.cats.length, 6);
    const ids = [];
    let row = 2;
    for (const rd of ["first", "second"]) {
      const prefix = rd === "first" ? "f" : "s";
      g.game.rounds[rd].cats.forEach((cat, col) => {
        assert.equal(cat.clues.length, 5, cat.name);
        cat.clues.forEach((c, i) => {
          assert.equal(c.points, POINTS[rd][i], cat.name + " " + c.points);
          assert.equal(c.row, row);
          assert.equal(c.id, prefix + (col * 5 + i));
          assert.equal(c.category, cat.name);
          assert.equal(c.bonus, "");
          assert.equal(c.media, "");
          assert.match(c.question, /^(What|Who) /);
          assert.ok(c.answer.length > 12);
          ids.push(c.id);
          row += 1;
        });
      });
    }
    assert.equal(new Set(ids).size, 60);
    assert.equal(g.game.final.row, 62);
    assert.equal(g.game.final.id, "final");
    assert.equal(g.game.final.bonus, "");
    assert.ok(g.game.final.category);
    assert.match(g.game.final.question, /^(What|Who) /);
  }
});

test("kids boards 4-6 do not repeat a question or answer", () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".json") && f !== "index.json");
  const prior = files.filter((f) => !NEW.includes(f)).flatMap((f) => cluesOf(read(f), f));
  const fresh = NEW.flatMap((f) => cluesOf(read(f), f));
  const oldQ = new Set(prior.map((c) => norm(c.q)));
  const oldA = new Set(prior.map((c) => norm(c.a)));
  const oldCore = new Set(prior.map((c) => core(c.q)));
  const seenQ = new Set();
  const seenA = new Set();
  const seenCore = new Set();
  for (const c of fresh) {
    const q = norm(c.q);
    const a = norm(c.a);
    const k = core(c.q);
    assert.equal(oldQ.has(q), false, "question already used: " + c.q);
    assert.equal(oldA.has(a), false, "answer already used: " + c.a);
    assert.equal(oldCore.has(k), false, "same response as an existing clue: " + c.q);
    assert.equal(seenQ.has(q), false, "duplicate question: " + c.q);
    assert.equal(seenA.has(a), false, "duplicate answer: " + c.a);
    assert.equal(seenCore.has(k), false, "duplicate response: " + c.q);
    seenQ.add(q);
    seenA.add(a);
    seenCore.add(k);
  }
  assert.equal(fresh.length, 183);
});

/* Jones House boards. question = what the player says; answer = the clue on the TV.
   No content word from the response (or an accepted alternate) may appear in the clue. */
const JONES = [
  ["jones-house-adults.json", "Adults"],
  ["jones-house-kids.json", "Kids"],
];
const STOP = new Set(`
a an the of and or to for in on at by from with as into onto upon over per via
its it this that these those what who where when which whose whom
is are was were be am been being do does did done
not no nor but if so than then
his her hers their theirs them they she he we you your yours our ours my me i
`.trim().split(/\s+/));

function fold(s) {
  return String(s).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’]/g, "");
}
function tokens(s) {
  const n = fold(s).replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  return n ? n.split(" ") : [];
}
function stem(w) {
  if (/^\d+$/.test(w)) return w;
  let s = w;
  if (s.length > 5 && s.endsWith("ingly")) s = s.slice(0, -5);
  else if (s.length > 6 && s.endsWith("ation")) s = s.slice(0, -5);
  else if (s.length > 5 && s.endsWith("tion")) s = s.slice(0, -4);
  else if (s.length > 4 && s.endsWith("ing")) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith("ers")) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith("ies")) s = s.slice(0, -3) + "y";
  else if (s.length > 4 && s.endsWith("ied")) s = s.slice(0, -3) + "y";
  else if (s.length > 3 && s.endsWith("ed")) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith("es")) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith("ly")) s = s.slice(0, -2);
  else if (s.length > 4 && s.endsWith("er")) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith("s") && !s.endsWith("ss")) s = s.slice(0, -1);
  if (s.length < 3) return w;
  return s;
}
function responseTexts(question) {
  const extras = [];
  const main = String(question).replace(/\(\s*accept\s+([^)]*)\)/gi, (_, inner) => {
    extras.push(inner);
    return " ";
  });
  return [main, ...extras];
}
function clashes(aw, cw) {
  if (aw === cw) return true;
  const as = stem(aw);
  const cs = stem(cw);
  if (as === cs && as.length > 1) return true;
  const pref = (x, y) => x.length >= 4 && y.startsWith(x) && y.length > x.length;
  if (pref(as, cs) || pref(cs, as) || pref(aw, cw) || pref(cw, aw)) return true;
  const share = (x, y) => {
    let i = 0;
    const n = Math.min(x.length, y.length);
    while (i < n && x[i] === y[i]) i += 1;
    return i >= 5 && x.length >= 5 && y.length >= 5;
  };
  return share(as, cs) || share(aw, cw);
}
function leakedWords(question, clue) {
  const words = [...new Set(responseTexts(question).flatMap((text) => tokens(text).filter((w) => !STOP.has(w) && w.length > 1)))];
  const hits = [];
  for (const aw of words) {
    for (const cw of tokens(clue)) {
      if (!STOP.has(cw) && clashes(aw, cw)) hits.push(aw + " ~ " + cw);
    }
  }
  return hits;
}
function altCores(q) {
  const out = [];
  String(q).replace(/\(\s*accept\s+([^)]*)\)/gi, (_, inner) => {
    inner.split(/\bor\b/i).forEach((part) => {
      const c = norm(part).replace(/^(a |an |the )/, "").trim();
      if (c) out.push(c);
    });
    return "";
  });
  return out;
}

test("Jones House boards match the schema and are registered", () => {
  const index = read("index.json");
  const listed = new Map(index.games.map((g) => [g.file, g]));
  for (const [file, audience] of JONES) {
    const g = read(file);
    const line = listed.get(file);
    assert.ok(line, file + " is missing from games/index.json");
    assert.equal(line.title, g.title);
    assert.equal(line.audience, audience);
    assert.equal(g.audience, audience);
    assert.equal(g.game.rounds.first.cats.length, 6);
    assert.equal(g.game.rounds.second.cats.length, 6);
    const ids = [];
    let row = 2;
    for (const rd of ["first", "second"]) {
      const prefix = rd === "first" ? "f" : "s";
      const top = POINTS[rd][0];
      const bottom = new Set(POINTS[rd].slice(1));
      const flat = [];
      g.game.rounds[rd].cats.forEach((cat, col) => {
        assert.equal(cat.clues.length, 5, cat.name);
        cat.clues.forEach((c, i) => {
          flat.push(c);
          assert.equal(c.points, POINTS[rd][i], cat.name + " " + c.points);
          assert.equal(c.row, row);
          assert.equal(c.id, prefix + (col * 5 + i));
          assert.equal(c.category, cat.name);
          assert.ok(c.bonus === "" || c.bonus === "Y" || c.bonus === "N", c.id + " bonus");
          assert.equal(c.media, "");
          assert.match(c.question, /^(What|Who) /);
          assert.ok(c.answer.length > 12, c.id);
          if (c.points === top) assert.equal(c.bonus, "N", file + " " + c.id + " is the top clue and must never be a bonus");
          if (c.bonus === "Y") assert.ok(bottom.has(c.points), file + " " + c.id + " bonus is not in the bottom four rows");
          ids.push(c.id);
          row += 1;
        });
      });
      const marked = flat.filter((c) => c.bonus === "Y");
      const eligible = marked.length ? marked : flat.filter((c) => c.bonus !== "N");
      assert.ok(eligible.length >= 1, file + " " + rd + " has no bonus");
      for (const c of eligible) {
        assert.ok(bottom.has(c.points), file + " " + rd + " " + c.id + " worth " + c.points + " can become a bonus outside the bottom four rows");
      }
    }
    assert.equal(new Set(ids).size, 60);
    assert.equal(g.game.final.row, 62);
    assert.equal(g.game.final.id, "final");
    assert.equal(g.game.final.bonus, "");
    assert.equal(g.game.final.media, "");
    assert.ok(g.game.final.category);
    assert.match(g.game.final.question, /^(What|Who) /);
    assert.ok(g.game.final.answer.length > 12);
  }
});

test("Jones House boards keep response words out of the clue", () => {
  for (const [file] of JONES) {
    for (const c of cluesOf(read(file), file)) {
      const hits = leakedWords(c.q, c.a);
      assert.deepEqual(hits, [], file + " leaks " + hits.join(", ") + " in: " + c.q);
    }
  }
});

test("Jones House boards do not repeat a question or answer", () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".json") && f !== "index.json");
  const names = JONES.map(([file]) => file);
  const prior = files.filter((f) => !names.includes(f)).flatMap((f) => cluesOf(read(f), f));
  const fresh = names.flatMap((f) => cluesOf(read(f), f));
  const oldQ = new Set(prior.map((c) => norm(c.q)));
  const oldA = new Set(prior.map((c) => norm(c.a)));
  const oldCore = new Set(prior.map((c) => core(c.q)));
  const seenQ = new Set();
  const seenA = new Set();
  const seenCore = new Set();
  for (const c of fresh) {
    const q = norm(c.q);
    const a = norm(c.a);
    const k = core(c.q);
    assert.equal(oldQ.has(q), false, "question already used: " + c.q);
    assert.equal(oldA.has(a), false, "answer already used: " + c.a);
    assert.equal(oldCore.has(k), false, "same response as an existing clue: " + c.q);
    assert.equal(seenQ.has(q), false, "duplicate question: " + c.q);
    assert.equal(seenA.has(a), false, "duplicate answer: " + c.a);
    assert.equal(seenCore.has(k), false, "duplicate response: " + c.q);
    for (const alt of altCores(c.q)) {
      assert.equal(oldCore.has(alt), false, "accepted alternate already used: " + alt);
      assert.equal(seenCore.has(alt), false, "duplicate accepted alternate: " + alt);
      seenCore.add(alt);
    }
    seenQ.add(q);
    seenA.add(a);
    seenCore.add(k);
  }
  assert.equal(fresh.length, 122);
});

/* 12 28 26 Gigi and Bears. Same strict rules as Jones House:
   bonus only in the bottom four rows, no response word in the clue,
   no repeated question or answer against the other boards. */
const GIGI = [
  ["12-28-26-gigi-and-bears.json", "Mixed"],
];

test("Gigi and Bears matches the schema and is registered", () => {
  const index = read("index.json");
  const listed = new Map(index.games.map((g) => [g.file, g]));
  for (const [file, audience] of GIGI) {
    const g = read(file);
    const line = listed.get(file);
    assert.ok(line, file + " is missing from games/index.json");
    assert.equal(line.title, g.title);
    assert.equal(line.audience, audience);
    assert.equal(g.audience, audience);
    assert.equal(g.game.rounds.first.cats.length, 6);
    assert.equal(g.game.rounds.second.cats.length, 6);
    const ids = [];
    let row = 2;
    for (const rd of ["first", "second"]) {
      const prefix = rd === "first" ? "f" : "s";
      const top = POINTS[rd][0];
      const bottom = new Set(POINTS[rd].slice(1));
      const flat = [];
      g.game.rounds[rd].cats.forEach((cat, col) => {
        assert.equal(cat.clues.length, 5, cat.name);
        cat.clues.forEach((c, i) => {
          flat.push(c);
          assert.equal(c.points, POINTS[rd][i], cat.name + " " + c.points);
          assert.equal(c.row, row);
          assert.equal(c.id, prefix + (col * 5 + i));
          assert.equal(c.category, cat.name);
          assert.ok(c.bonus === "" || c.bonus === "Y" || c.bonus === "N", c.id + " bonus");
          assert.equal(c.media, "");
          assert.match(c.question, /^(What|Who) /);
          assert.ok(c.answer.length > 12, c.id);
          if (c.points === top) assert.equal(c.bonus, "N", file + " " + c.id + " is the top clue and must never be a bonus");
          if (c.bonus === "Y") assert.ok(bottom.has(c.points), file + " " + c.id + " bonus is not in the bottom four rows");
          ids.push(c.id);
          row += 1;
        });
      });
      const marked = flat.filter((c) => c.bonus === "Y");
      const eligible = marked.length ? marked : flat.filter((c) => c.bonus !== "N");
      assert.ok(eligible.length >= 1, file + " " + rd + " has no bonus");
      for (const c of eligible) {
        assert.ok(bottom.has(c.points), file + " " + rd + " " + c.id + " worth " + c.points + " can become a bonus outside the bottom four rows");
      }
    }
    assert.equal(new Set(ids).size, 60);
    assert.equal(g.game.final.row, 62);
    assert.equal(g.game.final.id, "final");
    assert.equal(g.game.final.bonus, "");
    assert.equal(g.game.final.media, "");
    assert.ok(g.game.final.category);
    assert.match(g.game.final.question, /^(What|Who) /);
    assert.ok(g.game.final.answer.length > 12);
  }
});

test("Gigi and Bears keeps response words out of the clue", () => {
  for (const [file] of GIGI) {
    for (const c of cluesOf(read(file), file)) {
      const hits = leakedWords(c.q, c.a);
      assert.deepEqual(hits, [], file + " leaks " + hits.join(", ") + " in: " + c.q);
    }
  }
});

test("Gigi and Bears does not repeat a question or answer", () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".json") && f !== "index.json");
  const names = GIGI.map(([file]) => file);
  const prior = files.filter((f) => !names.includes(f)).flatMap((f) => cluesOf(read(f), f));
  const fresh = names.flatMap((f) => cluesOf(read(f), f));
  const oldQ = new Set(prior.map((c) => norm(c.q)));
  const oldA = new Set(prior.map((c) => norm(c.a)));
  const oldCore = new Set(prior.map((c) => core(c.q)));
  const seenQ = new Set();
  const seenA = new Set();
  const seenCore = new Set();
  for (const c of fresh) {
    const q = norm(c.q);
    const a = norm(c.a);
    const k = core(c.q);
    assert.equal(oldQ.has(q), false, "question already used: " + c.q);
    assert.equal(oldA.has(a), false, "answer already used: " + c.a);
    assert.equal(oldCore.has(k), false, "same response as an existing clue: " + c.q);
    assert.equal(seenQ.has(q), false, "duplicate question: " + c.q);
    assert.equal(seenA.has(a), false, "duplicate answer: " + c.a);
    assert.equal(seenCore.has(k), false, "duplicate response: " + c.q);
    for (const alt of altCores(c.q)) {
      assert.equal(oldCore.has(alt), false, "accepted alternate already used: " + alt);
      assert.equal(seenCore.has(alt), false, "duplicate accepted alternate: " + alt);
      seenCore.add(alt);
    }
    seenQ.add(q);
    seenA.add(a);
    seenCore.add(k);
  }
  assert.equal(fresh.length, 61);
});

/* Kids 1 through Kids 10. Same strict rules as Gigi and Bears:
   bonus only in the bottom four rows, no response word in the clue
   (including a compound piece such as "ball" inside "baseball", and
   no sibling answer inside another clue in the same category),
   no repeated question or answer against the other boards. */
const KIDS10 = [
  ["kids-1.json", "Kids"],
  ["kids-2.json", "Kids"],
  ["kids-3.json", "Kids"],
  ["kids-4.json", "Kids"],
  ["kids-5.json", "Kids"],
  ["kids-6.json", "Kids"],
  ["kids-7.json", "Kids"],
  ["kids-8.json", "Kids"],
  ["kids-9.json", "Kids"],
  ["kids-10.json", "Kids"],
];

/* Short scraps that sit on the edge of an unrelated word, such as "can" in "pelican". */
const FRAGMENT = new Set("can one row out bar all ant man ear art age red top way ion ent her ate end per odd own off use".split(" "));

function compoundHits(question, clue) {
  const awords = [...new Set(responseTexts(question).flatMap((text) => tokens(text).filter((w) => !STOP.has(w) && w.length >= 3)))];
  const cwords = tokens(clue).filter((w) => !STOP.has(w) && w.length >= 3);
  const hits = [];
  const piece = (short, long) => {
    if (FRAGMENT.has(short) || short.length < 3 || long.length <= short.length) return false;
    if (!(long.startsWith(short) || long.endsWith(short))) return false;
    const added = long.length - short.length;
    if (added < 2) return false;
    return short.length >= 4 || added >= 3;
  };
  for (const aw of awords) {
    for (const cw of cwords) {
      if (aw === cw) continue;
      if (piece(cw, aw)) hits.push(cw + " inside " + aw);
      else if (piece(aw, cw)) hits.push(aw + " inside " + cw);
    }
  }
  return hits;
}

/* "Mount Kilimanjaro" / "Kilimanjaro", "Great Wall of China" / "Great Wall",
   and "Paddington (Bear)" / "Paddington" count as the same response. */
function variantKeys(q) {
  const raw = String(q).replace(/\(\s*accept\s+[^)]*\)/gi, " ");
  const stripped = raw.replace(/\([^)]*\)/g, " ");
  const keys = new Set();
  for (const text of [raw, stripped]) {
    let c = core(text).replace(/^(a |an |the )+/, "").trim();
    if (!c) continue;
    keys.add(c);
    const noMount = c.replace(/^mount /, "");
    if (noMount) keys.add(noMount);
    const noOf = c.replace(/ of [a-z0-9 ]+$/, "").trim().replace(/^(a |an |the )+/, "");
    if (noOf) keys.add(noOf);
  }
  String(q).replace(/\(\s*accept\s+([^)]*)\)/gi, (_, inner) => {
    inner.split(/\bor\b/i).forEach((part) => {
      for (const k of variantKeys(part)) keys.add(k);
    });
    return "";
  });
  return [...keys].filter(Boolean);
}

test("Kids 1-10 match the schema and are registered", () => {
  const index = read("index.json");
  const listed = new Map(index.games.map((g) => [g.file, g]));
  for (const [file, audience] of KIDS10) {
    const g = read(file);
    const line = listed.get(file);
    assert.ok(line, file + " is missing from games/index.json");
    assert.equal(line.title, g.title);
    assert.equal(line.audience, audience);
    assert.equal(g.audience, audience);
    assert.equal(g.game.rounds.first.cats.length, 6);
    assert.equal(g.game.rounds.second.cats.length, 6);
    const ids = [];
    let row = 2;
    for (const rd of ["first", "second"]) {
      const prefix = rd === "first" ? "f" : "s";
      const top = POINTS[rd][0];
      const bottom = new Set(POINTS[rd].slice(1));
      const flat = [];
      g.game.rounds[rd].cats.forEach((cat, col) => {
        assert.equal(cat.clues.length, 5, cat.name);
        cat.clues.forEach((c, i) => {
          flat.push(c);
          assert.equal(c.points, POINTS[rd][i], cat.name + " " + c.points);
          assert.equal(c.row, row);
          assert.equal(c.id, prefix + (col * 5 + i));
          assert.equal(c.category, cat.name);
          assert.ok(c.bonus === "" || c.bonus === "Y" || c.bonus === "N", c.id + " bonus");
          assert.equal(c.media, "");
          assert.match(c.question, /^(What|Who) /);
          assert.ok(c.answer.length > 12, c.id);
          if (c.points === top) assert.equal(c.bonus, "N", file + " " + c.id + " is the top clue and must never be a bonus");
          if (c.bonus === "Y") assert.ok(bottom.has(c.points), file + " " + c.id + " bonus is not in the bottom four rows");
          ids.push(c.id);
          row += 1;
        });
      });
      const marked = flat.filter((c) => c.bonus === "Y");
      const eligible = marked.length ? marked : flat.filter((c) => c.bonus !== "N");
      assert.ok(eligible.length >= 1, file + " " + rd + " has no bonus");
      for (const c of eligible) {
        assert.ok(bottom.has(c.points), file + " " + rd + " " + c.id + " worth " + c.points + " can become a bonus outside the bottom four rows");
      }
    }
    assert.equal(new Set(ids).size, 60);
    assert.equal(g.game.final.row, 62);
    assert.equal(g.game.final.id, "final");
    assert.equal(g.game.final.bonus, "");
    assert.equal(g.game.final.media, "");
    assert.ok(g.game.final.category);
    assert.match(g.game.final.question, /^(What|Who) /);
    assert.ok(g.game.final.answer.length > 12);
  }
});

test("Kids 1-10 keep response words out of the clue", () => {
  for (const [file] of KIDS10) {
    const g = read(file);
    const own = [];
    for (const rd of ["first", "second"]) {
      const round = [];
      for (const cat of g.game.rounds[rd].cats) for (const c of cat.clues) round.push(c);
      for (const c of round) {
        const hits = leakedWords(c.question, c.answer).concat(compoundHits(c.question, c.answer));
        assert.deepEqual(hits, [], file + " leaks " + hits.join(", ") + " in: " + c.question);
        for (const o of round) {
          if (o === c) continue;
          const cross = leakedWords(o.question, c.answer).concat(compoundHits(o.question, c.answer));
          assert.deepEqual(cross, [], file + " " + rd + " cross leak " + cross.join(", ") + " from " + o.question + " into " + c.question);
        }
        own.push(c);
      }
    }
    const fin = g.game.final;
    const fhits = leakedWords(fin.question, fin.answer).concat(compoundHits(fin.question, fin.answer));
    assert.deepEqual(fhits, [], file + " final leaks " + fhits.join(", "));
    assert.equal(own.length, 60);
  }
});

test("Kids 1-10 do not repeat a question or answer", () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".json") && f !== "index.json");
  const names = KIDS10.map(([file]) => file);
  const prior = files.filter((f) => !names.includes(f)).flatMap((f) => cluesOf(read(f), f));
  const fresh = names.flatMap((f) => cluesOf(read(f), f));
  const oldQ = new Set(prior.map((c) => norm(c.q)));
  const oldA = new Set(prior.map((c) => norm(c.a)));
  const oldCore = new Set(prior.map((c) => core(c.q)));
  const oldVariant = new Set(prior.flatMap((c) => variantKeys(c.q)));
  const seenQ = new Set();
  const seenA = new Set();
  const seenCore = new Set();
  const seenVariant = new Set();
  for (const c of fresh) {
    const q = norm(c.q);
    const a = norm(c.a);
    const k = core(c.q);
    assert.equal(oldQ.has(q), false, "question already used: " + c.q);
    assert.equal(oldA.has(a), false, "answer already used: " + c.a);
    assert.equal(oldCore.has(k), false, "same response as an existing clue: " + c.q);
    assert.equal(seenQ.has(q), false, "duplicate question: " + c.q);
    assert.equal(seenA.has(a), false, "duplicate answer: " + c.a);
    assert.equal(seenCore.has(k), false, "duplicate response: " + c.q);
    for (const alt of altCores(c.q)) {
      assert.equal(oldCore.has(alt), false, "accepted alternate already used: " + alt);
      assert.equal(seenCore.has(alt), false, "duplicate accepted alternate: " + alt);
      seenCore.add(alt);
    }
    for (const v of variantKeys(c.q)) {
      assert.equal(oldVariant.has(v), false, "variant of an existing response: " + v + " in " + c.q);
      assert.equal(seenVariant.has(v), false, "variant repeats another new response: " + v + " in " + c.q);
      seenVariant.add(v);
    }
    seenQ.add(q);
    seenA.add(a);
    seenCore.add(k);
  }
  assert.equal(fresh.length, 610);
});

/* December Thirtieth Game One and Game Two. Half kids, half teens in each round.
   Same strict rules as Kids 1-10: bonus only in the bottom four rows,
   no response word in the clue (including a compound piece), no sibling
   answer inside another clue in the same round, and no repeated question
   or answer against the other boards. */
const DEC30 = [
  ["december-30-game-1.json", "Mixed"],
  ["december-30-game-2.json", "Mixed"],
];

test("December Thirtieth games match the schema and are registered", () => {
  const index = read("index.json");
  const listed = new Map(index.games.map((g) => [g.file, g]));
  for (const [file, audience] of DEC30) {
    const g = read(file);
    const line = listed.get(file);
    assert.ok(line, file + " is missing from games/index.json");
    assert.equal(line.title, g.title);
    assert.equal(line.audience, audience);
    assert.equal(g.audience, audience);
    assert.equal(g.game.rounds.first.cats.length, 6);
    assert.equal(g.game.rounds.second.cats.length, 6);
    const ids = [];
    let row = 2;
    for (const rd of ["first", "second"]) {
      const prefix = rd === "first" ? "f" : "s";
      const top = POINTS[rd][0];
      const bottom = new Set(POINTS[rd].slice(1));
      const names = g.game.rounds[rd].cats.map((cat) => cat.name);
      assert.equal(names.filter((n) => /\(Kids\)/.test(n)).length, 3, file + " " + rd + " kids");
      assert.equal(names.filter((n) => /\(Teens\)/.test(n)).length, 3, file + " " + rd + " teens");
      const flat = [];
      g.game.rounds[rd].cats.forEach((cat, col) => {
        assert.equal(cat.clues.length, 5, cat.name);
        cat.clues.forEach((c, i) => {
          flat.push(c);
          assert.equal(c.points, POINTS[rd][i], cat.name + " " + c.points);
          assert.equal(c.row, row);
          assert.equal(c.id, prefix + (col * 5 + i));
          assert.equal(c.category, cat.name);
          assert.ok(c.bonus === "" || c.bonus === "Y" || c.bonus === "N", c.id + " bonus");
          assert.equal(c.media, "");
          assert.match(c.question, /^(What|Who) /);
          assert.ok(c.answer.length > 12, c.id);
          if (c.points === top) assert.equal(c.bonus, "N", file + " " + c.id + " is the top clue and must never be a bonus");
          if (c.bonus === "Y") assert.ok(bottom.has(c.points), file + " " + c.id + " bonus is not in the bottom four rows");
          ids.push(c.id);
          row += 1;
        });
      });
      const marked = flat.filter((c) => c.bonus === "Y");
      const eligible = marked.length ? marked : flat.filter((c) => c.bonus !== "N");
      assert.ok(eligible.length >= 1, file + " " + rd + " has no bonus");
      for (const c of eligible) {
        assert.ok(bottom.has(c.points), file + " " + rd + " " + c.id + " worth " + c.points + " can become a bonus outside the bottom four rows");
      }
    }
    assert.equal(new Set(ids).size, 60);
    assert.equal(g.game.final.row, 62);
    assert.equal(g.game.final.id, "final");
    assert.equal(g.game.final.bonus, "");
    assert.equal(g.game.final.media, "");
    assert.ok(g.game.final.category);
    assert.match(g.game.final.question, /^(What|Who) /);
    assert.ok(g.game.final.answer.length > 12);
  }
});

test("December Thirtieth games keep response words out of the clue", () => {
  for (const [file] of DEC30) {
    const g = read(file);
    const own = [];
    for (const rd of ["first", "second"]) {
      const round = [];
      for (const cat of g.game.rounds[rd].cats) for (const c of cat.clues) round.push(c);
      for (const c of round) {
        const hits = leakedWords(c.question, c.answer).concat(compoundHits(c.question, c.answer));
        assert.deepEqual(hits, [], file + " leaks " + hits.join(", ") + " in: " + c.question);
        for (const o of round) {
          if (o === c) continue;
          const cross = leakedWords(o.question, c.answer).concat(compoundHits(o.question, c.answer));
          assert.deepEqual(cross, [], file + " " + rd + " cross leak " + cross.join(", ") + " from " + o.question + " into " + c.question);
        }
        own.push(c);
      }
    }
    const fin = g.game.final;
    const fhits = leakedWords(fin.question, fin.answer).concat(compoundHits(fin.question, fin.answer));
    assert.deepEqual(fhits, [], file + " final leaks " + fhits.join(", "));
    assert.equal(own.length, 60);
  }
});

test("December Thirtieth games do not repeat a question or answer", () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".json") && f !== "index.json");
  const names = DEC30.map(([file]) => file);
  const prior = files.filter((f) => !names.includes(f)).flatMap((f) => cluesOf(read(f), f));
  const fresh = names.flatMap((f) => cluesOf(read(f), f));
  const oldQ = new Set(prior.map((c) => norm(c.q)));
  const oldA = new Set(prior.map((c) => norm(c.a)));
  const oldCore = new Set(prior.map((c) => core(c.q)));
  const oldVariant = new Set(prior.flatMap((c) => variantKeys(c.q)));
  const seenQ = new Set();
  const seenA = new Set();
  const seenCore = new Set();
  const seenVariant = new Set();
  for (const c of fresh) {
    const q = norm(c.q);
    const a = norm(c.a);
    const k = core(c.q);
    assert.equal(oldQ.has(q), false, "question already used: " + c.q);
    assert.equal(oldA.has(a), false, "answer already used: " + c.a);
    assert.equal(oldCore.has(k), false, "same response as an existing clue: " + c.q);
    assert.equal(seenQ.has(q), false, "duplicate question: " + c.q);
    assert.equal(seenA.has(a), false, "duplicate answer: " + c.a);
    assert.equal(seenCore.has(k), false, "duplicate response: " + c.q);
    for (const alt of altCores(c.q)) {
      assert.equal(oldCore.has(alt), false, "accepted alternate already used: " + alt);
      assert.equal(seenCore.has(alt), false, "duplicate accepted alternate: " + alt);
      seenCore.add(alt);
    }
    for (const v of variantKeys(c.q)) {
      assert.equal(oldVariant.has(v), false, "variant of an existing response: " + v + " in " + c.q);
      assert.equal(seenVariant.has(v), false, "variant repeats another new response: " + v + " in " + c.q);
      seenVariant.add(v);
    }
    seenQ.add(q);
    seenA.add(a);
    seenCore.add(k);
  }
  assert.equal(fresh.length, 122);
});
