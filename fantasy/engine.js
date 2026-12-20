/* DK Live engine — feeds, name matching, scoring orchestration, ranking, pace-based flame/snowflake.
 * Works in a browser (<script>) and in Node (require). Pure data in, JSON "state" out.
 * Scoring rules live in ./sports/*.js (one module per sport) and are selected by lineups.json "sport".
 */
(function (root) {
  "use strict";
  const DK = (root.DKLive = root.DKLive || {});
  DK.sports = DK.sports || {};
  const U = (DK.util = {});

  // ---------- small utilities ----------
  U.num = (x) => { const n = parseFloat(String(x).replace(/,/g, "")); return isFinite(n) ? n : 0; };
  U.round2 = (x) => Math.round(x * 100 + (x >= 0 ? 1e-9 : -1e-9)) / 100;
  U.stripAccents = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const SUFFIX = new Set(["jr", "sr", "ii", "iii", "iv", "v"]);
  U.norm = function (s) {
    let t = U.stripAccents(s).toLowerCase();
    if (t.indexOf(",") > -1) { const p = t.split(","); if (p.length === 2 && p[1].trim()) t = p[1].trim() + " " + p[0].trim(); }
    t = t.replace(/['\u2019.]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
    let toks = t.split(" ").filter(Boolean);
    while (toks.length > 2 && SUFFIX.has(toks[toks.length - 1])) toks.pop();
    return toks.join(" ");
  };
  U.lev = function (a, b) {
    if (a === b) return 0; if (!a.length) return b.length; if (!b.length) return a.length;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  };
  const TEAM_ALIAS = { WAS: "WSH", JAC: "JAX", ARZ: "ARI", OAK: "LV", GNB: "GB", KAN: "KC", SFO: "SF", TAM: "TB", NWE: "NE", NOR: "NO", LVR: "LV", GSW: "GS", NYK: "NY", NOP: "NO", SAS: "SA", UTH: "UTAH" };
  U.teamAlias = (t) => { const u = String(t || "").toUpperCase().trim(); return TEAM_ALIAS[u] || u; };

  // ---------- date helpers ----------
  U.todayET = function () {
    const p = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return p; // YYYY-MM-DD
  };

  // ---------- lineup parsing ----------
  const POS_ALIAS = { "D/ST": "DST", "D/ST.": "DST", DEF: "DST", "DEFENSE": "DST", "D-ST": "DST", "SFLEX": "S-FLEX", "SUPERFLEX": "S-FLEX", "SUPER FLEX": "S-FLEX", "S FLEX": "S-FLEX" };
  const normPos = (p) => { const u = String(p || "").toUpperCase().trim(); return POS_ALIAS[u] || u; };
  const asEntry = (v, pos) => {
    if (v == null) return null;
    if (typeof v === "string") {
      let s = v.trim(); if (!s) return null;
      let m = s.match(/^([A-Za-z\/\- ]{1,7}?)\s*[:\-–]\s+(.+)$/); // "QB: Jalen Hurts"
      if (!pos && m && /^(QB|RB|WR|TE|FLEX|DST|D\/ST|DEF|S-?FLEX|PG|SG|SF|PF|C|G|F|UTIL|W|D)$/i.test(m[1].trim())) return { slot: normPos(m[1]), name: m[2].trim() };
      return { slot: pos || "", name: s };
    }
    if (typeof v === "object") {
      if (v.unknown === true) {
        const e = { slot: normPos(v.pos || v.position || v.slot || pos || ""), name: "", unknown: true }; // unseen pick: stays hidden, scores 0, never revealed
        if (v.game) e.gameHint = String(v.game);
        return e;
      }
      const name = v.name || v.player || v.athlete || ""; if (!name) return null;
      const e = { slot: normPos(v.pos || v.position || v.slot || pos || ""), name: String(name).trim() };
      if (v.team) e.team = String(v.team);
      if (v.proj != null && v.proj !== "") e.proj = U.num(v.proj);
      if (v.projection != null && v.projection !== "") e.proj = U.num(v.projection);
      return e;
    }
    return null;
  };
  U.parseEntrant = function (ent) {
    const out = []; const a = ent.athletes || ent.lineup || ent.players;
    if (Array.isArray(a)) a.forEach((v) => { const e = asEntry(v, ""); if (e) out.push(e); });
    else if (a && typeof a === "object") Object.keys(a).forEach((k) => { const pos = normPos(k.replace(/\d+$/, "")); [].concat(a[k]).forEach((v) => { const e = asEntry(v, pos); if (e) out.push(e); }); });
    return { name: String(ent.name || ent.display || "Entrant").trim(), athletes: out };
  };

  // ---------- name matching ----------
  U.matchPlayer = function (inp, pool, elig) {
    const n = U.norm(inp.name); const toks = n.split(" ").filter(Boolean);
    let cands = pool.filter((p) => elig(p.pos));
    let teamNote = "";
    if (inp.team) { const t = U.teamAlias(inp.team); const f = cands.filter((p) => U.teamAlias(p.teamAbbr) === t); if (f.length) cands = f; else teamNote = "team hint " + inp.team + " matched nobody"; }
    const firstIn = toks[0] || "", lastIn = toks.slice(1).join(" "), lastTok = toks[toks.length - 1] || "";
    const scored = [];
    for (const p of cands) {
      let s = 0;
      if (n === p.norm) s = 100;
      else if (toks.length >= 2) {
        const pLastTok = p.last.split(" ").pop();
        if (firstIn.length === 1 && p.first.startsWith(firstIn)) {
          if (lastIn === p.last) s = 92; else if (lastTok === pLastTok) s = 84; else if (lastIn.length >= 5 && U.lev(lastIn, p.last) <= 1) s = 64;
        } else if (lastIn === p.last) {
          if (p.first.startsWith(firstIn) || firstIn.startsWith(p.first)) s = firstIn.length >= 3 ? 78 : 0;
          else if (U.lev(firstIn, p.first) <= 2 && firstIn.length >= 3) s = 72;
        } else if (firstIn === p.first && lastIn.length >= 5 && U.lev(lastIn, p.last) <= 1) s = 66;
        else if (n.length >= 8 && U.lev(n, p.norm) <= 2) s = 62;
      } else if (toks.length === 1 && n === p.last) s = 70;
      if (s) scored.push({ p, s });
    }
    if (!scored.length) return { status: "none", note: teamNote };
    scored.sort((a, b) => b.s - a.s);
    const top = scored[0].s; const tied = scored.filter((x) => x.s === top);
    if (tied.length > 1) return { status: "ambiguous", candidates: tied.map((x) => x.p), note: "several players fit; add a team, e.g. {\"name\":\"" + inp.name + "\",\"team\":\"ABC\"}" };
    return { status: top >= 90 ? "matched" : top >= 60 ? "fuzzy" : "none", player: scored[0].p, score: top, note: teamNote };
  };
  U.teamMatches = function (name, teams) {
    let n = U.norm(name).replace(/\b(d st|dst|defense|defence|special teams|def)\b/g, "").replace(/\s+/g, " ").trim();
    if (!n) return [];
    const hit = []; const ab = U.teamAlias(name.replace(/\b(d\/st|dst|def)\b/i, "").trim());
    for (const t of teams) {
      const keys = (t.names || []).map(U.norm).filter(Boolean);
      if (t.abbr && (U.teamAlias(t.abbr) === ab)) hit.push({ t, s: 100 });
      else if (keys.includes(n)) hit.push({ t, s: 95 });
      else if (keys.some((k) => k.endsWith(" " + n) || n.endsWith(" " + k) || U.lev(k, n) <= 1)) hit.push({ t, s: 70 });
    }
    hit.sort((a, b) => b.s - a.s);
    if (hit.length > 1 && hit[0].s === hit[1].s) return hit.map((x) => x.t); // ambiguous
    return hit.length ? [hit[0].t] : [];
  };

  // ---------- pace-adjusted flame / snowflake ----------
  // expected-so-far = projection * fractionOfGameElapsed.  flame: pts >= 1.25*expected AND pts-expected >= absMin.
  // snowflake: pts <= 0.75*expected AND expected-pts >= absMin.  No projection => no icon.
  U.trend = function (pts, proj, frac, isUnit, sp, tcfg) {
    const c = Object.assign({ ratio: 0.25, absMin: sp.trendAbsMin || 3, minFraction: 0.1, unitMinFraction: 0.5 }, tcfg || {});
    if (proj == null || !isFinite(proj)) return { t: "", expected: null };
    const expected = proj * frac;
    const minF = isUnit ? c.unitMinFraction : c.minFraction;
    if (frac < minF) return { t: "", expected };
    const d = pts - expected;
    if (d >= c.absMin && pts >= expected * (1 + c.ratio)) return { t: "hot", expected };
    if (-d >= c.absMin && pts <= expected * (1 - c.ratio)) return { t: "cold", expected };
    return { t: "", expected };
  };


  // Minutes left in a player's game. Regulation only: NFL/CFB 60, NBA 48, NHL 60. Pregame = full game, final = 0, overtime = the overtime clock if known, else 0.
  function minutesLeft(g, sp) {
    const periods = sp.regPeriods || 4, plen = sp.periodSec || 900, full = periods * plen;
    let sec;
    if (g.state === "post") sec = 0;
    else if (g.state === "pre") sec = full;
    else {
      const period = g.period || 0;
      const clock = typeof g.clockSec === "number" ? g.clockSec : null;
      if (period > periods) sec = clock == null ? 0 : Math.max(0, clock);
      else if (!period) sec = Math.round(full * (1 - (g.fraction || 0)));
      else sec = (periods - period) * plen + (clock == null ? 0 : Math.max(0, clock));
    }
    return Math.max(0, Math.round(sec / 60));
  }

  // ---------- ESPN provider ----------
  const ESPN = "https://site.api.espn.com/apis/site/v2/sports";
  const espnStatus = (st) => (st && st.type && st.type.state) || "pre";
  DK.providers = {
    espn: {
      async listGames(ctx) {
        const sp = ctx.sp, ev = new Map();
        const urls = (ctx.dates && ctx.dates.length ? ctx.dates : [null]).map((d) => ESPN + "/" + sp.espn.sport + "/" + sp.espn.league + "/scoreboard?" + (d ? "dates=" + d.replace(/-/g, "") + "&" : "") + (sp.espn.query || "limit=300"));
        const res = await Promise.all(urls.map((u) => ctx.fetchJson(u)));
        res.forEach((r) => (r.events || []).forEach((e) => ev.set(e.id, e)));
        return [...ev.values()].map((e) => {
          const comp = e.competitions[0], st = e.status || comp.status || {};
          const state = espnStatus(st);
          return {
            id: e.id, short: e.shortName, state, detail: (st.type && st.type.shortDetail) || "", start: e.date,
            fraction: state === "post" ? 1 : state === "pre" ? 0 : Math.min(1, sp.fraction ? sp.fraction(st) : 0),
            period: st.period || 0, clockSec: typeof st.clock === "number" ? st.clock : null,
            teams: comp.competitors.map((c) => ({ key: String(c.team.id), abbr: c.team.abbreviation, homeAway: c.homeAway, score: U.num(c.score), names: [c.team.location, c.team.name, c.team.displayName, c.team.shortDisplayName, c.team.abbreviation].filter(Boolean) })),
          };
        });
      },
      async roster(ctx, team) {
        const r = await ctx.fetchJson(ESPN + "/" + ctx.sp.espn.sport + "/" + ctx.sp.espn.league + "/teams/" + team.key + "/roster");
        let items = []; (r.athletes || []).forEach((g) => { if (g && g.items) items = items.concat(g.items); else if (g) items.push(g); });
        return items.map((a) => ({ id: String(a.id), name: a.fullName || a.displayName, pos: (a.position && a.position.abbreviation) || "", teamKey: team.key, teamAbbr: team.abbr }));
      },
      async score(ctx, game) {
        const sum = await ctx.fetchJson(ESPN + "/" + ctx.sp.espn.sport + "/" + ctx.sp.espn.league + "/summary?event=" + game.id);
        return ctx.sp.scoreSummary(sum, game);
      },
    },
  };

  // ---------- engine ----------
  DK.createEngine = function (opts) {
    const fetchJson = opts.fetchJson;
    const cache = { rosters: {}, scores: {}, finals: {}, lastGood: {} };
    const nowMs = opts.now || (() => Date.now());

    async function limit(arr, n, fn) { const out = []; for (let i = 0; i < arr.length; i += n) out.push(...(await Promise.all(arr.slice(i, i + n).map(fn)))); return out; }

    async function refresh(cfg) {
      const t0 = nowMs();
      const sportId = String(cfg.sport || "nfl").toLowerCase().replace(/^cfb$|^ncaaf$|^college-football$/, "cfb");
      const sp = DK.sports[sportId];
      const errors = [], warnings = [];
      const state = { version: 1, generatedAt: new Date(t0).toISOString(), sport: sportId, sportLabel: sp ? sp.label : sportId, mode: "waiting", entrants: [], games: [], issues: [], errors, warnings, projections: { loaded: 0, total: 0 }, uncomputed: [], nextRefreshSec: cfg.refreshSeconds || 12 };
      if (!sp) { errors.push('Unknown sport "' + cfg.sport + '". Use one of: ' + Object.keys(DK.sports).join(", ")); state.nextRefreshSec = 30; return state; }
      const provider = DK.providers[sp.provider];
      const dates = cfg.dates === "week" ? [] : cfg.dates ? [].concat(cfg.dates) : cfg.date ? [cfg.date] : [U.todayET()];
      const ctx = { sp, fetchJson, dates };
      const entrants = (cfg.entrants || []).map(U.parseEntrant).filter((e) => e.athletes.length);
      state.sortColumns = cfg.sortColumns !== false; state.testLabel = cfg.test || (cfg.mode === "test" ? "TEST DATA" : "");
      state.projectionsGlobal = 0;
      // "Hide until kickoff" rule (default ON; set "hideUntilKickoff": false in lineups.json to turn it off):
      // an athlete is only revealed once their game is live ("in") or final ("post"). Pregame, or a game we can't match -> hidden.
      const hideRule = cfg.hideUntilKickoff !== false; state.hideUntilKickoff = hideRule;
      let projLoaded = 0, projTotal = 0;

      // 1. slate
      let games;
      try {
        games = await provider.listGames(ctx);
        if (cfg.games && cfg.games.length) { const want = cfg.games.map((g) => U.teamAlias(g)); games = games.filter((g) => want.includes(String(g.id)) || g.teams.some((t) => want.includes(U.teamAlias(t.abbr)))); }
        cache.lastGames = games;
      } catch (e) {
        errors.push("Could not load the schedule/scoreboard: " + e.message + (/Failed to fetch|NetworkError|Load failed/i.test(e.message) ? " (if this is a browser CORS block, serve the page with node updater.mjs --serve 8080 and add ?feed=local to the URL, or use ?source=state.json)" : ""));
        games = cache.lastGames || [];
        state.stale = true;
      }
      games.forEach((g) => { g.minutesLeft = minutesLeft(g, sp); });
      state.games = games.map((g) => ({ id: g.id, short: g.short, state: g.state, detail: g.detail, start: g.start, fraction: g.fraction, minutesLeft: g.minutesLeft }));
      const anyLive = games.some((g) => g.state === "in");
      const soon = games.some((g) => g.state === "pre" && new Date(g.start).getTime() - t0 < 10 * 60000);
      state.anyLive = anyLive; state.allFinal = games.length > 0 && games.every((g) => g.state === "post");
      state.nextRefreshSec = anyLive || soon ? cfg.refreshSeconds || 12 : state.allFinal ? 60 : 30;

      if (!entrants.length) { state.mode = "waiting"; state.nextRefreshSec = 10; return state; }
      state.mode = state.testLabel ? "test" : "live";

      // 2. rosters (cached)
      const teams = []; games.forEach((g) => g.teams.forEach((t) => { t.gameId = g.id; teams.push(t); }));
      const needRoster = teams.filter((t) => !cache.rosters[sp.id + ":" + t.key]);
      await limit(needRoster, 8, async (t) => {
        try { if (sp.provider === "nhl" || sp.provider === "espn") cache.rosters[sp.id + ":" + t.key] = await provider.roster(ctx, t); }
        catch (e) { errors.push("Roster for " + t.abbr + " failed: " + e.message); }
      });
      const pool = [];
      teams.forEach((t) => (cache.rosters[sp.id + ":" + t.key] || []).forEach((p) => pool.push(Object.assign({ gameId: t.gameId }, p, { norm: U.norm(p.name) }))));
      pool.forEach((p) => { const k = p.norm.split(" "); p.first = k[0]; p.last = k.slice(1).join(" "); });

      // 3. resolve every athlete
      const slateTeams = teams;
      const resolved = entrants.map((en) => ({ name: en.name, athletes: en.athletes.map((a) => {
        const r = { slot: a.slot, input: a.name, team: a.team, proj: a.proj, status: "unmatched", note: "" };
        if (a.unknown) { r.status = "unknown"; r.unknown = true; if (a.gameHint) r.gameHint = a.gameHint; return r; }
        if (sp.hasUnit && a.slot === "DST") {
          const hits = U.teamMatches(a.name, slateTeams);
          if (hits.length === 1) { r.status = "matched"; r.unit = true; r.teamKey = hits[0].key; r.teamAbbr = hits[0].abbr; r.gameId = hits[0].gameId; r.matchedName = (hits[0].names[1] || hits[0].abbr) + " D/ST"; }
          else if (hits.length > 1) { r.status = "ambiguous"; r.note = "matches several teams"; }
          else r.note = "no team playing in the loaded games (dates: " + (dates.join(", ") || "this week") + ")";
          return r;
        }
        const elig = (pos) => sp.eligible(a.slot, pos);
        const m = U.matchPlayer(a, pool, elig);
        r.status = m.status === "none" ? "unmatched" : m.status; r.note = m.note || "";
        if (m.player) { Object.assign(r, { id: m.player.id, matchedName: m.player.name, teamKey: m.player.teamKey, teamAbbr: m.player.teamAbbr, gameId: m.player.gameId, pos: m.player.pos }); }
        if (m.status === "ambiguous") r.note = "could be " + m.candidates.map((c) => c.name + " (" + c.teamAbbr + ")").join(" or ") + " — add a team";
        if (m.status === "none" && !pool.length) r.note = "no rosters loaded yet";
        else if (m.status === "none" && !r.note) r.note = "not on any roster in the loaded games";
        if (r.status === "ambiguous") r.status = "unmatched";
        return r;
      }) }));

      // 4. scores for relevant games
      const relevant = new Set(); resolved.forEach((e) => e.athletes.forEach((a) => { if (a.gameId) relevant.add(a.gameId); }));
      const gameById = new Map(games.map((g) => [g.id, g]));
      const scoreOf = {};
      await limit([...relevant].map((id) => gameById.get(id)).filter(Boolean), 6, async (g) => {
        if (g.state === "pre") return;
        const ck = sp.id + ":" + g.id;
        if (g.state === "post" && cache.finals[ck]) { scoreOf[g.id] = cache.finals[ck]; return; }
        try {
          const s = await provider.score(ctx, g);
          scoreOf[g.id] = s; cache.lastGood[ck] = { s, at: t0 };
          if (g.state === "post") cache.finals[ck] = s;
        } catch (e) {
          errors.push(g.short + ": " + e.message);
          if (cache.lastGood[ck]) { scoreOf[g.id] = cache.lastGood[ck].s; g.stale = true; warnings.push(g.short + ": feed error, showing last good data from " + Math.round((t0 - cache.lastGood[ck].at) / 1000) + "s ago"); }
        }
      });
      state.games.forEach((g) => { const src = gameById.get(g.id); if (src && src.stale) g.stale = true; });
      // extra pool members seen in box scores (e.g. players missing from a stale roster)
      Object.values(scoreOf).forEach((s) => (s.extraPool || []).forEach((p) => { if (!pool.some((q) => q.id === p.id)) { const n = U.norm(p.name).split(" "); pool.push(Object.assign({ norm: U.norm(p.name), first: n[0], last: n.slice(1).join(" ") }, p)); } }));
      const seenUnc = new Set(); Object.values(scoreOf).forEach((s) => (s.uncomputed || []).forEach((u) => seenUnc.add(u)));
      state.uncomputed = [...seenUnc];

      // 5. projections
      const gProj = {}; Object.keys(cfg.projections || {}).forEach((k) => { gProj[U.norm(k)] = U.num(cfg.projections[k]); });
      const tcfg = cfg.trend || {};

      // 6. build entrants
      const issues = [];
      const out = resolved.map((en) => {
        let total = 0, incomplete = false, hiddenCount = 0;
        const ath = en.athletes.map((a, ai) => {
          const g = a.gameId ? gameById.get(a.gameId) : null;
          if (a.unknown || (hideRule && !(g && (g.state === "in" || g.state === "post")))) {
            // HIDDEN: nothing identifying leaves the engine (no name, team, game, line, points or projection) so state.json can't leak it either.
            hiddenCount++;
            let hp = a.proj; if (hp == null) { const k = U.norm(a.input); if (gProj[k] != null) hp = gProj[k]; else if (a.matchedName && gProj[U.norm(a.matchedName)] != null) hp = gProj[U.norm(a.matchedName)]; }
            projTotal++; if (hp != null) projLoaded++;
            if (!g && !a.unknown) { incomplete = true; issues.push({ type: "hidden-unmatched", entrant: en.name, slot: a.slot, n: ai + 1 }); }
            return { slot: a.slot, hidden: true, hiddenReason: a.unknown ? "unknown" : g ? "pregame" : "nogame", name: "", input: "", team: "", status: "hidden", note: "", pts: null, proj: null, trend: "", game: "", gameState: "", minutesLeft: null, line: "" };
          }
          const row = { slot: a.slot, input: a.input, name: a.matchedName || a.input, team: a.teamAbbr || a.team || "", status: a.status, note: a.note, pts: 0, proj: null, trend: "", game: g ? g.short : "", gameState: g ? g.state : "", minutesLeft: g && g.minutesLeft != null ? g.minutesLeft : null, line: "" };
          let proj = a.proj; if (proj == null) { const k = U.norm(a.input); if (gProj[k] != null) proj = gProj[k]; else if (a.matchedName && gProj[U.norm(a.matchedName)] != null) proj = gProj[U.norm(a.matchedName)]; }
          if (a.status === "unmatched") { incomplete = true; issues.push({ type: "unmatched", entrant: en.name, slot: a.slot, input: a.input, note: a.note }); row.pts = null; return row; }
          if (a.status === "fuzzy") issues.push({ type: "fuzzy", entrant: en.name, slot: a.slot, input: a.input, matched: a.matchedName + " (" + a.teamAbbr + ")" });
          const s = scoreOf[a.gameId];
          if (s) {
            if (a.unit) { const u = s.units && s.units[a.teamKey]; if (u) { row.pts = u.pts; row.line = u.line; row.breakdown = u.breakdown; } }
            else {
              const p = s.players && s.players[a.id]; let pts = p ? p.pts : 0, line = p ? p.line : "no stats yet", bd = p ? p.breakdown : [];
              const nm = U.norm(a.matchedName); (s.bonuses || []).forEach((b) => { if (b.teamKey === a.teamKey && U.norm(b.name) === nm) { pts += b.pts; bd = bd.concat([b.why + " " + (b.pts > 0 ? "+" : "") + b.pts]); } });
              row.pts = U.round2(pts); row.line = line; row.breakdown = bd;
            }
          }
          if (row.pts == null) row.pts = 0;
          if (proj != null) { row.proj = proj; projLoaded++; }
          const tr = U.trend(row.pts, proj, g ? g.fraction : 0, !!a.unit, sp, tcfg); row.trend = tr.t; row.expected = tr.expected == null ? null : U.round2(tr.expected);
          projTotal++;
          total += row.pts; return row;
        });
        // count total for athletes with no projection and unmatched too
        // minutes left: every lineup slot, including players hidden until kickoff and unseen picks.
        // Hidden rows still omit name, team, and game. The entrant total can include those games' remaining minutes.
        const hintGame = (hint) => {
          if (!hint) return null;
          const h = String(hint).toLowerCase().replace(/\s+/g, "");
          return games.find((g) => String(g.id) === String(hint) || String(g.short || "").toLowerCase().replace(/\s+/g, "") === h) || null;
        };
        const mins = [];
        en.athletes.forEach((a, ai) => {
          const row = ath[ai];
          if (!row.hidden) {
            if (row.minutesLeft != null) mins.push(row.minutesLeft);
            return;
          }
          let g = a.gameId ? gameById.get(a.gameId) : null;
          if (!g && a.gameHint) g = hintGame(a.gameHint);
          if (g && g.minutesLeft != null) mins.push(g.minutesLeft);
        });
        return { name: en.name, total: U.round2(total), incomplete, hiddenCount, athletes: ath, minutesLeft: mins.length ? mins.reduce((n, m) => n + m, 0) : hideRule ? 0 : null };
      });
      state.projections.total = projTotal; state.projections.loaded = projLoaded;
      out.forEach((e) => { e.rank = 1 + out.filter((o) => o.total > e.total).length; });
      const top = Math.max(...out.map((e) => e.total));
      out.forEach((e) => { e.gap = U.round2(top - e.total); });
      state.entrants = out; state.issues = issues;
      state.tookMs = nowMs() - t0;
      return state;
    }
    return { refresh, cache };
  };

  if (typeof module !== "undefined" && module.exports) module.exports = DK;
})(typeof window !== "undefined" ? window : globalThis);
