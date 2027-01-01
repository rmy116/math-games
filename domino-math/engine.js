/* Domino Math puzzle engine.
   Double-six dominoes, region rules, a fast generator, and a backtracking solver.
   Works in the browser (window.DominoMath) and in Node (module.exports). */
(function (global) {
  'use strict';

  var COLORS = ['peach', 'sage', 'sky', 'lilac', 'butter', 'mint', 'rose', 'sand'];
  var DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  var LEVELS = {
    kids: { id: 'kids', label: 'Kids', min: 3, max: 4, blurb: 'A few dominoes and friendly rules.' },
    easy: { id: 'easy', label: 'Easy', min: 5, max: 6, blurb: 'A small board with a clear first move.' },
    medium: { id: 'medium', label: 'Medium', min: 7, max: 9, blurb: 'Bigger shapes and trickier regions.' },
    hard: { id: 'hard', label: 'Hard', min: 12, max: 15, blurb: 'A full board and tighter logic.' }
  };

  function rngFromSeed(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randInt(rng, lo, hi) {
    return lo + Math.floor(rng() * (hi - lo + 1));
  }

  function shuffle(list, rng) {
    for (var i = list.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var tmp = list[i];
      list[i] = list[j];
      list[j] = tmp;
    }
    return list;
  }

  function allDominoes() {
    var out = [];
    for (var a = 0; a <= 6; a++) {
      for (var b = a; b <= 6; b++) out.push({ lo: a, hi: b });
    }
    return out;
  }

  function dominoKey(lo, hi) {
    return (lo <= hi ? lo : hi) + '-' + (lo <= hi ? hi : lo);
  }

  function normalizeType(type) {
    if (type === '=' || type === 'equal') return 'eq';
    if (type === '≠' || type === '!=' || type === 'ne' || type === 'not-equal' || type === 'notequal') return 'neq';
    if (type === '>' || type === 'greater' || type === 'gt') return 'gt';
    if (type === '<' || type === 'less' || type === 'lt') return 'lt';
    if (type === 'blank' || type === 'none' || type === 'free' || type === 'empty') return 'empty';
    return type;
  }

  /* values is the list of pip numbers sitting in the region (0–6). */
  function evaluateRegion(type, target, values) {
    var kind = normalizeType(type);
    var vals = values || [];
    var sum = 0;
    for (var i = 0; i < vals.length; i++) sum += vals[i];
    if (kind === 'sum') return sum === target;
    if (kind === 'eq') {
      for (var e = 1; e < vals.length; e++) if (vals[e] !== vals[0]) return false;
      return true;
    }
    if (kind === 'neq') {
      var seen = Object.create(null);
      for (var n = 0; n < vals.length; n++) {
        if (seen[vals[n]]) return false;
        seen[vals[n]] = 1;
      }
      return true;
    }
    if (kind === 'gt') return sum > target;
    if (kind === 'lt') return sum < target;
    if (kind === 'empty') return true;
    return false;
  }

  function adjacentCells(x1, y1, x2, y2) {
    return Math.abs(x1 - x2) + Math.abs(y1 - y2) === 1;
  }

  function checkSolution(puzzle, placements) {
    var failed = { ok: false, win: false, failedRegions: [], reason: 'invalid' };
    if (!puzzle || !placements) return failed;
    var cellAt = new Map();
    puzzle.cells.forEach(function (c, i) { cellAt.set(c.x + ',' + c.y, i); });
    if (placements.length !== puzzle.tray.length) {
      return { ok: false, win: false, failedRegions: [], reason: 'count' };
    }
    var bag = new Map();
    puzzle.tray.forEach(function (d) {
      var k = dominoKey(d.lo, d.hi);
      bag.set(k, (bag.get(k) || 0) + 1);
    });
    var values = new Array(puzzle.cells.length).fill(null);
    for (var i = 0; i < placements.length; i++) {
      var p = placements[i];
      if (!p || !adjacentCells(p.x1, p.y1, p.x2, p.y2)) {
        return { ok: false, win: false, failedRegions: [], reason: 'tiling' };
      }
      if (!Number.isInteger(p.p1) || !Number.isInteger(p.p2) || p.p1 < 0 || p.p1 > 6 || p.p2 < 0 || p.p2 > 6) {
        return { ok: false, win: false, failedRegions: [], reason: 'pip' };
      }
      var i1 = cellAt.get(p.x1 + ',' + p.y1);
      var i2 = cellAt.get(p.x2 + ',' + p.y2);
      if (i1 === undefined || i2 === undefined || values[i1] !== null || values[i2] !== null) {
        return { ok: false, win: false, failedRegions: [], reason: 'tiling' };
      }
      var key = dominoKey(p.p1, p.p2);
      if (!bag.get(key)) return { ok: false, win: false, failedRegions: [], reason: 'domino' };
      bag.set(key, bag.get(key) - 1);
      values[i1] = p.p1;
      values[i2] = p.p2;
    }
    for (var c = 0; c < values.length; c++) {
      if (values[c] === null) return { ok: false, win: false, failedRegions: [], reason: 'tiling' };
    }
    var failedRegions = [];
    puzzle.regions.forEach(function (reg) {
      var vals = reg.cells.map(function (idx) { return values[idx]; });
      if (!evaluateRegion(reg.type, reg.n, vals)) failedRegions.push(reg.id);
    });
    return {
      ok: failedRegions.length === 0,
      win: failedRegions.length === 0,
      failedRegions: failedRegions,
      reason: failedRegions.length ? 'region' : 'ok',
      values: values
    };
  }

  function rectangle(cols, rows) {
    var cells = [];
    var tiling = [];
    for (var y = 0; y < rows; y++) {
      for (var x = 0; x < cols; x++) cells.push({ x: x, y: y });
    }
    if (rows % 2 === 0) {
      for (var y2 = 0; y2 < rows; y2 += 2) {
        for (var x2 = 0; x2 < cols; x2++) tiling.push([{ x: x2, y: y2 }, { x: x2, y: y2 + 1 }]);
      }
    } else if (cols % 2 === 0) {
      for (var y3 = 0; y3 < rows; y3++) {
        for (var x3 = 0; x3 < cols; x3 += 2) tiling.push([{ x: x3, y: y3 }, { x: x3 + 1, y: y3 }]);
      }
    }
    return { cells: cells, tiling: tiling, width: cols, height: rows };
  }

  function boundsOf(points) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    return { minX: minX, minY: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  }

  function growShape(n, level, rng) {
    var occ = new Set();
    var tiles = [];
    var points = [];
    function occupy(x, y) {
      occ.add(x + ',' + y);
      points.push({ x: x, y: y });
    }
    occupy(0, 0);
    occupy(1, 0);
    tiles.push([{ x: 0, y: 0 }, { x: 1, y: 0 }]);

    var caps = {
      kids: { w: 5, h: 4 },
      easy: { w: 6, h: 5 },
      medium: { w: 7, h: 6 },
      hard: { w: 8, h: 6 }
    }[level];
    var ideal = { kids: 0.74, easy: 0.66, medium: 0.6, hard: 0.56 }[level];

    for (var k = 1; k < n; k++) {
      var seen = new Set();
      var cands = [];
      occ.forEach(function (key) {
        var parts = key.split(',');
        var x = +parts[0], y = +parts[1];
        for (var d = 0; d < 4; d++) {
          var ax = x + DIRS[d][0], ay = y + DIRS[d][1];
          if (occ.has(ax + ',' + ay)) continue;
          var extensions = [DIRS[d], [-DIRS[d][1], DIRS[d][0]], [DIRS[d][1], -DIRS[d][0]]];
          for (var e = 0; e < extensions.length; e++) {
            var bx = ax + extensions[e][0], by = ay + extensions[e][1];
            if ((bx === ax && by === ay) || (bx === x && by === y)) continue;
            if (occ.has(bx + ',' + by)) continue;
            var loFirst = ax < bx || (ax === bx && ay <= by);
            var id = loFirst ? ax + ',' + ay + '|' + bx + ',' + by : bx + ',' + by + '|' + ax + ',' + ay;
            if (seen.has(id)) continue;
            seen.add(id);
            var trial = points.concat([{ x: ax, y: ay }, { x: bx, y: by }]);
            var b = boundsOf(trial);
            var fill = trial.length / (b.w * b.h);
            var score = 0;
            score -= Math.abs(fill - ideal) * 10;
            if (fill < 0.98) score += 4;
            if (fill > 0.9) score -= 6;
            score -= Math.max(0, b.w - caps.w) * 30;
            score -= Math.max(0, b.h - caps.h) * 30;
            score -= Math.max(0, Math.max(b.w / b.h, b.h / b.w) - 2.4) * 3;
            cands.push({ ax: ax, ay: ay, bx: bx, by: by, score: score, over: b.w > caps.w || b.h > caps.h });
          }
        }
      });
      if (!cands.length) return null;
      var bounded = cands.filter(function (c) { return !c.over; });
      if (bounded.length) cands = bounded;
      cands.sort(function (a, b) { return b.score - a.score; });
      var pool = level === 'kids' ? 4 : 8;
      var pick = cands[Math.floor(rng() * Math.min(pool, cands.length))];
      occupy(pick.ax, pick.ay);
      occupy(pick.bx, pick.by);
      tiles.push([{ x: pick.ax, y: pick.ay }, { x: pick.bx, y: pick.by }]);
    }

    var b = boundsOf(points);
    var cells = points.map(function (p) { return { x: p.x - b.minX, y: p.y - b.minY }; });
    var tiling = tiles.map(function (t) {
      return [
        { x: t[0].x - b.minX, y: t[0].y - b.minY },
        { x: t[1].x - b.minX, y: t[1].y - b.minY }
      ];
    });
    return { cells: cells, tiling: tiling, width: b.w, height: b.h };
  }

  function makeShape(n, level, rng) {
    if (level === 'kids' && rng() < 0.18) return rectangle(Math.max(n, 2), 2);
    var shape = null;
    for (var attempt = 0; attempt < 12; attempt++) {
      shape = growShape(n, level, rng);
      if (shape && shape.cells.length < shape.width * shape.height && shape.width <= 8) return shape;
    }
    return shape || rectangle(n, 2);
  }

  function regionSum(shapeCells, indices, pipAt) {
    var sum = 0;
    for (var i = 0; i < indices.length; i++) sum += pipAt.get(shapeCells[indices[i]].x + ',' + shapeCells[indices[i]].y);
    return sum;
  }

  function partition(cells, level, rng) {
    var n = cells.length;
    var index = new Map();
    cells.forEach(function (c, i) { index.set(c.x + ',' + c.y, i); });
    var neigh = cells.map(function (c) {
      var out = [];
      for (var d = 0; d < 4; d++) {
        var j = index.get((c.x + DIRS[d][0]) + ',' + (c.y + DIRS[d][1]));
        if (j !== undefined) out.push(j);
      }
      return out;
    });
    var remaining = new Set();
    for (var i = 0; i < n; i++) remaining.add(i);
    var ranges = {
      kids: [1, 2],
      easy: [1, 3],
      medium: [1, 4],
      hard: [2, 4]
    }[level];
    var regions = [];
    while (remaining.size) {
      var start = null;
      remaining.forEach(function (i) { if (start === null) start = i; });
      var target = randInt(rng, ranges[0], ranges[1]);
      if (level === 'kids' && rng() < 0.5) target = 1;
      if (level === 'easy' && rng() < 0.28) target = 1;
      if (level === 'hard' && rng() < 0.2) target = 1;
      if (remaining.size <= target) target = remaining.size;
      var group = [start];
      remaining.delete(start);
      while (group.length < target) {
        var frontier = [];
        for (var g = 0; g < group.length; g++) {
          var nb = neigh[group[g]];
          for (var k = 0; k < nb.length; k++) if (remaining.has(nb[k])) frontier.push(nb[k]);
        }
        if (!frontier.length) break;
        var pick = frontier[Math.floor(rng() * frontier.length)];
        group.push(pick);
        remaining.delete(pick);
      }
      regions.push(group);
    }
    return { regions: regions, neigh: neigh };
  }

  function colorRegions(cells, groups, neigh) {
    var adj = groups.map(function () { return new Set(); });
    for (var i = 0; i < cells.length; i++) {
      var ri = cells[i].region;
      var nb = neigh[i];
      for (var k = 0; k < nb.length; k++) {
        var rj = cells[nb[k]].region;
        if (ri !== rj) {
          adj[ri].add(rj);
          adj[rj].add(ri);
        }
      }
    }
    var colors = new Array(groups.length);
    for (var r = 0; r < groups.length; r++) {
      var used = new Set();
      adj[r].forEach(function (other) {
        if (colors[other]) used.add(colors[other]);
      });
      var choice = COLORS[r % COLORS.length];
      for (var c = 0; c < COLORS.length; c++) {
        if (!used.has(COLORS[c])) { choice = COLORS[c]; break; }
      }
      colors[r] = choice;
    }
    return colors;
  }

  function pickRule(vals, level, rng) {
    var sum = 0;
    for (var i = 0; i < vals.length; i++) sum += vals[i];
    var size = vals.length;
    var allEq = true;
    var seen = Object.create(null);
    var allDiff = true;
    for (var v = 0; v < size; v++) {
      if (vals[v] !== vals[0]) allEq = false;
      if (seen[vals[v]]) allDiff = false;
      seen[vals[v]] = 1;
    }
    var bag = [];
    function add(type, w) { for (var n = 0; n < w; n++) bag.push(type); }
    if (level === 'kids') {
      add('sum', 6);
      if (size >= 2 && allEq) add('eq', 3);
      if (sum >= 1) add('gt', 2);
      add('lt', 2);
    } else if (level === 'easy') {
      add('sum', 5);
      if (size >= 2 && allEq) add('eq', 3);
      if (size >= 2 && allDiff && size <= 5) add('neq', 2);
      if (sum >= 1) add('gt', 2);
      add('lt', 2);
    } else if (level === 'medium') {
      add('sum', 4);
      if (size >= 2 && allEq) add('eq', 3);
      if (size >= 2 && allDiff && size <= 6) add('neq', 3);
      if (sum >= 1) add('gt', 2);
      add('lt', 2);
      add('empty', 1);
    } else {
      add('sum', 5);
      if (size >= 2 && allEq) add('eq', 2);
      if (size >= 2 && allDiff && size <= 4) add('neq', 2);
      if (sum >= 1 && size <= 3) add('gt', 1);
      if (size <= 3) add('lt', 1);
    }
    var type = bag[Math.floor(rng() * bag.length)];
    if (size === 1 && (type === 'eq' || type === 'neq' || type === 'empty')) type = 'sum';
    if (type === 'gt' && sum < 1) type = 'sum';
    if (type === 'neq' && size > 7) type = 'sum';
    /* A "< N" rule with N above 6 per cell is true for every double-six domino. */
    if (type === 'lt' && sum + 1 > 6 * size) type = 'sum';
    var target = 0;
    if (type === 'sum') target = sum;
    else if (type === 'gt') target = sum - 1;
    else if (type === 'lt') target = sum + 1;
    return { type: type, n: target, sum: sum };
  }

  function buildOne(level, rng) {
    var spec = LEVELS[level];
    var count = randInt(rng, spec.min, spec.max);
    var shape = makeShape(count, level, rng);
    var dominoes = shuffle(allDominoes(), rng).slice(0, count);
    var pipAt = new Map();
    var solution = [];
    for (var t = 0; t < shape.tiling.length; t++) {
      var d = dominoes[t];
      var flip = rng() < 0.5;
      var p1 = flip ? d.hi : d.lo;
      var p2 = flip ? d.lo : d.hi;
      var a = shape.tiling[t][0];
      var b = shape.tiling[t][1];
      pipAt.set(a.x + ',' + a.y, p1);
      pipAt.set(b.x + ',' + b.y, p2);
      solution.push({ x1: a.x, y1: a.y, p1: p1, x2: b.x, y2: b.y, p2: p2 });
    }
    var part = partition(shape.cells, level, rng);
    shape.cells.forEach(function (c, i) { c.region = -1; });
    part.regions.forEach(function (group, id) {
      for (var i = 0; i < group.length; i++) shape.cells[group[i]].region = id;
    });
    var colors = colorRegions(shape.cells, part.regions, part.neigh);
    var regions = part.regions.map(function (group, id) {
      var vals = group.map(function (idx) {
        var c = shape.cells[idx];
        return pipAt.get(c.x + ',' + c.y);
      });
      var rule = pickRule(vals, level, rng);
      return { id: id, type: rule.type, n: rule.n, color: colors[id], cells: group.slice(), sum: rule.sum };
    });
    var looseCap = level === 'hard' ? 2 : level === 'medium' ? 2 : level === 'easy' ? 2 : 2;
    var loose = regions.filter(function (r) { return r.type === 'gt' || r.type === 'lt' || r.type === 'empty'; });
    for (var e = looseCap; e < loose.length; e++) {
      loose[e].type = 'sum';
      loose[e].n = loose[e].sum;
    }
    if (!regions.some(function (r) { return r.type === 'sum' || r.type === 'eq'; })) {
      regions[0].type = 'sum';
      regions[0].n = regions[0].sum;
    }
    if (level === 'kids') {
      var single = regions.filter(function (r) { return r.cells.length === 1; });
      if (single.length && !single.some(function (r) { return r.type === 'sum'; })) {
        single[0].type = 'sum';
        single[0].n = single[0].sum;
      }
    }
    regions.forEach(function (r) {
      if (r.type === 'lt' && r.n > 6 * r.cells.length) {
        r.type = 'sum';
        r.n = r.sum;
      }
      if (r.type === 'empty') r.color = 'plain';
    });
    regions.forEach(function (r) { delete r.sum; });
    var tray = dominoes.map(function (d) { return { lo: d.lo, hi: d.hi }; });
    shuffle(tray, rng);
    return {
      level: level,
      width: shape.width,
      height: shape.height,
      cells: shape.cells.map(function (c) { return { x: c.x, y: c.y, region: c.region }; }),
      regions: regions,
      tray: tray,
      solution: solution
    };
  }

  function tighten(puzzle) {
    var pipAt = new Map();
    puzzle.solution.forEach(function (p) {
      pipAt.set(p.x1 + ',' + p.y1, p.p1);
      pipAt.set(p.x2 + ',' + p.y2, p.p2);
    });
    var order = ['empty', 'gt', 'lt', 'neq', 'eq'];
    for (var pass = 0; pass < order.length; pass++) {
      for (var i = 0; i < puzzle.regions.length; i++) {
        var reg = puzzle.regions[i];
        if (reg.type !== order[pass]) continue;
        if (reg.type === 'eq' && reg.cells.length < 2) continue;
        var sum = 0;
        for (var c = 0; c < reg.cells.length; c++) {
          var cell = puzzle.cells[reg.cells[c]];
          sum += pipAt.get(cell.x + ',' + cell.y);
        }
        reg.type = 'sum';
        reg.n = sum;
        return true;
      }
    }
    return false;
  }

  /* Backtracking solver. Returns placements that satisfy every region.
     Stops at maxSolutions, nodeBudget, or timeBudgetMs so the UI never stalls. */
  function solve(puzzle, options) {
    options = options || {};
    var maxSolutions = options.maxSolutions || 1;
    var nodeBudget = options.nodeBudget || 40000;
    var timeBudgetMs = options.timeBudgetMs == null ? 40 : options.timeBudgetMs;
    var cells = puzzle.cells;
    var n = cells.length;
    var index = new Map();
    cells.forEach(function (c, i) { index.set(c.x + ',' + c.y, i); });
    var neigh = cells.map(function (c) {
      var out = [];
      for (var d = 0; d < 4; d++) {
        var j = index.get((c.x + DIRS[d][0]) + ',' + (c.y + DIRS[d][1]));
        if (j !== undefined) out.push(j);
      }
      return out;
    });
    var orients = puzzle.tray.map(function (d) {
      return d.lo === d.hi ? [[d.lo, d.hi]] : [[d.lo, d.hi], [d.hi, d.lo]];
    });
    var values = new Int8Array(n);
    for (var i = 0; i < n; i++) values[i] = -1;
    var used = new Uint8Array(puzzle.tray.length);
    var regions = puzzle.regions.map(function (r) {
      return { type: normalizeType(r.type), n: r.n, cells: r.cells };
    });
    var regionOf = new Array(n);
    regions.forEach(function (r, id) {
      for (var c = 0; c < r.cells.length; c++) regionOf[r.cells[c]] = id;
    });

    function regionPossible(reg) {
      var sum = 0, filled = 0, first = -1, eqBad = false, dup = false;
      var seen = 0;
      for (var i = 0; i < reg.cells.length; i++) {
        var v = values[reg.cells[i]];
        if (v < 0) continue;
        filled++;
        sum += v;
        if (first < 0) first = v;
        else if (v !== first) eqBad = true;
        var bit = 1 << v;
        if (seen & bit) dup = true;
        seen |= bit;
      }
      var rem = reg.cells.length - filled;
      if (reg.type === 'sum') return sum <= reg.n && sum + 6 * rem >= reg.n;
      if (reg.type === 'eq') return !eqBad;
      if (reg.type === 'neq') return !dup && rem <= 7 - filled;
      if (reg.type === 'gt') return sum + 6 * rem > reg.n;
      if (reg.type === 'lt') return sum < reg.n;
      return true;
    }

    var solutions = [];
    var nodes = 0;
    var started = Date.now();
    var stopped = false;
    var stack = [];

    function affectedOk(i, j) {
      var ri = regionOf[i], rj = regionOf[j];
      if (!regionPossible(regions[ri])) return false;
      if (rj !== ri && !regionPossible(regions[rj])) return false;
      return true;
    }

    /* Bitmask of pip values that can still sit in this empty cell. */
    function domainMask(i) {
      var reg = regions[regionOf[i]];
      var mask = 127;
      if (!reg || reg.type === 'empty') return mask;
      var sum = 0, filled = 0, known = -1, seen = 0;
      for (var c = 0; c < reg.cells.length; c++) {
        var v = values[reg.cells[c]];
        if (v < 0) continue;
        filled++;
        sum += v;
        seen |= 1 << v;
        known = v;
      }
      var others = reg.cells.length - filled - 1;
      if (reg.type === 'eq') return filled ? (1 << known) : mask;
      if (reg.type === 'neq') return mask & ~seen;
      if (reg.type === 'sum') {
        var out = 0;
        for (var s = 0; s <= 6; s++) {
          var rest = reg.n - sum - s;
          if (rest >= 0 && rest <= 6 * others) out |= 1 << s;
        }
        return out;
      }
      if (reg.type === 'gt') {
        var gt = 0;
        for (var g = 0; g <= 6; g++) if (sum + g + 6 * others > reg.n) gt |= 1 << g;
        return gt;
      }
      if (reg.type === 'lt') {
        var lt = 0;
        for (var l = 0; l <= 6; l++) if (sum + l < reg.n) lt |= 1 << l;
        return lt;
      }
      return mask;
    }

    function popcount(m) {
      var c = 0;
      while (m) { c += m & 1; m >>= 1; }
      return c;
    }

    function dfs(filled) {
      if (stopped || solutions.length >= maxSolutions) return;
      nodes++;
      if (nodes > nodeBudget || Date.now() - started > timeBudgetMs) {
        stopped = true;
        return;
      }
      if (filled === n) {
        solutions.push(stack.map(function (p) {
          return { x1: p.x1, y1: p.y1, p1: p.p1, x2: p.x2, y2: p.y2, p2: p.p2 };
        }));
        return;
      }
      var best = -1, bestKey = 1e9, bestDeg = 0, bestMask = 0;
      for (var i = 0; i < n; i++) {
        if (values[i] >= 0) continue;
        var mask = domainMask(i);
        if (!mask) return;
        var deg = 0;
        var nb = neigh[i];
        for (var k = 0; k < nb.length; k++) if (values[nb[k]] < 0) deg++;
        if (!deg) return;
        var key = popcount(mask) * 50 + deg;
        if (key < bestKey) {
          bestKey = key;
          best = i;
          bestDeg = deg;
          bestMask = mask;
        }
      }
      if (best < 0 || !bestDeg) return;
      var nbBest = neigh[best];
      for (var d = 0; d < orients.length; d++) {
        if (used[d]) continue;
        var halves = orients[d];
        for (var ni = 0; ni < nbBest.length; ni++) {
          var j = nbBest[ni];
          if (values[j] >= 0) continue;
          var jMask = domainMask(j);
          if (!jMask) continue;
          for (var h = 0; h < halves.length; h++) {
            var va = halves[h][0], vb = halves[h][1];
            if (!(bestMask & (1 << va)) || !(jMask & (1 << vb))) continue;
            values[best] = va;
            values[j] = vb;
            used[d] = 1;
            if (affectedOk(best, j)) {
              stack.push({
                x1: cells[best].x, y1: cells[best].y, p1: va,
                x2: cells[j].x, y2: cells[j].y, p2: vb
              });
              dfs(filled + 2);
              stack.pop();
            }
            values[best] = -1;
            values[j] = -1;
            used[d] = 0;
            if (stopped || solutions.length >= maxSolutions) return;
          }
        }
      }
    }

    dfs(0);
    return {
      solutions: solutions,
      nodes: nodes,
      timedOut: stopped && solutions.length < maxSolutions,
      complete: !stopped || solutions.length >= maxSolutions
    };
  }

  /* Last resort: a 2×N board where every cell shows its own sum.
     The solver matches those pips immediately, so New Puzzle never stalls. */
  function revealedPuzzle(level, rng) {
    var spec = LEVELS[level];
    var count = randInt(rng, spec.min, spec.max);
    var shape = rectangle(count, 2);
    var dominoes = shuffle(allDominoes(), rng).slice(0, count);
    var solution = [];
    var cells = [];
    var regions = [];
    for (var t = 0; t < shape.tiling.length; t++) {
      var d = dominoes[t];
      var flip = rng() < 0.5;
      var a = shape.tiling[t][0];
      var b = shape.tiling[t][1];
      var p1 = flip ? d.hi : d.lo;
      var p2 = flip ? d.lo : d.hi;
      solution.push({ x1: a.x, y1: a.y, p1: p1, x2: b.x, y2: b.y, p2: p2 });
      [ [a, p1], [b, p2] ].forEach(function (pair) {
        var id = cells.length;
        cells.push({ x: pair[0].x, y: pair[0].y, region: id });
        regions.push({
          id: id,
          type: 'sum',
          n: pair[1],
          color: COLORS[(pair[0].x + pair[0].y) % COLORS.length],
          cells: [id]
        });
      });
    }
    return {
      level: level,
      width: shape.width,
      height: shape.height,
      cells: cells,
      regions: regions,
      tray: shuffle(dominoes.map(function (d) { return { lo: d.lo, hi: d.hi }; }), rng),
      solution: solution,
      unique: true
    };
  }

  function generate(level, options) {
    options = options || {};
    if (!LEVELS[level]) level = 'easy';
    var rng = options.random || (options.seed != null ? rngFromSeed(options.seed) : Math.random);
    var timeBudgetMs = options.timeBudgetMs == null ? (level === 'hard' ? 90 : 50) : options.timeBudgetMs;
    var started = Date.now();
    var puzzle = null;
    var attempts = 0;
    while (attempts < 8 && Date.now() - started < timeBudgetMs) {
      attempts++;
      var built;
      try { built = buildOne(level, rng); }
      catch (err) { continue; }
      if (!checkSolution(built, built.solution).ok) continue;
      var guard = 0;
      var found = null;
      while (guard < 10 && Date.now() - started < timeBudgetMs) {
        var slice = Math.max(6, Math.min(20, timeBudgetMs - (Date.now() - started)));
        found = solve(built, { maxSolutions: 1, nodeBudget: 8000, timeBudgetMs: slice });
        if (found.solutions.length >= 1) break;
        if (!tighten(built) || !checkSolution(built, built.solution).ok) {
          found = null;
          break;
        }
        guard++;
      }
      if (found && found.solutions.length >= 1) {
        puzzle = built;
        break;
      }
    }
    if (!puzzle) puzzle = revealedPuzzle(level, rng);
    var left = timeBudgetMs - (Date.now() - started);
    if (left > 8 && puzzle.unique !== true) {
      var uniq = solve(puzzle, { maxSolutions: 2, nodeBudget: 8000, timeBudgetMs: Math.min(16, left) });
      puzzle.unique = uniq.solutions.length === 1 && !uniq.timedOut;
    } else if (puzzle.unique !== true) puzzle.unique = false;
    return puzzle;
  }

  function sameCoverage(p, s) {
    var a = p.x1 + ',' + p.y1 + '=' + p.p1;
    var b = p.x2 + ',' + p.y2 + '=' + p.p2;
    var c = s.x1 + ',' + s.y1 + '=' + s.p1;
    var d = s.x2 + ',' + s.y2 + '=' + s.p2;
    return (a === c && b === d) || (a === d && b === c);
  }

  function sharesCell(p, s) {
    return (p.x1 === s.x1 && p.y1 === s.y1) || (p.x1 === s.x2 && p.y1 === s.y2) ||
      (p.x2 === s.x1 && p.y2 === s.y1) || (p.x2 === s.x2 && p.y2 === s.y2);
  }

  function pieceKey(p) {
    if (p.lo != null && p.hi != null) return dominoKey(p.lo, p.hi);
    return dominoKey(Math.min(p.p1, p.p2), Math.max(p.p1, p.p2));
  }

  /* Outer cage for one region, in unit-grid space (cells share edges exactly).
     Shared edges inside the group are omitted. Each segment is [x1,y1,x2,y2]. */
  function unitOutline(coords) {
    var set = Object.create(null);
    coords.forEach(function (c) { set[c.x + ',' + c.y] = 1; });
    function has(x, y) { return set[x + ',' + y]; }
    var segs = [];
    coords.forEach(function (c) {
      if (!has(c.x, c.y - 1)) segs.push([c.x, c.y, c.x + 1, c.y]);
      if (!has(c.x + 1, c.y)) segs.push([c.x + 1, c.y, c.x + 1, c.y + 1]);
      if (!has(c.x, c.y + 1)) segs.push([c.x + 1, c.y + 1, c.x, c.y + 1]);
      if (!has(c.x - 1, c.y)) segs.push([c.x, c.y + 1, c.x, c.y]);
    });
    return segs;
  }

  function traceLoops(segs) {
    function key(x, y) { return x + ',' + y; }
    var from = Object.create(null);
    segs.forEach(function (s, i) {
      var k = key(s[0], s[1]);
      (from[k] = from[k] || []).push(i);
    });
    var used = {};
    var loops = [];
    for (var i = 0; i < segs.length; i++) {
      if (used[i]) continue;
      var loop = [];
      var idx = i;
      var guard = 0;
      while (!used[idx] && guard++ < segs.length + 2) {
        used[idx] = 1;
        loop.push(segs[idx]);
        var opts = from[key(segs[idx][2], segs[idx][3])] || [];
        var next = -1;
        for (var o = 0; o < opts.length; o++) if (!used[opts[o]]) { next = opts[o]; break; }
        if (next < 0) break;
        idx = next;
      }
      if (loop.length) loops.push(loop);
    }
    return loops;
  }

  /* Pixel segments for the cage. Inset keeps the dashes on the cell rim, and
     gap elbows stay in the gutter so the line never cuts across a square. */
  function regionOutline(coords, cell, gap, inset) {
    var stride = cell + gap;
    function pxEdge(seg) {
      var x1 = seg[0], y1 = seg[1], x2 = seg[2], y2 = seg[3];
      if (y1 === y2 && x2 === x1 + 1) {
        var top = y1 * stride + inset;
        return [x1 * stride + inset, top, x1 * stride + cell - inset, top];
      }
      if (x1 === x2 && y2 === y1 + 1) {
        var right = (x1 - 1) * stride + cell - inset;
        return [right, y1 * stride + inset, right, y1 * stride + cell - inset];
      }
      if (y1 === y2 && x2 === x1 - 1) {
        var bot = (y1 - 1) * stride + cell - inset;
        return [(x1 - 1) * stride + cell - inset, bot, x2 * stride + inset, bot];
      }
      var left = x1 * stride + inset;
      return [left, (y1 - 1) * stride + cell - inset, left, y2 * stride + inset];
    }
    function inside(x, y) {
      for (var i = 0; i < coords.length; i++) {
        var c = coords[i];
        var L = c.x * stride, T = c.y * stride;
        if (x > L + 0.5 && x < L + cell - 0.5 && y > T + 0.5 && y < T + cell - 0.5) return true;
      }
      return false;
    }
    var loops = traceLoops(unitOutline(coords));
    var segs = [];
    loops.forEach(function (loop) {
      var pixel = loop.map(pxEdge);
      for (var i = 0; i < pixel.length; i++) {
        var cur = pixel[i];
        var nxt = pixel[(i + 1) % pixel.length];
        segs.push(cur);
        if (cur[2] === nxt[0] && cur[3] === nxt[1]) continue;
        var a = [cur[2], cur[3]], b = [nxt[0], nxt[1]];
        if (a[0] === b[0] || a[1] === b[1]) { segs.push([a[0], a[1], b[0], b[1]]); continue; }
        var elbow1 = [a[0], b[1]];
        var elbow2 = [b[0], a[1]];
        var use = inside(elbow1[0], elbow1[1]) && !inside(elbow2[0], elbow2[1]) ? elbow2 : elbow1;
        segs.push([a[0], a[1], use[0], use[1]]);
        segs.push([use[0], use[1], b[0], b[1]]);
      }
    });
    return segs;
  }

  function outlinePath(coords, cell, gap, inset) {
    var segs = regionOutline(coords, cell, gap, inset);
    if (!segs.length) return '';
    var d = 'M ' + segs[0][0] + ' ' + segs[0][1];
    segs.forEach(function (s) { d += ' L ' + s[2] + ' ' + s[3]; });
    return d + ' Z';
  }

  /* What the next hint should do. A solution domino sitting on the wrong cells
     is flagged in place; the caller must not count a repeat of that same flag. */
  function planHint(puzzle, placed) {
    placed = placed || [];
    var solution = (puzzle && puzzle.solution) || [];
    for (var i = 0; i < solution.length; i++) {
      var s = solution[i];
      var correct = false;
      for (var k = 0; k < placed.length; k++) if (sameCoverage(placed[k], s)) correct = true;
      if (correct) continue;
      for (var b = 0; b < placed.length; b++) {
        if (sharesCell(placed[b], s)) return { action: 'flag', reason: 'overlap', index: b };
      }
      var key = dominoKey(Math.min(s.p1, s.p2), Math.max(s.p1, s.p2));
      for (var t = 0; t < placed.length; t++) {
        if (pieceKey(placed[t]) === key) return { action: 'flag', reason: 'elsewhere', index: t, key: key };
      }
      return {
        action: 'place',
        key: key,
        placement: { x1: s.x1, y1: s.y1, p1: s.p1, x2: s.x2, y2: s.y2, p2: s.p2 }
      };
    }
    return { action: 'done' };
  }

  var api = {
    LEVELS: LEVELS,
    COLORS: COLORS,
    allDominoes: allDominoes,
    dominoKey: dominoKey,
    rngFromSeed: rngFromSeed,
    evaluateRegion: evaluateRegion,
    checkSolution: checkSolution,
    regionOutline: regionOutline,
    outlinePath: outlinePath,
    planHint: planHint,
    generate: generate,
    solve: solve
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.DominoMath = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
