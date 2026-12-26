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
