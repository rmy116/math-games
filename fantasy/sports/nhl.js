/* NHL Classic scoring — values from dk_scoring_rules.md (## nhl). Feed: api-web.nhle.com (public, but sends no CORS header,
 * so browsers can't call it directly: run updater.mjs and open the page with ?source=state.json). */
(function (root) {
  "use strict";
  const DK = (root.DKLive = root.DKLive || { sports: {} }); DK.providers = DK.providers || {}; const U = DK.util;
  const NHL = "https://api-web.nhle.com/v1";
  const R = { goal: 8.5, assist: 5, sog: 1.5, block: 1.3, shPoint: 2, soGoal: 1.5, hat: 3, shots5: 3, blocks3: 3, pts3: 3, win: 6, save: 0.7, ga: -3.5, shutout: 4, otl: 2, saves35: 3 };
  const fmt = (n) => (Math.round(n * 100) / 100).toString();
  const nm = (o) => (o && (o.default || "")) || "";
  const toSec = (t) => { const m = String(t || "0:0").split(":"); return U.num(m[0]) * 60 + U.num(m[1]); };
  const posMap = { L: "W", R: "W", LW: "W", RW: "W" };

  function skater(s) {
    const bd = []; let pts = 0; const add = (v, w) => { if (v) { pts += v; bd.push(w + " " + (v > 0 ? "+" : "") + fmt(v)); } };
    add(s.g * R.goal, s.g + " G"); add(s.a * R.assist, s.a + " A"); add(s.sog * R.sog, s.sog + " SOG"); add(s.blk * R.block, s.blk + " BLK");
    add(s.shG * R.shPoint + s.shA * R.shPoint, (s.shG + s.shA) + " SH pt"); add(s.soG * R.soGoal, s.soG + " SO goal");
    if (s.g >= 3) add(R.hat, "hat trick"); if (s.sog >= 5) add(R.shots5, "5+ SOG"); if (s.blk >= 3) add(R.blocks3, "3+ BLK"); if (s.g + s.a >= 3) add(R.pts3, "3+ pts");
    return { pts, bd };
  }
  function goalie(s, final) {
    const r = skater(s); let pts = r.pts; const bd = r.bd; const add = (v, w) => { if (v) { pts += v; bd.push(w + " " + (v > 0 ? "+" : "") + fmt(v)); } };
    if (s.decision === "W") add(R.win, "win"); if (s.decision === "O" || s.decision === "OTL") add(R.otl, "OT loss");
    add(s.saves * R.save, s.saves + " sv"); add(s.ga * R.ga, s.ga + " GA");
    if (final && s.ga === 0 && s.fullGame) add(R.shutout, "shutout"); if (s.saves >= 35) add(R.saves35, "35+ saves");
    return { pts, bd };
  }

  DK.providers.nhl = {
    async listGames(ctx) {
      const dates = ctx.dates && ctx.dates.length ? ctx.dates : [U.todayET()]; const map = new Map();
      (await Promise.all(dates.map((d) => ctx.fetchJson(NHL + "/score/" + d)))).forEach((r) => (r.games || []).forEach((g) => map.set(g.id, g)));
      return [...map.values()].map((g) => {
        const gs = g.gameState; const state = gs === "FUT" || gs === "PRE" ? "pre" : gs === "LIVE" || gs === "CRIT" ? "in" : "post";
        const per = g.periodDescriptor || {}, clk = g.clock || {};
        let frac = 0;
        if (state === "post") frac = 1; else if (state === "in") { const p = per.number || 1; frac = p > 3 ? 1 : Math.min(1, ((p - 1) * 1200 + (1200 - (clk.secondsRemaining != null ? clk.secondsRemaining : 1200))) / 3600); }
        const T = (t, ha) => ({ key: t.abbrev, abbr: t.abbrev, homeAway: ha, score: t.score || 0, names: [nm(t.name), nm(t.commonName), nm(t.placeName), t.abbrev].filter(Boolean) });
        return { id: String(g.id), short: g.awayTeam.abbrev + " @ " + g.homeTeam.abbrev, state, detail: state === "in" ? "P" + (per.number || "") + " " + (clk.timeRemaining || "") : state === "post" ? "Final" : "", start: g.startTimeUTC, fraction: frac, period: per.number || 0, clockSec: clk.secondsRemaining != null ? clk.secondsRemaining : null, teams: [T(g.awayTeam, "away"), T(g.homeTeam, "home")] };
      });
    },
    async roster(ctx, team) {
      const r = await ctx.fetchJson(NHL + "/roster/" + team.abbr + "/current"); const out = [];
      [].concat(r.forwards || [], r.defensemen || [], r.goalies || []).forEach((p) => out.push({ id: String(p.id), name: nm(p.firstName) + " " + nm(p.lastName), pos: posMap[p.positionCode] || p.positionCode, teamKey: team.key, teamAbbr: team.abbr }));
      return out;
    },
    async score(ctx, game) {
      const [box, pbp] = await Promise.all([ctx.fetchJson(NHL + "/gamecenter/" + game.id + "/boxscore"), ctx.fetchJson(NHL + "/gamecenter/" + game.id + "/play-by-play")]);
      const out = { players: {}, units: {}, bonuses: [], extraPool: [], uncomputed: [] };
      const F = () => ({ g: 0, a: 0, sog: 0, blk: 0, shG: 0, shA: 0, soG: 0 });
      const S = {};
      // shorthanded points + shootout goals + goalie goals/assists from play-by-play
      const spots = {}; (pbp.rosterSpots || []).forEach((r) => (spots[r.playerId] = r));
      const idOf = { [box.awayTeam.id]: box.awayTeam.abbrev, [box.homeTeam.id]: box.homeTeam.abbrev };
      const pbpS = {}; const P = (id) => pbpS[id] || (pbpS[id] = { g: 0, a: 0, shG: 0, shA: 0, soG: 0 });
      let hasEmptyNetOrPS = false;
      for (const pl of pbp.plays || []) {
        if (pl.typeDescKey !== "goal") continue; const d = pl.details || {}; const ptype = pl.periodDescriptor && pl.periodDescriptor.periodType;
        if (ptype === "SO") { if (d.scoringPlayerId) P(d.scoringPlayerId).soG++; continue; }
        const sc = String(pl.situationCode || "1551"); const awaySk = +sc[1], homeSk = +sc[2];
        const awayOwn = d.eventOwnerTeamId === box.awayTeam.id; const sh = awayOwn ? awaySk < homeSk : homeSk < awaySk;
        [d.scoringPlayerId].forEach((id) => { if (id) { P(id).g++; if (sh) P(id).shG++; } });
        [d.assist1PlayerId, d.assist2PlayerId].forEach((id) => { if (id) { P(id).a++; if (sh) P(id).shA++; } });
      }
      const final = game.state === "post"; const regTotal = Math.max(3600, 0);
      for (const side of ["awayTeam", "homeTeam"]) {
        const t = box[side], ab = t.abbrev, tp = (box.playerByGameStats || {})[side] || {};
        const mk = (p, isG) => {
          const id = String(p.playerId), b = pbpS[p.playerId] || { g: 0, a: 0, shG: 0, shA: 0, soG: 0 };
          const s = Object.assign(F(), { g: isG ? b.g : p.goals || 0, a: isG ? b.a : p.assists || 0, sog: isG ? 0 : p.sog || 0, blk: isG ? 0 : p.blockedShots || 0, shG: b.shG, shA: b.shA, soG: b.soG });
          let r;
          if (isG) { s.saves = p.saves || 0; s.ga = p.goalsAgainst || 0; s.decision = p.decision; s.toi = toSec(p.toi); const totalSec = Math.max(...((tp.goalies || []).map((x) => toSec(x.toi))), 0); s.fullGame = (tp.goalies || []).filter((x) => toSec(x.toi) > 0).length === 1 && s.toi > 0; r = goalie(s, final); }
          else r = skater(s);
          const info = spots[p.playerId]; const nme = info ? nm(info.firstName) + " " + nm(info.lastName) : nm(p.name);
          out.players[id] = { pts: U.round2(r.pts), line: isG ? s.saves + "sv " + s.ga + "GA " + (s.decision || "") : s.g + "G " + s.a + "A " + s.sog + "SOG " + s.blk + "BLK", breakdown: r.bd, stats: s };
          out.extraPool.push({ id, name: nme, pos: posMap[p.position] || p.position, teamKey: ab, teamAbbr: ab, gameId: game.id });
        };
        (tp.forwards || []).forEach((p) => mk(p, false)); (tp.defense || []).forEach((p) => mk(p, false)); (tp.goalies || []).forEach((p) => mk(p, true));
      }
      return out;
    },
  };

  function eligible(slot, pos) {
    const m = { C: ["C"], W: ["W"], D: ["D"], G: ["G"], UTIL: ["C", "W", "D"] }[slot];
    return !m || !pos || m.includes(pos);
  }
  DK.sports.nhl = {
    id: "nhl", regPeriods: 3, periodSec: 1200, label: "NHL Classic", provider: "nhl", slots: ["C", "C", "W", "W", "W", "D", "D", "G", "UTIL"], hasUnit: false, trendAbsMin: 3,
    eligible, rules: R, skater, goalie,
    knownGaps: ["Slot layout is the usual DK NHL classic one (assumption; only for display order).", "Shorthanded points are derived from play-by-play situationCode (skater counts); penalty-shot / empty-net edge cases are not special-cased.", "Goalie shutout needs the goalie to be the only goalie used and the game to be final; shown only after the game ends.", "NHL feed has no CORS header: use the local updater (state.json mode)."],
  };
})(typeof window !== "undefined" ? window : globalThis);
