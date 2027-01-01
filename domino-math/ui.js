/* Domino Math board, tray, and chrome. */
(function () {
  'use strict';

  var PIPS = {
    0: [],
    1: [4],
    2: [0, 8],
    3: [0, 4, 8],
    4: [0, 2, 6, 8],
    5: [0, 2, 4, 6, 8],
    6: [0, 2, 3, 5, 6, 8]
  };

  var S = {
    screen: 'start',
    level: 'easy',
    puzzle: null,
    tray: [],
    placed: [],
    undo: [],
    selected: null,
    moves: 0,
    hints: 0,
    startedAt: 0,
    frozen: 0,
    won: false,
    failed: [],
    hintUid: null,
    badUid: null,
    justUid: null,
    message: '',
    warn: false,
    metrics: { cell: 64, gap: 4 },
    muted: false,
    leaveTo: 'home',
    lookup: new Set(),
    uid: 1,
    timer: null,
    audio: null,
    pointer: null,
    fromPointer: false
  };

  function $(id) { return document.getElementById(id); }

  function clone(p) {
    return {
      uid: p.uid, lo: p.lo, hi: p.hi, rot: p.rot,
      x1: p.x1, y1: p.y1, p1: p.p1, x2: p.x2, y2: p.y2, p2: p.p2
    };
  }

  function fmt(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  function halves(lo, hi, rot) {
    var swap = rot >= 2;
    return {
      p1: swap ? hi : lo,
      p2: swap ? lo : hi,
      dx: rot % 2 === 1 ? 0 : 1,
      dy: rot % 2 === 1 ? 1 : 0,
      vertical: rot % 2 === 1
    };
  }

  function geometry(anchor, rot, lo, hi) {
    var h = halves(lo, hi, rot);
    return {
      lo: lo, hi: hi, rot: rot,
      x1: anchor.x, y1: anchor.y, p1: h.p1,
      x2: anchor.x + h.dx, y2: anchor.y + h.dy, p2: h.p2
    };
  }

  function occupied(ignoreUid) {
    var map = new Map();
    S.placed.forEach(function (p) {
      if (p.uid === ignoreUid) return;
      map.set(p.x1 + ',' + p.y1, 1);
      map.set(p.x2 + ',' + p.y2, 1);
    });
    return map;
  }

  function fits(g, ignoreUid, occ) {
    if (!S.lookup.has(g.x1 + ',' + g.y1) || !S.lookup.has(g.x2 + ',' + g.y2)) return false;
    if (occ.get(g.x1 + ',' + g.y1) || occ.get(g.x2 + ',' + g.y2)) return false;
    return true;
  }

  function geometryAt(cell, rot, lo, hi, ignoreUid) {
    var occ = occupied(ignoreUid);
    var forward = geometry(cell, rot, lo, hi);
    if (fits(forward, ignoreUid, occ)) return forward;
    var h = halves(lo, hi, rot);
    var back = geometry({ x: cell.x - h.dx, y: cell.y - h.dy }, rot, lo, hi);
    if (fits(back, ignoreUid, occ)) return back;
    return null;
  }

  function bestPlacement(localX, localY, piece, ignoreUid) {
    var cell = S.metrics.cell, gap = S.metrics.gap, stride = cell + gap;
    var occ = occupied(ignoreUid);
    var best = null, bestD = Infinity;
    S.puzzle.cells.forEach(function (c) {
      for (var rot = 0; rot < 4; rot++) {
        var g = geometry(c, rot, piece.lo, piece.hi);
        if (!fits(g, ignoreUid, occ)) continue;
        var cx = ((g.x1 + g.x2) * stride + cell) / 2;
        var cy = ((g.y1 + g.y2) * stride + cell) / 2;
        var d = Math.hypot(cx - localX, cy - localY);
        if (rot !== piece.rot) d += cell * 0.45;
        if (d < bestD) { bestD = d; best = g; }
      }
    });
    if (!best || bestD > stride * 1.85) return null;
    return best;
  }

  function sameSpot(p, g) {
    return p.x1 === g.x1 && p.y1 === g.y1 && p.x2 === g.x2 && p.y2 === g.y2 && p.p1 === g.p1 && p.p2 === g.p2;
  }

  function pipHTML(n) {
    var on = {};
    (PIPS[n] || []).forEach(function (i) { on[i] = 1; });
    var html = '<div class="pips">';
    for (var i = 0; i < 9; i++) html += '<i class="' + (on[i] ? 'on' : '') + '"></i>';
    return html + '</div>';
  }

  function dominoHTML(p1, p2, vertical) {
    return '<div class="domino ' + (vertical ? 'v' : 'h') + '"><div class="half">' + pipHTML(p1) +
      '</div><div class="half">' + pipHTML(p2) + '</div></div>';
  }

  function play(kind) {
    if (S.muted) return;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      if (!S.audio) S.audio = new Ctx();
      if (S.audio.state === 'suspended') S.audio.resume();
      var ctx = S.audio, now = ctx.currentTime;
      function beep(freq, t, dur, type, gain) {
        var o = ctx.createOscillator(), g = ctx.createGain();
        o.type = type || 'sine';
        o.frequency.setValueAtTime(freq, t);
        g.gain.setValueAtTime(gain, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + dur);
        o.connect(g); g.connect(ctx.destination);
        o.start(t); o.stop(t + dur + 0.02);
      }
      if (kind === 'tap') beep(540, now, 0.045, 'sine', 0.035);
      else if (kind === 'rotate') beep(690, now, 0.06, 'sine', 0.04);
      else if (kind === 'place') { beep(520, now, 0.07, 'sine', 0.045); beep(780, now + 0.05, 0.09, 'sine', 0.035); }
      else if (kind === 'nudge') beep(180, now, 0.12, 'triangle', 0.04);
      else if (kind === 'win') [523, 659, 784, 1046].forEach(function (f, i) { beep(f, now + i * 0.09, 0.2, 'sine', 0.045); });
    } catch (err) { /* audio is optional */ }
  }

  function paintMute() {
    var on = !S.muted;
    $('iconSound').hidden = !on;
    $('iconMuted').hidden = on;
    $('muteBtn').setAttribute('aria-pressed', S.muted ? 'true' : 'false');
    $('muteBtn').setAttribute('aria-label', S.muted ? 'Sound off' : 'Sound on');
  }

  function paintTimer() {
    var ms = S.won ? S.frozen : Date.now() - S.startedAt;
    $('timer').textContent = fmt(ms);
  }

  function measure() {
    if (!S.puzzle) return;
    var play = $('play');
    var view = document.documentElement.clientWidth || window.innerWidth;
    var cs = play ? getComputedStyle(play) : null;
    var padL = cs ? parseFloat(cs.paddingLeft) || 0 : 16;
    var padR = cs ? parseFloat(cs.paddingRight) || 0 : 16;
    var content = play && play.clientWidth ? play.clientWidth - padL - padR : view - padL - padR;
    if (content < 80) content = view - padL - padR;
    var wide = window.matchMedia('(min-width: 900px)').matches;
    var chrome = 72;
    var availW = content - chrome - (wide ? 314 : 0);
    if (availW > view - padL - padR - chrome - (wide ? 314 : 0)) {
      availW = view - padL - padR - chrome - (wide ? 314 : 0);
    }
    availW = Math.max(120, availW);
    var availH = Math.max(140, Math.min(window.innerHeight * 0.58, 620));
    var gap = S.puzzle.width >= 7 ? 3 : 4;
    var cols = S.puzzle.width, rows = S.puzzle.height;
    var cell = Math.floor(Math.min(
      78,
      (availW - gap * (cols - 1)) / cols,
      (availH - gap * (rows - 1)) / rows
    ));
    if (cell < 1) cell = 1;
    while (cell > 1 && cols * cell + (cols - 1) * gap > availW) cell--;
    S.metrics = { cell: cell, gap: gap };
    document.documentElement.style.setProperty('--cell', cell + 'px');
    document.documentElement.style.setProperty('--gap', gap + 'px');
    document.documentElement.style.setProperty('--pip-n', cell <= 40 ? '88' : '92');
  }

  function badgeText(reg) {
    if (reg.type === 'sum') return String(reg.n);
    if (reg.type === 'eq') return '=';
    if (reg.type === 'neq') return '≠';
    if (reg.type === 'gt') return '>' + reg.n;
    if (reg.type === 'lt') return '<' + reg.n;
    return '';
  }

  function rectsOverlap(a, b) {
    return a.r > b.x + 0.4 && a.x < b.r - 0.4 && a.b > b.y + 0.4 && a.y < b.b - 0.4;
  }

  function badgeSize(text) {
    var probe = $('badgeProbe');
    if (!probe) {
      probe = document.createElement('span');
      probe.id = 'badgeProbe';
      probe.className = 'badge';
      probe.style.visibility = 'hidden';
      probe.style.left = '0';
      probe.style.top = '0';
      document.body.appendChild(probe);
    }
    probe.textContent = text;
    var r = probe.getBoundingClientRect();
    return { w: Math.max(16, Math.ceil(r.width)), h: Math.max(14, Math.ceil(r.height)) };
  }

  function regionCells(reg) {
    return reg.cells.map(function (i) { return S.puzzle.cells[i]; });
  }

  function distToCells(box, cells, cell, stride) {
    var best = Infinity;
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i];
      var rx = c.x * stride, ry = c.y * stride;
      var dx = box.r < rx ? rx - box.r : (box.x > rx + cell ? box.x - (rx + cell) : 0);
      var dy = box.b < ry ? ry - box.b : (box.y > ry + cell ? box.y - (ry + cell) : 0);
      var d = Math.hypot(dx, dy);
      if (d < best) best = d;
    }
    return best;
  }

  function dominoPad() {
    return Math.max(2, Math.round(S.metrics.cell * 0.09));
  }

  /* Painted pip dots for one domino half. inflate grows the box so a badge
     cannot graze the real circle. */
  function addHalfDots(boxes, halfL, halfT, halfW, halfH, inflate) {
    var gridL = halfL + halfW * 0.04;
    var gridT = halfT + halfH * 0.04;
    var gw = halfW * 0.92 / 3;
    var gh = halfH * 0.92 / 3;
    var dw = gw * 0.62 + inflate;
    var dh = gh * 0.62 + inflate;
    for (var row = 0; row < 3; row++) {
      for (var col = 0; col < 3; col++) {
        var cx = gridL + (col + 0.5) * gw;
        var cy = gridT + (row + 0.5) * gh;
        boxes.push({ x: cx - dw / 2, y: cy - dh / 2, r: cx + dw / 2, b: cy + dh / 2 });
      }
    }
  }

  function addDominoDots(boxes, x, y, vertical, inflate) {
    var cell = S.metrics.cell, gap = S.metrics.gap, stride = cell + gap;
    var pad = dominoPad(), border = 1.5;
    var left = x * stride + pad, top = y * stride + pad;
    var width = vertical ? cell - pad * 2 : cell * 2 + gap - pad * 2;
    var height = vertical ? cell * 2 + gap - pad * 2 : cell - pad * 2;
    var cL = left + border, cT = top + border;
    var cW = Math.max(4, width - border * 2), cH = Math.max(4, height - border * 2);
    if (vertical) {
      addHalfDots(boxes, cL, cT, cW, cH / 2, inflate);
      addHalfDots(boxes, cL, cT + cH / 2, cW, cH / 2, inflate);
    } else {
      addHalfDots(boxes, cL, cT, cW / 2, cH, inflate);
      addHalfDots(boxes, cL + cW / 2, cT, cW / 2, cH, inflate);
    }
  }

  /* Dots for every domino the shape can actually hold, so a label stays off
     the pips no matter which way the player turns a tile. */
  function possibleDotBoxes() {
    var has = Object.create(null);
    S.puzzle.cells.forEach(function (c) { has[c.x + ',' + c.y] = 1; });
    var boxes = [];
    S.puzzle.cells.forEach(function (c) {
      if (has[(c.x + 1) + ',' + c.y]) addDominoDots(boxes, c.x, c.y, false, 1.5);
      if (has[c.x + ',' + (c.y + 1)]) addDominoDots(boxes, c.x, c.y, true, 1.5);
    });
    return boxes;
  }

  function solutionDotBoxes() {
    var boxes = [];
    var solution = S.puzzle.solution || [];
    solution.forEach(function (p) {
      var x = Math.min(p.x1, p.x2), y = Math.min(p.y1, p.y2);
      addDominoDots(boxes, x, y, p.y1 !== p.y2, 1.5);
    });
    return boxes;
  }

  function dotIndex(dots) {
    var bucket = 12;
    var grid = Object.create(null);
    for (var i = 0; i < dots.length; i++) {
      var d = dots[i];
      var x0 = Math.floor(d.x / bucket), x1 = Math.floor(d.r / bucket);
      var y0 = Math.floor(d.y / bucket), y1 = Math.floor(d.b / bucket);
      for (var y = y0; y <= y1; y++) {
        for (var x = x0; x <= x1; x++) {
          var k = x + ',' + y;
          (grid[k] = grid[k] || []).push(d);
        }
      }
    }
    return function hits(box) {
      var x0 = Math.floor(box.x / bucket), x1 = Math.floor(box.r / bucket);
      var y0 = Math.floor(box.y / bucket), y1 = Math.floor(box.b / bucket);
      for (var y = y0; y <= y1; y++) {
        for (var x = x0; x <= x1; x++) {
          var list = grid[x + ',' + y];
          if (!list) continue;
          for (var i = 0; i < list.length; i++) {
            var d = list[i];
            if (box.r > d.x && box.x < d.r && box.b > d.y && box.y < d.b) return true;
          }
        }
      }
      return false;
    };
  }

  function layoutBadges(regions) {
    var cell = S.metrics.cell, gap = S.metrics.gap, stride = cell + gap;
    var margin = 16;
    var boardW = S.puzzle.width * stride - gap;
    var boardH = S.puzzle.height * stride - gap;
    var hitsPossible = dotIndex(possibleDotBoxes());
    var hitsSolution = dotIndex(solutionDotBoxes());
    function candidates(hits, size, cells, step) {
      var list = [];
      var seen = Object.create(null);
      var own = Object.create(null);
      cells.forEach(function (c) { own[c.x + ',' + c.y] = 1; });
      function consider(x, y) {
        x = Math.round(x);
        y = Math.round(y);
        var key = x + ',' + y;
        if (seen[key]) return;
        seen[key] = 1;
        var box = { x: x, y: y, r: x + size.w, b: y + size.h };
        if (box.x < -margin || box.y < -margin || box.r > boardW + margin || box.b > boardH + margin) return;
        var dist = distToCells(box, cells, cell, stride);
        if (dist > 6) return;
        if (hits(box)) return;
        var corner = Infinity;
        for (var i = 0; i < cells.length; i++) {
          var rx = cells[i].x * stride, ry = cells[i].y * stride;
          var pts = [[rx, ry], [rx + cell, ry], [rx, ry + cell], [rx + cell, ry + cell]];
          for (var k = 0; k < 4; k++) {
            var px = Math.max(box.x, Math.min(pts[k][0], box.r));
            var py = Math.max(box.y, Math.min(pts[k][1], box.b));
            var cd = Math.hypot(px - pts[k][0], py - pts[k][1]);
            if (cd < corner) corner = cd;
          }
        }
        var hang = Math.max(0, -box.x) + Math.max(0, -box.y) + Math.max(0, box.r - boardW) + Math.max(0, box.b - boardH);
        var foreign = Infinity;
        for (var f = 0; f < S.puzzle.cells.length; f++) {
          var oc = S.puzzle.cells[f];
          if (own[oc.x + ',' + oc.y]) continue;
          var ox = oc.x * stride, oy = oc.y * stride;
          var fx = box.r < ox ? ox - box.r : (box.x > ox + cell ? box.x - (ox + cell) : 0);
          var fy = box.b < oy ? oy - box.b : (box.y > oy + cell ? box.y - (oy + cell) : 0);
          var fd = Math.hypot(fx, fy);
          if (fd < foreign) foreign = fd;
        }
        if (foreign === Infinity) foreign = 48;
        list.push({ box: box, score: dist * 20 + corner * 3 + hang * 3 + Math.max(0, 36 - foreign) * 8 });
      }
      for (var i = 0; i < cells.length; i++) {
        var c = cells[i];
        var x0 = c.x * stride, y0 = c.y * stride;
        for (var dy = -size.h - 6; dy <= cell; dy += step) {
          for (var dx = -size.w - 6; dx <= cell; dx += step) consider(x0 + dx, y0 + dy);
        }
      }
      list.sort(function (a, b) { return a.score - b.score; });
      return list;
    }
    function firstFree(list, taken) {
      for (var i = 0; i < list.length; i++) {
        var box = list[i].box;
        var clash = false;
        for (var t = 0; t < taken.length; t++) if (rectsOverlap(box, taken[t])) { clash = true; break; }
        if (!clash) return box;
      }
      return null;
    }
    var jobs = [];
    regions.forEach(function (reg) {
      var text = badgeText(reg);
      if (!text) return;
      var size = badgeSize(text);
      var cells = regionCells(reg);
      var list = candidates(hitsPossible, size, cells, 2);
      var backup = list.length ? list : candidates(hitsSolution, size, cells, 1);
      jobs.push({ reg: reg, text: text, size: size, cells: cells, list: list, backup: backup });
    });
    jobs.sort(function (a, b) { return a.list.length - b.list.length; });
    var taken = [];
    var placed = Object.create(null);
    jobs.forEach(function (job) {
      var pick = firstFree(job.list, taken);
      if (!pick) pick = firstFree(job.backup, taken);
      if (!pick) pick = firstFree(candidates(hitsSolution, job.size, job.cells, 1), taken);
      if (!pick && job.backup.length) pick = job.backup[0].box;
      if (pick) {
        taken.push(pick);
        placed[job.reg.id] = { x: pick.x, y: pick.y, w: job.size.w, h: job.size.h, text: job.text };
      }
    });
    return placed;
  }

  function boxOf(p) {
    var cell = S.metrics.cell, gap = S.metrics.gap, pad = dominoPad();
    var vertical = p.y1 !== p.y2;
    var x = Math.min(p.x1, p.x2), y = Math.min(p.y1, p.y2);
    var pTop = (p.y1 < p.y2 || (p.y1 === p.y2 && p.x1 <= p.x2)) ? p.p1 : p.p2;
    var pBot = pTop === p.p1 ? p.p2 : p.p1;
    if (p.y1 === p.y2) {
      pTop = p.x1 <= p.x2 ? p.p1 : p.p2;
      pBot = pTop === p.p1 ? p.p2 : p.p1;
    }
    var stride = cell + gap;
    if (vertical) {
      return { left: x * stride + pad, top: y * stride + pad, width: cell - pad * 2, height: cell * 2 + gap - pad * 2, p1: pTop, p2: pBot, vertical: true };
    }
    return { left: x * stride + pad, top: y * stride + pad, width: cell * 2 + gap - pad * 2, height: cell - pad * 2, p1: pTop, p2: pBot, vertical: false };
  }

  function render() {
    if (S.screen !== 'play' || !S.puzzle) return;
    measure();
    var puzzle = S.puzzle;
    var cell = S.metrics.cell, gap = S.metrics.gap;
    var board = $('board');
    board.style.width = (puzzle.width * cell + (puzzle.width - 1) * gap) + 'px';
    board.style.height = (puzzle.height * cell + (puzzle.height - 1) * gap) + 'px';
    board.style.gridTemplateColumns = 'repeat(' + puzzle.width + ',' + cell + 'px)';
    board.style.gridTemplateRows = 'repeat(' + puzzle.height + ',' + cell + 'px)';
    board.style.gap = gap + 'px';
    var failed = {};
    S.failed.forEach(function (id) { failed[id] = 1; });
    var html = '';
    var inset = -gap / 2;
    var boardW = puzzle.width * cell + (puzzle.width - 1) * gap;
    var boardH = puzzle.height * cell + (puzzle.height - 1) * gap;
    var outset = gap / 2 + 2;
    html += '<svg class="cages" width="' + (boardW + outset * 2) + '" height="' + (boardH + outset * 2) + '" viewBox="' + (-outset) + ' ' + (-outset) + ' ' + (boardW + outset * 2) + ' ' + (boardH + outset * 2) + '" style="left:' + (-outset) + 'px;top:' + (-outset) + 'px" aria-hidden="true">';
    puzzle.regions.forEach(function (reg) {
      if (reg.type === 'empty') return;
      var coords = reg.cells.map(function (i) { return puzzle.cells[i]; });
      var d = DominoMath.outlinePath(coords, cell, gap, inset);
      if (!d) return;
      var stroke = failed[reg.id] ? '#b83b28' : '#3a3128';
      html += '<path d="' + d + '" fill="none" stroke="' + stroke + '" stroke-width="1.5" stroke-dasharray="2.2 3" stroke-linejoin="round" stroke-linecap="round"/>';
    });
    html += '</svg>';
    puzzle.cells.forEach(function (c) {
      var reg = puzzle.regions[c.region];
      var bad = failed[c.region] ? ' bad' : '';
      html += '<div class="cell ' + reg.color + bad + '" data-x="' + c.x + '" data-y="' + c.y + '" style="grid-column:' + (c.x + 1) + ';grid-row:' + (c.y + 1) + '"></div>';
    });
    var badges = layoutBadges(puzzle.regions);
    puzzle.regions.forEach(function (reg) {
      var pos = badges[reg.id];
      if (!pos) return;
      html += '<span class="badge ' + reg.color + (failed[reg.id] ? ' bad' : '') + '" data-region="' + reg.id + '" style="left:' + pos.x + 'px;top:' + pos.y + 'px;width:' + pos.w + 'px;height:' + pos.h + 'px">' + pos.text + '</span>';
    });
    S.placed.forEach(function (p) {
      var b = boxOf(p);
      var cls = 'domino board-piece ' + (b.vertical ? 'v' : 'h');
      if (S.selected && S.selected.uid === p.uid) cls += ' selected';
      if (S.hintUid === p.uid) cls += ' hinted';
      if (S.badUid === p.uid) cls += ' misplaced';
      if (S.justUid === p.uid) cls += ' turned';
      html += '<div class="' + cls + '" data-zone="board" data-uid="' + p.uid + '" role="button" tabindex="0" aria-label="Domino ' + p.lo + ' ' + p.hi + '" style="left:' + b.left + 'px;top:' + b.top + 'px;width:' + b.width + 'px;height:' + b.height + 'px">' +
        '<div class="half">' + pipHTML(b.p1) + '</div><div class="half">' + pipHTML(b.p2) + '</div></div>';
    });
    board.innerHTML = html;
    var tray = $('tray');
    tray.innerHTML = S.tray.map(function (d) {
      var h = halves(d.lo, d.hi, d.rot);
      var cls = 'domino ' + (h.vertical ? 'v' : 'h');
      if (S.selected && S.selected.uid === d.uid) cls += ' selected';
      if (S.badUid === d.uid) cls += ' misplaced';
      return '<div class="' + cls + '" data-zone="tray" data-uid="' + d.uid + '" data-rot="' + d.rot + '" role="button" tabindex="0" aria-label="Domino ' + d.lo + ' ' + d.hi + '">' +
        '<div class="half">' + pipHTML(h.p1) + '</div><div class="half">' + pipHTML(h.p2) + '</div></div>';
    }).join('');
    $('trayCount').textContent = S.tray.length ? S.tray.length + ' left' : 'All placed';
    $('movesStat').textContent = 'Moves ' + S.moves;
    $('hintsStat').textContent = 'Hints ' + S.hints;
    $('levelLabel').textContent = DominoMath.LEVELS[S.level].label;
    var status = $('status');
    status.textContent = S.message;
    status.className = 'status' + (S.warn ? ' warn' : '');
    $('undoBtn').disabled = !S.undo.length || S.won;
    $('resetBtn').disabled = !S.placed.length || S.won;
    $('hintBtn').disabled = !!S.won;
  }

  function pushUndo() {
    S.undo.push({
      tray: S.tray.map(clone),
      placed: S.placed.map(clone),
      moves: S.moves
    });
    if (S.undo.length > 80) S.undo.shift();
  }

  function placements() {
    return S.placed.map(function (p) {
      return { x1: p.x1, y1: p.y1, p1: p.p1, x2: p.x2, y2: p.y2, p2: p.p2 };
    });
  }

  function celebrate() {
    var canvas = $('confetti');
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      canvas.hidden = true;
      return;
    }
    canvas.hidden = false;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    var ctx = canvas.getContext('2d');
    var colors = ['#f6d5c6', '#d5e6cb', '#d3e3f6', '#e3d6f6', '#f7ecc2', '#d1f0e3', '#f6d5e2', '#e0b15a', '#1f6b56'];
    var parts = [];
    for (var i = 0; i < 64; i++) {
      parts.push({
        x: canvas.width * 0.5 + (Math.random() - 0.5) * 40,
        y: canvas.height * 0.42,
        vx: (Math.random() - 0.5) * 7,
        vy: -Math.random() * 7 - 2.5,
        g: 0.16 + Math.random() * 0.08,
        w: 6 + Math.random() * 5,
        h: 8 + Math.random() * 5,
        c: colors[i % colors.length],
        r: Math.random() * 6,
        vr: (Math.random() - 0.5) * 0.2,
        life: 80
      });
    }
    var frame = 0;
    var token = ++S.celebrateToken;
    function tick() {
      if (token !== S.celebrateToken) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      parts.forEach(function (p) {
        p.vy += p.g; p.x += p.vx; p.y += p.vy; p.r += p.vr; p.life--;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.r);
        ctx.globalAlpha = Math.max(0, p.life / 80);
        ctx.fillStyle = p.c;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      });
      frame++;
      if (frame < 100) requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    requestAnimationFrame(tick);
  }

  function showWin() {
    if (S.won) return;
    S.won = true;
    S.frozen = Date.now() - S.startedAt;
    S.failed = [];
    S.warn = false;
    S.message = 'Every region works.';
    $('winLevel').textContent = DominoMath.LEVELS[S.level].label;
    $('winTime').textContent = fmt(S.frozen);
    $('winHints').textContent = String(S.hints);
    $('winMoves').textContent = String(S.moves);
    $('winOv').hidden = false;
    play('win');
    celebrate();
    $('winNew').focus();
  }

  function settle() {
    if (S.tray.length) {
      S.failed = [];
      S.warn = false;
      return;
    }
    var result = DominoMath.checkSolution(S.puzzle, placements());
    if (result.ok) showWin();
    else {
      S.failed = result.failedRegions;
      S.warn = true;
      S.message = "Some regions aren't right yet. Keep tinkering.";
      play('nudge');
    }
  }

  function note(text, warn) {
    S.message = text;
    S.warn = !!warn;
  }

  function failFit() {
    note('That spot does not fit.', true);
    play('nudge');
    render();
  }

  function afterChange(sound) {
    S.hintUid = null;
    if (sound) play(sound);
    settle();
    render();
  }

  function findTray(uid) {
    for (var i = 0; i < S.tray.length; i++) if (S.tray[i].uid === uid) return S.tray[i];
    return null;
  }
  function findPlaced(uid) {
    for (var i = 0; i < S.placed.length; i++) if (S.placed[i].uid === uid) return S.placed[i];
    return null;
  }

  function placeFromTray(piece, g) {
    pushUndo();
    S.tray = S.tray.filter(function (d) { return d.uid !== piece.uid; });
    S.placed.push({
      uid: piece.uid, lo: piece.lo, hi: piece.hi, rot: g.rot,
      x1: g.x1, y1: g.y1, p1: g.p1, x2: g.x2, y2: g.y2, p2: g.p2
    });
    S.moves++;
    S.selected = null;
    S.badUid = null;
    S.justUid = piece.uid;
    note('', false);
    afterChange('place');
  }

  function movePlaced(piece, g) {
    if (sameSpot(piece, g)) return;
    pushUndo();
    piece.rot = g.rot;
    piece.x1 = g.x1; piece.y1 = g.y1; piece.p1 = g.p1;
    piece.x2 = g.x2; piece.y2 = g.y2; piece.p2 = g.p2;
    S.moves++;
    S.badUid = null;
    S.justUid = piece.uid;
    note('', false);
    afterChange('place');
  }

  function returnToTray(piece) {
    pushUndo();
    S.placed = S.placed.filter(function (p) { return p.uid !== piece.uid; });
    S.tray.push({ uid: piece.uid, lo: piece.lo, hi: piece.hi, rot: piece.rot || 0 });
    S.moves++;
    S.selected = { zone: 'tray', uid: piece.uid };
    S.failed = [];
    S.badUid = null;
    S.hintUid = null;
    note('Back in the tray.', false);
    play('tap');
    render();
  }

  function rotateTray(piece) {
    pushUndo();
    piece.rot = (piece.rot + 1) % 4;
    S.moves++;
    S.justUid = piece.uid;
    S.badUid = null;
    play('rotate');
    render();
  }

  function rotateBoard(piece) {
    var next = (piece.rot + 1) % 4;
    var occ = occupied(piece.uid);
    var options = [];
    options.push(geometry({ x: piece.x1, y: piece.y1 }, next, piece.lo, piece.hi));
    options.push(geometry({ x: piece.x2, y: piece.y2 }, next, piece.lo, piece.hi));
    var h = halves(piece.lo, piece.hi, next);
    options.push(geometry({ x: piece.x1 - h.dx, y: piece.y1 - h.dy }, next, piece.lo, piece.hi));
    options.push(geometry({ x: piece.x2 - h.dx, y: piece.y2 - h.dy }, next, piece.lo, piece.hi));
    var g = null;
    for (var i = 0; i < options.length; i++) if (fits(options[i], piece.uid, occ)) { g = options[i]; break; }
    if (!g) {
      S.badUid = piece.uid;
      note('No room to turn that one. Drag it back to the tray to turn it.', true);
      play('nudge');
      render();
      return;
    }
    pushUndo();
    piece.rot = g.rot;
    piece.x1 = g.x1; piece.y1 = g.y1; piece.p1 = g.p1;
    piece.x2 = g.x2; piece.y2 = g.y2; piece.p2 = g.p2;
    S.moves++;
    S.badUid = null;
    S.justUid = piece.uid;
    S.hintUid = null;
    note('', false);
    afterChange('rotate');
  }

  function tapDomino(zone, uid) {
    if (S.won) return;
    if (zone === 'tray') {
      if (S.selected && S.selected.zone === 'tray' && S.selected.uid === uid) rotateTray(findTray(uid));
      else { S.selected = { zone: 'tray', uid: uid }; S.badUid = null; play('tap'); render(); }
    } else if (S.selected && S.selected.zone === 'board' && S.selected.uid === uid) rotateBoard(findPlaced(uid));
    else { S.selected = { zone: 'board', uid: uid }; S.badUid = null; play('tap'); render(); }
  }

  function onCell(cell) {
    if (S.won) return;
    if (!S.selected) {
      note('Tap a domino, then tap a square.', false);
      play('nudge');
      render();
      return;
    }
    if (S.selected.zone === 'tray') {
      var d = findTray(S.selected.uid);
      var g = geometryAt(cell, d.rot, d.lo, d.hi, null);
      if (!g) { S.badUid = d.uid; failFit(); return; }
      placeFromTray(d, g);
    } else {
      var p = findPlaced(S.selected.uid);
      var mg = geometryAt(cell, p.rot, p.lo, p.hi, p.uid);
      if (!mg) { S.badUid = p.uid; failFit(); return; }
      movePlaced(p, mg);
    }
  }

  function inferRot(s, lo, hi) {
    var ax, ay, ap, vertical = s.x1 === s.x2;
    if (s.y1 < s.y2 || (s.y1 === s.y2 && s.x1 <= s.x2)) { ax = s.x1; ay = s.y1; ap = s.p1; }
    else ap = s.p2;
    var hiFirst = ap === hi && lo !== hi;
    if (!vertical) return hiFirst ? 2 : 0;
    return hiFirst ? 3 : 1;
  }

  function flagMisplaced(piece, message) {
    if (!piece) return;
    if (S.badUid === piece.uid) {
      play('nudge');
      return;
    }
    S.hints++;
    S.badUid = piece.uid;
    S.hintUid = null;
    S.selected = { zone: 'board', uid: piece.uid };
    note(message, true);
    play('nudge');
    render();
  }

  function hint() {
    if (S.won || !S.puzzle) return;
    var plan = DominoMath.planHint(S.puzzle, S.placed);
    if (plan.action === 'flag') {
      var flagged = S.placed[plan.index];
      flagMisplaced(flagged, plan.reason === 'elsewhere'
        ? 'This domino is in the wrong spot.'
        : 'That domino is in the wrong spot.');
      return;
    }
    if (plan.action !== 'place') return;
    var piece = null;
    for (var t = 0; t < S.tray.length; t++) {
      if (DominoMath.dominoKey(S.tray[t].lo, S.tray[t].hi) === plan.key) { piece = S.tray[t]; break; }
    }
    if (!piece) return;
    S.hints++;
    var s = plan.placement;
    var rot = inferRot(s, piece.lo, piece.hi);
    var anchorYFirst = s.y1 < s.y2 || (s.y1 === s.y2 && s.x1 <= s.x2);
    var anchor = anchorYFirst ? { x: s.x1, y: s.y1 } : { x: s.x2, y: s.y2 };
    var g = geometry(anchor, rot, piece.lo, piece.hi);
    placeFromTray(piece, g);
    if (!S.won) {
      S.hintUid = piece.uid;
      note('A solution domino is highlighted.', false);
      render();
    }
  }

  function undo() {
    if (S.won || !S.undo.length) return;
    var snap = S.undo.pop();
    S.tray = snap.tray;
    S.placed = snap.placed;
    S.moves = snap.moves;
    S.selected = null;
    S.hintUid = null;
    S.badUid = null;
    note('Undone.', false);
    if (!S.tray.length) {
      var result = DominoMath.checkSolution(S.puzzle, placements());
      if (result.ok) showWin();
      else { S.failed = result.failedRegions; S.warn = true; note("Some regions aren't right yet. Keep tinkering.", true); }
    } else { S.failed = []; S.warn = false; }
    render();
  }

  function resetBoard() {
    if (S.won || !S.placed.length) return;
    pushUndo();
    S.placed.forEach(function (p) {
      S.tray.push({ uid: p.uid, lo: p.lo, hi: p.hi, rot: 0 });
    });
    S.placed = [];
    S.moves++;
    S.selected = null;
    S.failed = [];
    S.hintUid = null;
    S.badUid = null;
    note('Board cleared.', false);
    render();
  }

  function begin(puzzle) {
    S.puzzle = puzzle;
    S.level = puzzle.level;
    S.tray = puzzle.tray.map(function (d) { return { uid: S.uid++, lo: d.lo, hi: d.hi, rot: 0 }; });
    S.placed = [];
    S.undo = [];
    S.selected = null;
    S.moves = 0;
    S.hints = 0;
    S.won = false;
    S.failed = [];
    S.hintUid = null;
    S.badUid = null;
    S.justUid = null;
    S.warn = false;
    S.lookup = new Set(puzzle.cells.map(function (c) { return c.x + ',' + c.y; }));
    note('Drag a domino onto the board, or tap it and then tap a square.', false);
    S.startedAt = Date.now();
    S.frozen = 0;
    S.screen = 'play';
    $('setup').hidden = true;
    $('play').hidden = false;
    $('winOv').hidden = true;
    $('leaveOv').hidden = true;
    $('howOv').hidden = true;
    if (S.timer) clearInterval(S.timer);
    S.timer = setInterval(paintTimer, 250);
    paintTimer();
    render();
  }

  function newPuzzle() {
    var level = S.level;
    var seed = (Date.now() ^ Math.floor(Math.random() * 0x100000000)) >>> 0;
    begin(DominoMath.generate(level, { seed: seed, timeBudgetMs: level === 'hard' ? 110 : 70 }));
  }

  function showStart() {
    S.screen = 'start';
    S.won = false;
    if (S.timer) clearInterval(S.timer);
    $('play').hidden = true;
    $('setup').hidden = false;
    $('winOv').hidden = true;
    $('leaveOv').hidden = true;
    $('howOv').hidden = true;
  }

  function openHow() {
    var ov = $('howOv');
    var sheet = ov.querySelector('.sheet');
    var title = $('howTitle');
    ov.hidden = false;
    if (sheet) sheet.scrollTop = 0;
    if (title) title.focus({ preventScroll: true });
    if (sheet) sheet.scrollTop = 0;
    requestAnimationFrame(function () { if (sheet) sheet.scrollTop = 0; });
  }
  function closeHow() { $('howOv').hidden = true; }

  function openLeave(dest) {
    S.leaveTo = dest;
    $('leaveTitle').textContent = 'Leave this puzzle?';
    $('leaveText').textContent = dest === 'dash'
      ? "You'll go to all of Turk's Puzzles, and this puzzle will end."
      : "You'll go back to the start screen, and this puzzle will end.";
    $('leaveOv').hidden = false;
    $('leaveStay').focus();
  }

  function showGhost(clientX, clientY, piece) {
    var h = halves(piece.lo, piece.hi, piece.rot);
    var ghost = $('ghost');
    var cell = S.metrics.cell, gap = S.metrics.gap;
    ghost.innerHTML = dominoHTML(h.p1, h.p2, h.vertical);
    ghost.hidden = false;
    ghost.style.width = ((h.vertical ? cell : cell * 2 + gap) * 0.9) + 'px';
    ghost.style.height = ((h.vertical ? cell * 2 + gap : cell) * 0.9) + 'px';
    ghost.style.left = clientX + 'px';
    ghost.style.top = clientY + 'px';
  }

  function hideGhost() { $('ghost').hidden = true; $('ghost').innerHTML = ''; }

  function pieceBy(zone, uid) { return zone === 'tray' ? findTray(uid) : findPlaced(uid); }

  function onPointerDown(e) {
    var domino = e.target.closest('.domino');
    if (!domino || S.won || S.screen !== 'play') return;
    if (e.button !== undefined && e.button !== 0) return;
    S.pointer = {
      id: e.pointerId,
      uid: +domino.dataset.uid,
      zone: domino.dataset.zone,
      x: e.clientX,
      y: e.clientY,
      moved: false
    };
    try { domino.setPointerCapture(e.pointerId); } catch (err) {}
    e.preventDefault();
  }

  function onPointerMove(e) {
    if (!S.pointer || e.pointerId !== S.pointer.id) return;
    if (!S.pointer.moved && Math.hypot(e.clientX - S.pointer.x, e.clientY - S.pointer.y) < 8) return;
    S.pointer.moved = true;
    var piece = pieceBy(S.pointer.zone, S.pointer.uid);
    if (!piece) return;
    var el = document.querySelector('.domino[data-uid="' + piece.uid + '"]');
    if (el) el.classList.add('lifting');
    showGhost(e.clientX, e.clientY, piece);
  }

  function dropAt(info, x, y) {
    var piece = pieceBy(info.zone, info.uid);
    if (!piece) return;
    var under = document.elementFromPoint(x, y);
    var overTray = under && (under.closest('#tray') || (under.closest('.side') && !under.closest('#board')));
    if (overTray && info.zone === 'board') { returnToTray(piece); return; }
    if (overTray) { play('tap'); render(); return; }
    var rect = $('board').getBoundingClientRect();
    var g = bestPlacement(x - rect.left, y - rect.top, piece, info.zone === 'board' ? piece.uid : null);
    if (!g) { S.badUid = piece.uid; failFit(); return; }
    if (info.zone === 'tray') placeFromTray(piece, g);
    else movePlaced(piece, g);
  }

  function onPointerUp(e) {
    if (!S.pointer || e.pointerId !== S.pointer.id) return;
    var info = S.pointer;
    S.pointer = null;
    S.fromPointer = true;
    setTimeout(function () { S.fromPointer = false; }, 0);
    hideGhost();
    if (info.moved) dropAt(info, e.clientX, e.clientY);
    else tapDomino(info.zone, info.uid);
  }

  function onClick(e) {
    if (S.fromPointer && e.target.closest && (e.target.closest('.domino') || e.target.closest('#board') || e.target.closest('#tray'))) return;
    var domino = e.target.closest('.domino');
    if (domino && (domino.dataset.zone === 'tray' || domino.dataset.zone === 'board')) {
      e.stopPropagation();
      tapDomino(domino.dataset.zone, +domino.dataset.uid);
      return;
    }
    var cellEl = e.target.closest('.cell');
    if (!cellEl || S.screen !== 'play') return;
    onCell({ x: +cellEl.dataset.x, y: +cellEl.dataset.y });
  }

  function init() {
    try { S.muted = localStorage.getItem('turks-domino-math-mute') === '1'; } catch (err) {}
    paintMute();
    document.querySelectorAll('.level').forEach(function (btn) {
      btn.addEventListener('click', function () {
        S.level = btn.getAttribute('data-level');
        play('tap');
        newPuzzle();
      });
    });
    $('howBtn').addEventListener('click', openHow);
    $('helpBtn').addEventListener('click', openHow);
    $('howClose').addEventListener('click', closeHow);
    $('howOv').addEventListener('click', function (e) { if (e.target === $('howOv')) closeHow(); });
    $('homeBtn').addEventListener('click', function () {
      if (S.screen === 'play' && !S.won) openLeave('home');
      else showStart();
    });
    $('leaveStay').addEventListener('click', function () { $('leaveOv').hidden = true; });
    $('leaveGo').addEventListener('click', function () {
      $('leaveOv').hidden = true;
      if (S.leaveTo === 'dash') location.href = '../';
      else showStart();
    });
    document.querySelectorAll('a.dash').forEach(function (a) {
      a.addEventListener('click', function (e) {
        if (S.screen === 'play' && !S.won) {
          e.preventDefault();
          openLeave('dash');
        }
      });
    });
    $('muteBtn').addEventListener('click', function () {
      S.muted = !S.muted;
      try { localStorage.setItem('turks-domino-math-mute', S.muted ? '1' : '0'); } catch (err) {}
      paintMute();
      if (!S.muted) play('tap');
    });
    $('newBtn').addEventListener('click', function () { play('tap'); newPuzzle(); });
    $('undoBtn').addEventListener('click', undo);
    $('resetBtn').addEventListener('click', resetBoard);
    $('hintBtn').addEventListener('click', hint);
    $('winNew').addEventListener('click', function () { $('winOv').hidden = true; play('tap'); newPuzzle(); });
    $('winLevels').addEventListener('click', showStart);
    $('tray').addEventListener('pointerdown', onPointerDown, { passive: false });
    $('board').addEventListener('pointerdown', onPointerDown, { passive: false });
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', function () { S.pointer = null; hideGhost(); });
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (!$('howOv').hidden) closeHow();
        else if (!$('leaveOv').hidden) $('leaveOv').hidden = true;
      }
      if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('domino')) {
        e.preventDefault();
        tapDomino(e.target.dataset.zone, +e.target.dataset.uid);
      }
    });
    window.addEventListener('resize', function () { if (S.screen === 'play') render(); });
    window.DominoPlay = {
      snapshot: function () {
        return {
          level: S.level,
          hints: S.hints,
          message: S.message,
          badUid: S.badUid,
          puzzle: S.puzzle,
          placed: S.placed.map(function (p) {
            return { uid: p.uid, lo: p.lo, hi: p.hi, x1: p.x1, y1: p.y1, p1: p.p1, x2: p.x2, y2: p.y2, p2: p.p2 };
          })
        };
      },
      placeDominoOn: function (lo, hi, x1, y1, p1, x2, y2, p2) {
        var piece = null;
        for (var i = 0; i < S.tray.length; i++) {
          if (S.tray[i].lo === lo && S.tray[i].hi === hi) { piece = S.tray[i]; break; }
        }
        if (!piece) return false;
        placeFromTray(piece, { lo: lo, hi: hi, rot: 0, x1: x1, y1: y1, p1: p1, x2: x2, y2: y2, p2: p2 });
        return true;
      }
    };
  }

  init();
})();
