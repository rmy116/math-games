'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const E = require('./engine.js');

test('sum regions, including 0 pips and a single cell', () => {
  assert.equal(E.evaluateRegion('sum', 0, [0]), true);
  assert.equal(E.evaluateRegion('sum', 0, [0, 0]), true);
  assert.equal(E.evaluateRegion('sum', 1, [0]), false);
  assert.equal(E.evaluateRegion('sum', 6, [6]), true);
  assert.equal(E.evaluateRegion('sum', 5, [6]), false);
  assert.equal(E.evaluateRegion('sum', 10, [6, 3, 1]), true);
  assert.equal(E.evaluateRegion('sum', 10, [6, 3, 0]), false);
  assert.equal(E.evaluateRegion('sum', 12, [6, 6]), true);
});

test('equal regions, including a single cell and zeros', () => {
  assert.equal(E.evaluateRegion('=', null, [0]), true);
  assert.equal(E.evaluateRegion('eq', null, [4]), true);
  assert.equal(E.evaluateRegion('eq', null, [0, 0]), true);
  assert.equal(E.evaluateRegion('eq', null, [3, 3, 3]), true);
  assert.equal(E.evaluateRegion('eq', null, [3, 3, 2]), false);
  assert.equal(E.evaluateRegion('equal', null, []), true);
});

test('not-equal regions, including multi-cell repeats and a full pip set', () => {
  assert.equal(E.evaluateRegion('≠', null, [0]), true);
  assert.equal(E.evaluateRegion('neq', null, [5]), true);
  assert.equal(E.evaluateRegion('neq', null, [0, 1, 2, 3]), true);
  assert.equal(E.evaluateRegion('neq', null, [1, 1]), false);
  assert.equal(E.evaluateRegion('neq', null, [0, 0, 1]), false);
  assert.equal(E.evaluateRegion('neq', null, [4, 2, 4]), false);
  assert.equal(E.evaluateRegion('≠', null, [0, 1, 2, 3, 4, 5, 6]), true);
  assert.equal(E.evaluateRegion('neq', null, [0, 1, 2, 3, 4, 5, 6, 0]), false);
});

test('greater-than and less-than regions, including 0 pips and multi-cell sums', () => {
  assert.equal(E.evaluateRegion('>', 0, [0]), false);
  assert.equal(E.evaluateRegion('>', -1, [0]), true);
  assert.equal(E.evaluateRegion('gt', 0, [0, 1]), true);
  assert.equal(E.evaluateRegion('gt', 5, [2, 2, 2]), true);
  assert.equal(E.evaluateRegion('gt', 6, [2, 2, 2]), false);
  assert.equal(E.evaluateRegion('gt', 5, [6]), true);
  assert.equal(E.evaluateRegion('gt', 6, [6]), false);
  assert.equal(E.evaluateRegion('<', 1, [0]), true);
  assert.equal(E.evaluateRegion('<', 0, [0]), false);
  assert.equal(E.evaluateRegion('lt', 7, [6, 0]), true);
  assert.equal(E.evaluateRegion('lt', 6, [3, 3]), false);
  assert.equal(E.evaluateRegion('lt', 6, [6]), false);
  assert.equal(E.evaluateRegion('lt', 9, [2, 3, 3]), true);
  assert.equal(E.evaluateRegion('<', 8, [2, 3, 3]), false);
});

test('empty regions accept every pip list', () => {
  assert.equal(E.evaluateRegion('empty', null, []), true);
  assert.equal(E.evaluateRegion('empty', 4, [0]), true);
  assert.equal(E.evaluateRegion('blank', 0, [6, 6, 6]), true);
  assert.equal(E.evaluateRegion('none', 3, [1, 2, 3]), true);
});

function assertWellFormed(puzzle, level) {
  const spec = E.LEVELS[level];
  assert.equal(puzzle.level, level);
  assert.ok(puzzle.tray.length >= spec.min && puzzle.tray.length <= spec.max, 'domino count');
  assert.equal(puzzle.cells.length, puzzle.tray.length * 2, '2N cells');
  const keys = puzzle.tray.map((d) => E.dominoKey(d.lo, d.hi));
  assert.equal(new Set(keys).size, keys.length, 'no duplicate dominoes');
  keys.forEach((key) => {
    const parts = key.split('-').map(Number);
    assert.ok(parts[0] >= 0 && parts[1] <= 6 && parts[0] <= parts[1]);
  });
  const seen = new Set();
  puzzle.cells.forEach((cell) => {
    const id = cell.x + ',' + cell.y;
    assert.equal(seen.has(id), false, 'duplicate cell');
    seen.add(id);
    assert.ok(cell.x >= 0 && cell.x < puzzle.width);
    assert.ok(cell.y >= 0 && cell.y < puzzle.height);
    assert.ok(puzzle.regions[cell.region], 'region id');
  });
  puzzle.solution.forEach((place) => {
    assert.equal(Math.abs(place.x1 - place.x2) + Math.abs(place.y1 - place.y2), 1, 'domino tiling');
  });
  const planted = E.checkSolution(puzzle, puzzle.solution);
  assert.equal(planted.ok, true, planted.reason);
}

test('generated puzzles at every level are solvable with their own tray', () => {
  const counts = { kids: 4, easy: 4, medium: 3, hard: 3 };
  Object.keys(counts).forEach((level) => {
    for (let i = 0; i < counts[level]; i++) {
      const puzzle = E.generate(level, {
        seed: 8000 + i * 131 + level.length * 17,
        timeBudgetMs: level === 'hard' ? 160 : 90
      });
      assertWellFormed(puzzle, level);
      const solved = E.solve(puzzle, { maxSolutions: 2, nodeBudget: 120000, timeBudgetMs: 900 });
      assert.ok(solved.solutions.length >= 1, level + ' solver found nothing, nodes ' + solved.nodes);
      assert.equal(E.checkSolution(puzzle, solved.solutions[0]).ok, true);
      if (solved.solutions.length > 1) {
        assert.equal(E.checkSolution(puzzle, solved.solutions[1]).ok, true, 'alternate solver solution');
      }
    }
  });
});

test('any arrangement that meets the rules wins, including one the puzzle did not store', () => {
  const loose = {
    level: 'kids',
    width: 2,
    height: 2,
    cells: [
      { x: 0, y: 0, region: 0 },
      { x: 1, y: 0, region: 0 },
      { x: 0, y: 1, region: 0 },
      { x: 1, y: 1, region: 0 }
    ],
    regions: [{ id: 0, type: 'sum', n: 10, color: 'sage', cells: [0, 1, 2, 3] }],
    tray: [{ lo: 1, hi: 2 }, { lo: 3, hi: 4 }],
    solution: [
      { x1: 0, y1: 0, p1: 1, x2: 1, y2: 0, p2: 2 },
      { x1: 0, y1: 1, p1: 3, x2: 1, y2: 1, p2: 4 }
    ]
  };
  assert.equal(E.checkSolution(loose, loose.solution).ok, true);
  const vertical = [
    { x1: 0, y1: 0, p1: 1, x2: 0, y2: 1, p2: 2 },
    { x1: 1, y1: 0, p1: 3, x2: 1, y2: 1, p2: 4 }
  ];
  assert.equal(E.checkSolution(loose, vertical).ok, true);
  const swapped = [
    { x1: 0, y1: 0, p1: 4, x2: 1, y2: 0, p2: 3 },
    { x1: 0, y1: 1, p1: 2, x2: 1, y2: 1, p2: 1 }
  ];
  assert.equal(E.checkSolution(loose, swapped).ok, true);
  assert.equal(E.checkSolution(loose, [
    { x1: 0, y1: 0, p1: 6, x2: 1, y2: 0, p2: 6 },
    { x1: 0, y1: 1, p1: 0, x2: 1, y2: 1, p2: 0 }
  ]).ok, false);
  assert.equal(E.checkSolution(loose, [
    { x1: 0, y1: 0, p1: 1, x2: 1, y2: 1, p2: 2 },
    { x1: 1, y1: 0, p1: 3, x2: 0, y2: 1, p2: 4 }
  ]).reason, 'tiling');

  const found = E.solve(loose, { maxSolutions: 4, nodeBudget: 5000, timeBudgetMs: 200 });
  assert.ok(found.solutions.length >= 2, 'solver should see more than the stored line');
  found.solutions.forEach((solution) => {
    assert.equal(E.checkSolution(loose, solution).ok, true);
  });

  const strict = {
    level: 'easy',
    width: 2,
    height: 2,
    cells: [
      { x: 0, y: 0, region: 0 },
      { x: 1, y: 0, region: 1 },
      { x: 0, y: 1, region: 0 },
      { x: 1, y: 1, region: 1 }
    ],
    regions: [
      { id: 0, type: 'eq', n: 0, color: 'sky', cells: [0, 2] },
      { id: 1, type: 'sum', n: 3, color: 'butter', cells: [1, 3] }
    ],
    tray: [{ lo: 3, hi: 3 }, { lo: 1, hi: 2 }],
    solution: [
      { x1: 0, y1: 0, p1: 3, x2: 0, y2: 1, p2: 3 },
      { x1: 1, y1: 0, p1: 1, x2: 1, y2: 1, p2: 2 }
    ]
  };
  assert.equal(E.checkSolution(strict, strict.solution).ok, true);
  const turned = E.checkSolution(strict, [
    { x1: 0, y1: 0, p1: 3, x2: 1, y2: 0, p2: 3 },
    { x1: 0, y1: 1, p1: 1, x2: 1, y2: 1, p2: 2 }
  ]);
  assert.equal(turned.ok, false);
  assert.ok(turned.failedRegions.indexOf(0) !== -1);
});

test('hint flags a solution domino that was placed on a different slot', () => {
  const puzzle = E.generate('easy', { seed: 4242, timeBudgetMs: 80 });
  const home = puzzle.solution[0];
  const slot = puzzle.solution[1];
  const lo = Math.min(home.p1, home.p2);
  const hi = Math.max(home.p1, home.p2);
  const placed = [{
    lo, hi,
    x1: slot.x1, y1: slot.y1, p1: lo,
    x2: slot.x2, y2: slot.y2, p2: hi
  }];
  const plan = E.planHint(puzzle, placed);
  assert.equal(plan.action, 'flag');
  assert.equal(plan.reason, 'elsewhere');
  assert.equal(plan.index, 0);
  assert.equal(plan.key, lo + '-' + hi);
  assert.deepEqual(E.planHint(puzzle, placed), plan);
  const correct = puzzle.solution.map((s) => ({
    lo: Math.min(s.p1, s.p2),
    hi: Math.max(s.p1, s.p2),
    x1: s.x1, y1: s.y1, p1: s.p1,
    x2: s.x2, y2: s.y2, p2: s.p2
  }));
  assert.equal(E.planHint(puzzle, correct).action, 'done');
});

test('boards are irregular domino shapes, not just filled rectangles', () => {
  function solid(puzzle) { return puzzle.cells.length === puzzle.width * puzzle.height; }
  ['easy', 'medium', 'hard'].forEach((level) => {
    let irregular = 0;
    for (let i = 0; i < 8; i++) {
      const puzzle = E.generate(level, { seed: 12000 + i * 23 + level.length, timeBudgetMs: level === 'hard' ? 140 : 80 });
      assert.ok(puzzle.width <= 8, level + ' stays phone-width ' + puzzle.width);
      assert.equal(puzzle.cells.length, puzzle.tray.length * 2);
      if (!solid(puzzle)) irregular++;
      assert.equal(E.checkSolution(puzzle, puzzle.solution).ok, true);
    }
    assert.ok(irregular >= 6, level + ' irregular shapes ' + irregular + '/8');
  });
  let kidsIrregular = 0;
  for (let i = 0; i < 8; i++) {
    const puzzle = E.generate('kids', { seed: 4400 + i * 11, timeBudgetMs: 60 });
    if (!solid(puzzle)) kidsIrregular++;
  }
  assert.ok(kidsIrregular >= 4, 'kids irregular ' + kidsIrregular + '/8');
});

test('dotted region outline skips edges shared inside the group', () => {
  const cell = 10, gap = 4, inset = 1;
  const segs = E.regionOutline([{ x: 0, y: 0 }, { x: 1, y: 0 }], cell, gap, inset);
  function crossesShared(seg) {
    const vertical = seg[0] === seg[2];
    if (!vertical) return false;
    const x = seg[0];
    const onFirstRight = x === cell - inset;
    const onSecondLeft = x === cell + gap + inset;
    return onFirstRight || onSecondLeft;
  }
  assert.equal(segs.some(crossesShared), false);
  const path = E.outlinePath([{ x: 0, y: 0 }, { x: 1, y: 0 }], cell, gap, inset);
  assert.ok(path.indexOf('M ') === 0 && path.indexOf('Z') > 0);
  const one = E.regionOutline([{ x: 0, y: 0 }], cell, gap, inset);
  assert.equal(one.length, 4);
  one.forEach((seg) => assert.ok(seg[0] === seg[2] || seg[1] === seg[3], 'axis aligned'));
  ['easy', 'medium', 'hard'].forEach((level) => {
    const puzzle = E.generate(level, { seed: 77 + level.length, timeBudgetMs: 100 });
    puzzle.regions.forEach((reg) => {
      if (reg.type === 'empty') return;
      const coords = reg.cells.map((i) => puzzle.cells[i]);
      const drawn = E.regionOutline(coords, 30, 4, 2);
      drawn.forEach((seg) => assert.ok(seg[0] === seg[2] || seg[1] === seg[3]));
      for (let i = 0; i < drawn.length; i++) {
        const a = drawn[i], b = drawn[(i + 1) % drawn.length];
        assert.equal(a[2], b[0]);
        assert.equal(a[3], b[1]);
      }
    });
  });
});

test('less-than regions are never true for every pip value', () => {
  ['kids', 'easy', 'medium', 'hard'].forEach((level) => {
    const n = level === 'hard' ? 4 : 6;
    for (let i = 0; i < n; i++) {
      const puzzle = E.generate(level, { seed: 9100 + i * 19 + level.length * 3, timeBudgetMs: level === 'hard' ? 140 : 80 });
      puzzle.regions.forEach((reg) => {
        if (reg.type === 'empty') assert.equal(reg.color, 'plain');
        if (reg.type !== 'lt') return;
        assert.ok(
          reg.n <= 6 * reg.cells.length,
          level + ' generated <' + reg.n + ' on ' + reg.cells.length + ' cells'
        );
      });
    }
  });
});
