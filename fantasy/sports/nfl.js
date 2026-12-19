/* NFL Classic scoring — values from /workspace/draftkings-research/dk_scoring_rules.md (draftkings.com/help/rules/nfl, fetched 2026-12-19).
 * Nothing here is invented: every constant below is a line in that file. */
(function (root) {
  "use strict";
  const DK = (root.DKLive = root.DKLive || { sports: {} }); DK.sports = DK.sports || {};
  const U = DK.util;

  const RULES = {
    passTD: 4, passYd: 0.04, pass300Bonus: 3, intThrown: -1,
    rushTD: 6, rushYd: 0.1, rush100Bonus: 3,
    recTD: 6, recYd: 0.1, rec100Bonus: 3, reception: 1,
    returnTD: 6, fumbleLost: -1, twoPt: 2, offFumbleRecTD: 6,
    dst: { sack: 1, int: 2, fumRec: 2, td: 6, safety: 2, blockedKick: 2, twoPtReturn: 2 },
    // points allowed tiers: [maxPA, pts]
    paTiers: [[0, 10], [6, 7], [13, 4], [20, 1], [27, 0], [34, -1], [Infinity, -4]],
  };
  const paPts = (pa) => RULES.paTiers.find((t) => pa <= t[0])[1];
  const fmt = (n) => (Math.round(n * 100) / 100).toString();

  function statMap(cat, a) { const o = {}; cat.keys.forEach((k, i) => (o[k] = a.stats[i])); return o; }

  /** Score one offensive player's stat line (exported so other football sports reuse the same arithmetic). */
  function scoreOffense(s) {
    const bd = []; let pts = 0; const add = (v, why) => { if (v) { pts += v; bd.push(why + " " + (v > 0 ? "+" : "") + fmt(v)); } };
    add(s.passTD * RULES.passTD, s.passTD + " pass TD"); add(s.passYds * RULES.passYd, s.passYds + " pass yd");
    if (s.passYds >= 300) add(RULES.pass300Bonus, "300+ pass yd"); add(s.intThrown * RULES.intThrown, s.intThrown + " INT");
    add(s.rushTD * RULES.rushTD, s.rushTD + " rush TD"); add(s.rushYds * RULES.rushYd, s.rushYds + " rush yd");
    if (s.rushYds >= 100) add(RULES.rush100Bonus, "100+ rush yd");
    add(s.recTD * RULES.recTD, s.recTD + " rec TD"); add(s.recYds * RULES.recYd, s.recYds + " rec yd"); add(s.rec * RULES.reception, s.rec + " rec");
    if (s.recYds >= 100) add(RULES.rec100Bonus, "100+ rec yd");
    add((s.krTD + s.prTD) * RULES.returnTD, (s.krTD + s.prTD) + " return TD");
    add(s.fumLost * RULES.fumbleLost, s.fumLost + " fumble lost");
    return { pts, bd };
  }
  function lineText(s) {
    const p = [];
    if (s.passYds || s.passTD || s.intThrown) p.push(s.passYds + "py " + s.passTD + "TD " + s.intThrown + "int");
    if (s.rushYds || s.rushTD) p.push(s.rushYds + "ru " + s.rushTD + "TD");
    if (s.rec || s.recYds || s.recTD) p.push(s.rec + "rec " + s.recYds + "yd " + s.recTD + "TD");
    if (s.krTD || s.prTD) p.push("ret TD");
    if (s.fumLost) p.push(s.fumLost + "FL");
    return p.join(" | ");
  }
  const blank = () => ({ passYds: 0, passTD: 0, intThrown: 0, rushYds: 0, rushTD: 0, rec: 0, recYds: 0, recTD: 0, krTD: 0, prTD: 0, fumLost: 0 });

  const OFF_TYPES = /^(Passing Touchdown|Rushing Touchdown|Field Goal Good|Safety|Fumble Recovery \(Own\)|Two Point|Extra Point)/i;
  const DEF_SCORE_AGAINST = /(Interception Return|Fumble Return|Sack Opp Fumble|Pass Interception)/i; // opponent defence TDs are NOT "points allowed" for our DST

  function scoreSummary(sum, game, opt) {
    opt = opt || {};
    const out = { players: {}, units: {}, bonuses: [], extraPool: [], uncomputed: [] };
    const comp = sum.header.competitions[0];
    const teamsInfo = {}; comp.competitors.forEach((c) => (teamsInfo[c.id] = { id: String(c.id), abbr: c.team.abbreviation, score: U.num(c.score), homeAway: c.homeAway }));
    const tids = Object.keys(teamsInfo);
    const P = {};
    for (const tp of (sum.boxscore && sum.boxscore.players) || []) {
      const tid = String(tp.team.id);
      for (const cat of tp.statistics || []) for (const a of cat.athletes || []) {
        const id = String(a.athlete.id);
        const p = P[id] || (P[id] = { id, name: a.athlete.displayName, teamKey: tid, teamAbbr: tp.team.abbreviation, s: blank(), pos: (a.athlete.position && a.athlete.position.abbreviation) || "" });
        const m = statMap(cat, a), n = U.num;
        switch (cat.name) {
          case "passing": p.s.passYds += n(m.passingYards); p.s.passTD += n(m.passingTouchdowns); p.s.intThrown += n(m.interceptions); break;
          case "rushing": p.s.rushYds += n(m.rushingYards); p.s.rushTD += n(m.rushingTouchdowns); break;
          case "receiving": p.s.rec += n(m.receptions); p.s.recYds += n(m.receivingYards); p.s.recTD += n(m.receivingTouchdowns); break;
          case "fumbles": p.s.fumLost += n(m.fumblesLost); break;
          case "kickReturns": p.s.krTD += n(m.kickReturnTouchdowns); break;
          case "puntReturns": p.s.prTD += n(m.puntReturnTouchdowns); break;
        }
      }
    }
    for (const id of Object.keys(P)) {
      const p = P[id], r = scoreOffense(p.s);
      out.players[id] = { pts: U.round2(r.pts), line: lineText(p.s), breakdown: r.bd, stats: p.s };
      out.extraPool.push({ id, name: p.name, pos: p.pos, teamKey: p.teamKey, teamAbbr: p.teamAbbr, gameId: game.id });
    }

    // ---- scoring plays: 2-pt conversions, DST TDs/safeties, offensive fumble-recovery TDs ----
    const defTD = {}, safeties = {}, def2 = {}, oppDefTD = {}, oppSafe = {}, blocked = {};
    tids.forEach((t) => { defTD[t] = 0; safeties[t] = 0; def2[t] = 0; oppDefTD[t] = 0; oppSafe[t] = 0; blocked[t] = 0; });
    const other = (t) => tids.find((x) => x !== t);
    for (const sp of sum.scoringPlays || []) {
      const tid = sp.team && String(sp.team.id), type = (sp.type && sp.type.text) || "", text = sp.text || "";
      if (!tid || !teamsInfo[tid]) continue;
      // two-point conversions (successful only) — credit passer + receiver, or rusher
      const par = text.match(/\(([^()]*two[- ]point[^()]*)\)/i);
      if (par && !/fail|no good|defensive/i.test(par[1])) {
        let m = par[1].match(/^(.+?)\s+Pass\s+to\s+(.+?)\s+for\s+Two[- ]Point/i);
        if (m) { out.bonuses.push({ teamKey: tid, name: m[1].trim(), pts: RULES.twoPt, why: "2pt pass" }, { teamKey: tid, name: m[2].trim(), pts: RULES.twoPt, why: "2pt catch" }); }
        else if ((m = par[1].match(/^(.+?)\s+(?:Run|Rush)\b.*Two[- ]Point/i))) out.bonuses.push({ teamKey: tid, name: m[1].trim(), pts: RULES.twoPt, why: "2pt run" });
        else out.uncomputed.push("Unparsed 2-pt conversion text: " + par[1].slice(0, 80));
      } else if (!par && /two[- ]point/i.test(text) && !/fail|no good|defensive|attempt/i.test(text)) out.uncomputed.push("Possible 2-pt conversion not parsed: " + text.slice(0, 80));
      if (/defensive two[- ]point/i.test(text) && !/fail/i.test(text.split(/defensive two[- ]point/i)[1] || "")) def2[other(tid)]++;
      if (/safety/i.test(type)) { safeties[tid]++; oppSafe[other(tid)]++; continue; }
      if (/Fumble Recovery \(Own\)/i.test(type)) { const nm = text.replace(/\s+Fumble Recovery.*$/i, "").replace(/^\d+\s*Yd\s*/i, "").trim(); out.bonuses.push({ teamKey: tid, name: nm, pts: RULES.offFumbleRecTD, why: "off. fumble-rec TD" }); continue; }
      const isTD = /touchdown/i.test(type) || (sp.scoringType && /touchdown/i.test(sp.scoringType.name || ""));
      if (isTD && !OFF_TYPES.test(type)) { defTD[tid]++; if (DEF_SCORE_AGAINST.test(type)) oppDefTD[other(tid)]++; }
    }
    // blocked kicks (from play-by-play text/type; credited to the defending team)
    const seen = new Set(); const drives = (sum.drives && [].concat(sum.drives.previous || [], sum.drives.current ? [sum.drives.current] : [])) || [];
    for (const d of drives) for (const pl of d.plays || []) {
      const type = (pl.type && pl.type.text) || "", text = pl.text || "";
      if (seen.has(pl.id)) continue;
      if (/^Blocked (Punt|Field Goal|PAT|Extra)/i.test(type) || /\b(punt|field goal|extra point|PAT|kick)\b[^.]*?\b(is|was)\s+blocked/i.test(text)) {
        seen.add(pl.id);
        const df = (pl.teamParticipants || []).find((x) => x.type === "defense");
        if (df && blocked[String(df.id)] != null) blocked[String(df.id)]++; else out.uncomputed.push("Blocked kick with no team info: " + text.slice(0, 60));
      }
    }

    // ---- DST units ----
    for (const t of tids) {
      const o = other(t), ti = teamsInfo[t];
      const teamStats = (id) => { const bt = (sum.boxscore.teams || []).find((x) => String(x.team.id) === id); const m = {}; ((bt && bt.statistics) || []).forEach((s) => { if (!(s.name in m)) m[s.name] = s.displayValue; }); return m; };
      const os = teamStats(o);
      const sacks = U.num(String(os.sacksYardsLost || "0-0").split("-")[0]);
      const ints = U.num(os.interceptions), fumRec = U.num(os.fumblesLost);
      const D = RULES.dst;
      const pa = Math.max(0, teamsInfo[o].score - 6 * oppDefTD[t] - 2 * oppSafe[t]);
      const parts = [
        [sacks * D.sack, sacks + " sack"], [ints * D.int, ints + " INT"], [fumRec * D.fumRec, fumRec + " fum rec"], [defTD[t] * D.td, defTD[t] + " D/ST TD"],
        [safeties[t] * D.safety, safeties[t] + " safety"], [blocked[t] * D.blockedKick, blocked[t] + " blk kick"], [def2[t] * D.twoPtReturn, def2[t] + " 2pt ret"], [paPts(pa), pa + " PA"],
      ];
      const pts = parts.reduce((s, p) => s + p[0], 0);
      out.units[t] = { pts: U.round2(pts), line: parts.filter((p) => p[0] || /PA/.test(p[1])).map((p) => p[1]).join(" | "), breakdown: parts.map((p) => p[1] + " " + (p[0] > 0 ? "+" : "") + fmt(p[0])), parts: { sacks, ints, fumRec, tds: defTD[t], safeties: safeties[t], blocked: blocked[t], def2: def2[t], pa, paPts: paPts(pa) } };
    }
    return out;
  }

  // fraction of regulation elapsed (4 x 15:00); OT counts as complete
  function fraction(st) {
    const period = st.period || 0; if (!period) return 0;
    const left = typeof st.clock === "number" ? st.clock : 0;
    if (period > 4) return 1;
    return Math.max(0, Math.min(1, ((period - 1) * 900 + (900 - left)) / 3600));
  }

  DK.sports.nfl = {
    id: "nfl", regPeriods: 4, periodSec: 900, label: "NFL Classic", provider: "espn", espn: { sport: "football", league: "nfl" },
    slots: ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX", "DST"], hasUnit: true, trendAbsMin: 3,
    eligible(slot, pos) {
      const m = { QB: ["QB"], RB: ["RB", "FB"], WR: ["WR"], TE: ["TE"], FLEX: ["RB", "FB", "WR", "TE"], "S-FLEX": ["QB", "RB", "FB", "WR", "TE"] }[slot];
      return !m || m.includes(pos) || !pos;
    },
    fraction, scoreSummary, rules: RULES, scoreOffense, paPts,
    knownGaps: [
      "Field-goal-return TDs, offensive fumble-recovery TDs, blocked-kick TDs and DST 'points allowed' are derived from ESPN play text/types, not a dedicated stat — unusual plays can be missed.",
      "DST points allowed = opponent's score minus pick-six / fumble-return TDs (6 each) and safeties (2); extra points after those TDs are still counted as allowed (DK's exact treatment is not stated).",
      "Live DST points allowed uses the current tier (starts at +10 and drops as points are allowed); it is provisional until the game ends.",
    ],
  };
})(typeof window !== "undefined" ? window : globalThis);
