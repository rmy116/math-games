/* NBA Classic scoring — values from dk_scoring_rules.md (## nba). */
(function (root) {
  "use strict";
  const DK = (root.DKLive = root.DKLive || { sports: {} }); const U = DK.util;
  const R = { pt: 1, three: 0.5, reb: 1.25, ast: 1.5, stl: 2, blk: 2, tov: -0.5, dd: 1.5, td: 3 };
  const fmt = (n) => (Math.round(n * 100) / 100).toString();
  function scoreLine(s) {
    const bd = []; let pts = 0; const add = (v, w) => { if (v) { pts += v; bd.push(w + " " + (v > 0 ? "+" : "") + fmt(v)); } };
    add(s.pts * R.pt, s.pts + " pt"); add(s.three * R.three, s.three + " 3pm"); add(s.reb * R.reb, s.reb + " reb"); add(s.ast * R.ast, s.ast + " ast");
    add(s.stl * R.stl, s.stl + " stl"); add(s.blk * R.blk, s.blk + " blk"); add(s.tov * R.tov, s.tov + " TO");
    const cats = [s.pts, s.reb, s.ast, s.stl, s.blk].filter((x) => x >= 10).length;
    // Interpretation: each bonus is "max 1 per player"; a triple-double earns BOTH the double-double and triple-double bonus (rules file does not say otherwise).
    if (cats >= 2) add(R.dd, "double-double"); if (cats >= 3) add(R.td, "triple-double");
    return { pts, bd };
  }
  function scoreSummary(sum, game) {
    const out = { players: {}, units: {}, bonuses: [], extraPool: [], uncomputed: [] };
    for (const tp of (sum.boxscore && sum.boxscore.players) || []) for (const cat of tp.statistics || []) for (const a of cat.athletes || []) {
      if (a.didNotPlay || !a.stats || !a.stats.length) continue;
      const m = {}; cat.keys.forEach((k, i) => (m[k] = a.stats[i]));
      const s = { pts: U.num(m.points), three: U.num(String(m["threePointFieldGoalsMade-threePointFieldGoalsAttempted"] || "0").split("-")[0]), reb: U.num(m.rebounds), ast: U.num(m.assists), stl: U.num(m.steals), blk: U.num(m.blocks), tov: U.num(m.turnovers) };
      const r = scoreLine(s), id = String(a.athlete.id);
      out.players[id] = { pts: U.round2(r.pts), line: s.pts + "p " + s.reb + "r " + s.ast + "a " + s.stl + "s " + s.blk + "b " + s.tov + "to " + s.three + "x3", breakdown: r.bd, stats: s };
      out.extraPool.push({ id, name: a.athlete.displayName, pos: (a.athlete.position && a.athlete.position.abbreviation) || "", teamKey: String(tp.team.id), teamAbbr: tp.team.abbreviation, gameId: game.id });
    }
    return out;
  }
  function fraction(st) {
    const p = st.period || 0; if (!p) return 0; if (p > 4) return 1;
    const left = typeof st.clock === "number" ? st.clock : 0;
    return Math.max(0, Math.min(1, ((p - 1) * 720 + (720 - left)) / 2880));
  }
  DK.sports.nba = {
    id: "nba", regPeriods: 4, periodSec: 720, label: "NBA Classic", provider: "espn", espn: { sport: "basketball", league: "nba" },
    slots: ["PG", "SG", "SF", "PF", "C", "G", "F", "UTIL"], hasUnit: false, trendAbsMin: 4,
    eligible: () => true, fraction, scoreSummary, scoreLine, rules: R,
    knownGaps: ["Slot layout is the usual DK NBA classic one (assumption; only used for display order). DK positions are multi-eligible, so no position filter is applied when matching names.", "Triple-double is scored as double-double bonus + triple-double bonus (interpretation of the rules table)."],
  };
})(typeof window !== "undefined" ? window : globalThis);
