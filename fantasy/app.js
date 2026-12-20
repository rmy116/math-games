/* Dashboard page logic: loads lineups.json (or state.json from the local updater), runs the engine, renders the board. */
(function () {
  "use strict";
  const DK = window.DKLive, params = new URLSearchParams(location.search);
  const LINEUPS = params.get("lineups") || "lineups.json";
  const SOURCE = params.get("source") || ""; // "" = browser fetches the feeds itself; "state.json" = read what updater.mjs wrote
  if (params.get("tv") === "1") document.body.classList.add("tv");
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const SC = { 1: 1.5, 2: 1.5, 3: 1.25, 4: 1.1, 5: 1 }, HS = { 1: 1.2, 2: 1.2, 3: 1.12, 4: 1.04, 5: 1 };
  const f2 = (x) => (x == null ? "—" : (Math.round(x * 100) / 100).toFixed(2));
  const fT = (x) => (Math.round(x * 100) / 100).toFixed(2);
  const suf = (r) => ({ 1: "ST", 2: "ND", 3: "RD" }[r] || "TH");
  const nm = (s, fz) => { const z = fz ? '<span class="fz">≈</span>' : ""; if (/ D\/ST$/.test(s)) return '<span class="f">D/ST</span><span class="l">' + esc(s.slice(0, -5)) + "</span>"; const i = s.lastIndexOf(" "); return i < 0 ? '<span class="l">' + esc(s) + z + "</span>" : '<span class="f">' + esc(s.slice(0, i)) + '</span> <span class="l">' + esc(s.slice(i + 1)) + z + "</span>"; };
  const ICON = { hot: '<svg viewBox="0 0 24 24"><use href="#flame"/></svg>', cold: '<svg viewBox="0 0 24 24"><use href="#snow"/></svg>' };

  // ---- sample (only shown with ?demo=1; always labelled SAMPLE) ----
  function demoState() {
    const S = [["Sample Sam", [["QB", "Quincy Sample", 24.3, 18], ["RB", "Rusty Example", 14.1, 13.5], ["RB", "Ronnie Mockup", 6.2, 11], ["WR", "Wally Demo", 19.4, 12], ["WR", "Wendell Faux", 9.8, 10.2], ["WR", "Willa Samples", 15, 11.4], ["TE", "Tommy Testcase", 3.1, 8], ["FLEX", "Fitz Dummy", 12.6, 11.8], ["DST", "Sample City D/ST", 9, 7]]],
      ["Demo Dana", [["QB", "Quentin Mockwell", 16.8, 17.5], ["RB", "Rocco Fakely", 22.7, 14], ["RB", "Rex Notreal", 10.4, 11.2], ["WR", "Wyatt Sampler", 5.6, 12.5], ["WR", "Walker Testman", 13.3, 11], ["WR", "Wes Pretend", 18.2, 13], ["TE", "Teddy Dummy", 9.4, 8.6], ["FLEX", "Flynn Faux", 7.7, 10.5], ["DST", "Demo Town D/ST", 4, 7]]],
      ["Test Terry", [["QB", "Quill Samples", 20.1, 19], ["RB", "Rudy Holder", 8.9, 12.4], ["RB", "Reggie Mockup", 13.8, 10], ["WR", "Waylon Example", 11.5, 11.9], ["WR", "Wilder Demo", 4.3, 10.8], ["WR", "Wally Notreal", 12.2, 12], ["TE", "Tate Faux", 6.8, 7.5], ["FLEX", "Franky Test", 10, 9.9], ["DST", "Test Bay D/ST", 11, 7]]]];
    const ents = S.map(([name, l]) => ({ name, total: l.reduce((s, a) => s + a[2], 0), athletes: l.map((a) => ({ slot: a[0], name: a[1], input: a[1], pts: a[2], proj: a[3], status: "matched", trend: a[2] >= a[3] * 1.25 && a[2] - a[3] >= 3 ? "hot" : a[2] <= a[3] * 0.75 && a[3] - a[2] >= 3 ? "cold" : "", gameState: "in" })) }));
    const top = Math.max(...ents.map((e) => e.total)); ents.forEach((e) => { e.rank = 1 + ents.filter((o) => o.total > e.total).length; e.gap = top - e.total; });
    return { mode: "sample", sportLabel: "NFL Classic", entrants: ents, games: [], issues: [], errors: [], warnings: [], projections: { loaded: 27, total: 27 }, anyLive: true, generatedAt: new Date().toISOString(), nextRefreshSec: 3600 };
  }

  // ---- data loading ----
  // Default: the browser calls ESPN itself (CORS is open). updater.mjs is optional and only used
  // when this folder is served by it (/feed/ping answers "ok") or when ?source= / ?feed=local is set.
  // GitHub Pages cannot run updater.mjs, so a failed ESPN fetch must surface on the board.
  let LOCAL_FEED = params.get("feed") === "local"; // "?feed=direct" forces the browser to call ESPN itself
  let probed = params.get("feed") === "direct" || LOCAL_FEED;
  async function probeLocalFeed() { if (probed) return; probed = true; try { const r = await fetch("/feed/ping", { cache: "no-store" }); LOCAL_FEED = r.ok && (await r.text()) === "ok"; } catch (_) {} }
  const localUrl = (u) => u.replace("https://site.api.espn.com/", "/feed/espn/").replace("https://api-web.nhle.com/", "/feed/nhl/");
  async function fetchJsonUrl(u) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const r = await fetch(LOCAL_FEED ? localUrl(u) : u, { cache: "no-store", signal: ctrl.signal });
      if (!r.ok) throw new Error("HTTP " + r.status + " from " + u.replace(/\?.*/, ""));
      return r.json();
    } catch (e) {
      if (e && e.name === "AbortError") throw new Error("Timed out");
      throw e;
    } finally { clearTimeout(timer); }
  }
  const engine = DK.createEngine({ fetchJson: fetchJsonUrl });
  async function getJson(u) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const r = await fetch(u + (u.indexOf("?") < 0 ? "?" : "&") + "t=" + Date.now(), { cache: "no-store", signal: ctrl.signal });
      if (!r.ok) throw new Error(u + " → HTTP " + r.status);
      return r.json();
    } catch (e) {
      if (e && e.name === "AbortError") throw new Error(u + " timed out");
      throw e;
    } finally { clearTimeout(timer); }
  }
  // Network failures otherwise mention the local updater, which GitHub Pages cannot run.
  function plainFeedError(st) {
    if (!st || !st.errors) return st;
    st.errors = st.errors.map((e) => (/Could not load the schedule/.test(e) && /Failed to fetch|NetworkError|Load failed|Timed out/i.test(e))
      ? "Can't reach ESPN for live scores. This page retries automatically."
      : e);
    return st;
  }
  async function load() {
    if (params.get("demo") === "1") return demoState();
    if (SOURCE) { try { return await getJson(SOURCE); } catch (e) { return fail("Cannot read " + SOURCE + " (" + e.message + "). Is updater.mjs running?"); } }
    let cfg; await probeLocalFeed();
    try { cfg = await getJson(LINEUPS); }
    catch (e) { return fail("Cannot read " + LINEUPS + " (" + e.message + "). It has to be served from the same folder as this page."); }
    if (cfg.feed === "local" || String(cfg.sport).toLowerCase() === "nhl") LOCAL_FEED = true; // NHL feed has no CORS header
    let st = await engine.refresh(cfg);
    if (st.errors.length && st.errors[0].indexOf("Could not load the schedule") === 0) { // maybe CORS (NHL): fall back to updater's state.json if it is fresh
      try { const s2 = await getJson("state.json"); if (Date.now() - Date.parse(s2.generatedAt) < 90000) { s2.warnings = (s2.warnings || []).concat(["Browser can't reach the feed directly; using state.json from the local updater."]); return s2; } } catch (_) {}
    }
    return plainFeedError(st);
  }
  function fail(msg) { return { mode: "error", entrants: [], games: [], issues: [], errors: [msg], warnings: [], projections: { loaded: 0, total: 0 }, generatedAt: new Date().toISOString(), nextRefreshSec: 15 }; }

  // ---- rendering ----
  function render(st) {
    const mode = st.mode, ents = (st.entrants || []).slice(0, 5), n = Math.max(1, ents.length);
    if (st.sortColumns) ents.sort((x, y) => x.rank - y.rank);
    const badge = $("badge"), sub = $("sub");
    const live = mode === "live" || mode === "test";
    badge.className = "badge " + (mode === "sample" ? "" : mode === "test" ? "test" : mode === "live" ? "live" : "wait");
    badge.textContent = mode === "sample" ? "Sample data" : mode === "test" ? (st.testLabel || "Test data") : mode === "live" ? (st.anyLive ? "Live" : st.allFinal ? "Final" : "Upcoming") : mode === "error" ? "Problem" : "Waiting for lineups";
    if (mode === "live" && !(st.games || []).length && (st.errors || []).length) { badge.className = "badge wait"; badge.textContent = "Problem"; }
    sub.textContent = (st.sportLabel || "") + (mode === "sample" ? " · Preview" : "");
    // legend
    const pr = st.projections || { loaded: 0, total: 0 };
    $("legend").innerHTML = pr.loaded > 0
      ? '<span><svg viewBox="0 0 24 24"><use href="#flame"/></svg>Ahead of pace</span><span><svg viewBox="0 0 24 24"><use href="#snow"/></svg>Behind pace</span>' + (pr.loaded < pr.total ? '<span class="muted">projections for ' + pr.loaded + "/" + pr.total + "</span>" : "")
      : live || mode === "sample" ? '<span class="muted">Projections not loaded — flames &amp; snowflakes off</span>' : "";
    // notice bar
    const msgs = []; let isErr = false;
    (st.errors || []).forEach((e) => { msgs.push("<b>FEED ERROR</b> " + esc(e)); isErr = true; });
    (st.issues || []).filter((i) => i.type === "unmatched").forEach((i) => msgs.push("<b>NOT FOUND</b> " + esc(i.entrant) + ": “" + esc(i.input) + "” (" + esc(i.slot) + ") — " + esc(i.note || "")));
    const feedDown = (st.errors || []).some((e) => /reach ESPN|load the schedule/.test(e));
    const hu = (st.issues || []).filter((i) => i.type === "hidden-unmatched");
    if (hu.length && !feedDown) msgs.push("<b>CHECK LINEUP</b> " + hu.slice(0, 3).map((i) => esc(i.entrant) + " slot " + i.n + " (" + esc(i.slot) + ")").join(", ") + (hu.length > 3 ? " +" + (hu.length - 3) + " more" : "") + " can’t be matched to a game — kept hidden");
    (st.issues || []).filter((i) => i.type === "fuzzy").forEach((i) => msgs.push("<b>CHECK</b> " + esc(i.entrant) + ": “" + esc(i.input) + "” read as " + esc(i.matched)));
    (st.warnings || []).forEach((w) => msgs.push(esc(w)));
    if ((st.entrants || []).length > 5) msgs.push("Only the first 5 of " + st.entrants.length + " entrants are shown.");
    const nb = $("notice"); nb.style.display = msgs.length ? "block" : "none"; nb.className = isErr ? "err" : ""; nb.innerHTML = msgs.slice(0, 3).join(" &nbsp;•&nbsp; ") + (msgs.length > 3 ? " &nbsp;•&nbsp; +" + (msgs.length - 3) + " more" : "");
    // body
    const board = $("board"), wait = $("waiting");
    if (!ents.length) {
      board.style.display = "none"; wait.style.display = "flex";
      const gl = (st.games || []).map((g) => '<div class="g ' + g.state + '">' + esc(g.short) + "<small>" + esc(g.state === "pre" ? fmtStart(g.start) : g.detail || g.state) + "</small></div>").join("");
      wait.innerHTML = mode === "error" ? "<h2>Can’t load</h2><p>" + esc((st.errors || [""])[0]) + "</p>" : "<h2>Waiting for lineups</h2><p>Paste the 2–5 entrants into <b>lineups.json</b> once the contest locks. This board picks them up on its next refresh — no reload needed.</p>" + (gl ? "<p>Games on the slate (" + esc(st.sportLabel) + "):</p><div class=\"games\">" + gl + "</div>" : "");
    } else {
      wait.style.display = "none"; board.style.display = "grid";
      const rows = Math.max(...ents.map((e) => e.athletes.length));
      board.style.gridTemplateColumns = "repeat(" + n + ",minmax(0,1fr))"; board.classList.toggle("wide", n <= 3); board.classList.toggle("noproj", !(pr.loaded > 0)); board.classList.toggle("tight", n >= 4);
      board.style.setProperty("--s", SC[n] * (rows > 9 ? 9 / rows : 1)); board.style.setProperty("--hs", HS[n]); board.style.setProperty("--rows", rows);
      board.innerHTML = ents.map((e) => {
        const r = e.rank;
        const body = e.athletes.map((a) => {
          if (a.hidden) return '<div class="row hid" title=""><div class="pos ' + esc(String(a.slot).replace(/[^A-Za-z]/g, "")) + '">' + esc(a.slot || "–") + '</div><div class="nm"><span class="hd"><svg viewBox="0 0 24 24"><use href="#lock"/></svg><span class="hdt"><span class="hd1">Hidden</span> <span class="hd2">until kickoff</span></span></span></div><div class="pts">—</div></div>';
          const bad = a.status === "unmatched", cls = bad ? "bad" : a.trend || (a.gameState === "pre" ? "pre" : "");
          const icon = bad ? '<div class="ic q">?</div>' : '<div class="ic">' + (ICON[a.trend] || "") + "</div>";
          return '<div class="row ' + cls + '" title="' + esc((a.line || a.note || "") + (a.proj != null ? " | proj " + f2(a.proj) : "")) + '"><div class="pos ' + esc(String(a.slot).replace(/[^A-Za-z]/g, "")) + '">' + esc(a.slot || "–") + '</div><div class="nm">' + nm(a.name, a.status === "fuzzy") + "</div>" + icon + '<div class="pts">' + (bad ? "—" : f2(a.pts)) + "</div></div>";
        }).join("");
        return '<section class="col' + (r === 1 ? " lead" : "") + '"><div class="ehead"><div class="rank">' + r + "<small>" + suf(r) + '</small></div><div class="einfo"><div class="ename">' + esc(e.name) + '</div><div class="erow"><div class="etotal' + (e.incomplete ? " inc" : "") + '"><b>' + fT(e.total) + "</b><i>" + (e.incomplete ? "INCOMPLETE" : "FPTS") + '</i>' + (e.minutesLeft == null ? "" : '<span class="emins">' + e.minutesLeft + " min left</span>") + '</div><div class="egap">' + (e.gap === 0 ? (ents.filter((o) => o.rank === 1).length > 1 ? "TIED" : "LEAD") : "−" + fT(e.gap)) + '</div></div></div></div><div class="lineup">' + body + "</div></section>";
      }).join("");
    }
    fitNames();
    // watermark + footer
    const wm = $("wm"); wm.style.display = mode === "sample" || mode === "test" ? "block" : "none"; wm.textContent = mode === "sample" ? "SAMPLE" : "TEST";
    const fl = $("fl");
    if (mode === "sample") fl.innerHTML = '<span class="warn">SAMPLE DATA – NOT A REAL CONTEST</span>';
    else if (mode === "test") fl.innerHTML = '<span class="warn">' + esc(st.testLabel || "TEST") + " — made-up entrant groupings, not a real contest</span>" + (st.hideUntilKickoff ? " · Picks hidden until kickoff" : "");
    else if (mode === "live") fl.textContent = (st.hideUntilKickoff ? "Picks hidden until kickoff · " : "") + (st.games || []).filter((g) => g.state === "in").length + " live · " + (st.games || []).filter((g) => g.state === "pre").length + " upcoming · " + (st.games || []).filter((g) => g.state === "post").length + " final — scores computed from public ESPN stats (approximation of DraftKings)";
    else fl.textContent = "";
    $("ctl").style.display = "none";
    const t = new Date(st.generatedAt);
    $("fr").textContent = "Updated " + t.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short" }) + (st.nextRefreshSec && st.nextRefreshSec < 600 ? " · every " + st.nextRefreshSec + "s" : "");
    window.__dkState = st; document.title = "Fantasy Dashboard – " + (mode === "live" ? "Live" : mode);
  }
  // shrink any name that doesn't fit its row (long hyphenated names in 5-column mode)
  function fitNames() {
    document.querySelectorAll(".nm").forEach((el) => { el.style.fontSize = ""; let px = parseFloat(getComputedStyle(el).fontSize), g = 0; while (el.scrollWidth > el.clientWidth + 1 && px > 15 && g++ < 14) { px -= 1.5; el.style.fontSize = px + "px"; } });
  }
  function fmtStart(s) { try { return new Date(s).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short" }); } catch (_) { return ""; } }

  // ---- loop ----
  let timer = null, busy = false;
  async function tick() {
    if (busy) return; busy = true; let next = 12;
    try { const st = await load(); render(st); next = st.nextRefreshSec || 12; window.__dkReady = true; }
    catch (e) { render(fail("Unexpected error: " + e.message)); next = 15; }
    busy = false; clearTimeout(timer); timer = setTimeout(tick, next * 1000);
  }
  function fit() { const s = Math.min(innerWidth / 1920, innerHeight / 1080); $("stage").style.transform = "scale(" + s + ") translate(-50%,-50%)"; }
  // The button stays hidden unless this page can really go full screen.
  // iPhone Safari (and every other iPhone browser, which uses the same engine)
  // has no Fullscreen API for a normal page: requestFullscreen is missing and
  // fullscreenEnabled is not true. Desktop browsers, Android, and iPad have it.
  function fsNode() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    try {
      const root = document.documentElement;
      const req = root.requestFullscreen || root.webkitRequestFullscreen;
      if (typeof req !== "function") return false;
      return document.fullscreenEnabled === true || document.webkitFullscreenEnabled === true;
    } catch (e) { return false; }
  }
  function syncFs() {
    const b = $("fsbtn"); if (!b) return;
    const on = !!fsNode();
    b.classList.toggle("on", on);
    b.textContent = on ? "Exit full screen" : "Full screen";
    b.setAttribute("aria-pressed", on ? "true" : "false");
  }
  // The status line stays fully readable. Shrink it slightly instead of letting the button cover it.
  function fitFooter() {
    const fl = $("fl");
    if (!fl || fl.clientWidth < 1) return;
    fl.style.fontSize = "";
    let px = parseFloat(getComputedStyle(fl).fontSize), n = 0;
    while (fl.scrollWidth > fl.clientWidth + 1 && px > 16 && n++ < 12) { px -= 1; fl.style.fontSize = px + "px"; }
  }
  function exitFs() {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (!exit) return;
    try {
      const pending = exit.call(document);
      if (pending && typeof pending.then === "function") pending.then(function () { syncFs(); fit(); }, function () { syncFs(); });
    } catch (e) {}
  }
  function initFs() {
    const b = $("fsbtn");
    if (!b || !fsSupported()) return;
    b.hidden = false;
    syncFs();
    b.addEventListener("click", function () {
      if (fsNode()) { exitFs(); return; }
      let pending;
      try {
        const root = document.documentElement;
        const req = root.requestFullscreen || root.webkitRequestFullscreen;
        pending = req && req.call(root);
      } catch (e) { pending = null; }
      if (pending && typeof pending.then === "function") pending.then(function () { syncFs(); fit(); }, function () { syncFs(); });
    });
    document.addEventListener("fullscreenchange", function () { syncFs(); fit(); });
    document.addEventListener("webkitfullscreenchange", function () { syncFs(); fit(); });
    document.addEventListener("keydown", function (e) {
      if ((e.key === "Escape" || e.keyCode === 27) && fsNode()) exitFs();
    });
    fitFooter();
  }
  // Screen Wake Lock. The choice is saved on this device. The "on" look is used
  // only while the browser is actually holding the lock. A lock is dropped when
  // the page is hidden, so it is requested again when the page is visible. If
  // the browser will only grant it from a tap, this button is that tap.
  const WAKE_KEY = "fantasy-keep-awake";
  let wakeSentinel = null, wakeWanted = false, wakeFailed = false, wakeGen = 0;
  function wakeSupported() {
    try {
      return window.isSecureContext === true && !!(navigator.wakeLock && typeof navigator.wakeLock.request === "function");
    } catch (e) { return false; }
  }
  function wakeHeld() { return !!(wakeSentinel && wakeSentinel.released !== true); }
  function readWakePref() {
    try { return localStorage.getItem(WAKE_KEY) === "on"; } catch (e) { return false; }
  }
  function writeWakePref(on) {
    try {
      if (on) localStorage.setItem(WAKE_KEY, "on");
      else localStorage.removeItem(WAKE_KEY);
    } catch (e) {}
  }
  function syncWake() {
    const b = $("wakebtn");
    if (!b) return;
    b.classList.remove("on", "wait");
    if (!wakeSupported()) {
      b.disabled = true;
      b.textContent = "Can't keep screen awake";
      b.setAttribute("aria-pressed", "false");
      b.title = "This browser can't keep the screen awake.";
      fitFooter();
      return;
    }
    b.disabled = false;
    if (!wakeWanted) {
      b.textContent = "Keep awake";
      b.setAttribute("aria-pressed", "false");
      b.title = "Keep the screen on while this dashboard is open.";
    } else if (wakeHeld()) {
      b.classList.add("on");
      b.textContent = "Awake on";
      b.setAttribute("aria-pressed", "true");
      b.title = "The screen stays on. Select to turn this off.";
    } else if (wakeFailed) {
      b.classList.add("wait");
      b.textContent = "Couldn't stay awake";
      b.setAttribute("aria-pressed", "true");
      b.title = "This browser refused to keep the screen awake. Select to turn the setting off.";
    } else {
      b.classList.add("wait");
      b.textContent = "Tap to stay awake";
      b.setAttribute("aria-pressed", "true");
      b.title = "Tap to let this browser keep the screen awake.";
    }
    fitFooter();
  }
  function releaseWake() {
    const s = wakeSentinel;
    wakeSentinel = null;
    wakeGen++;
    if (s && s.released !== true && typeof s.release === "function") {
      try {
        const pending = s.release();
        if (pending && typeof pending.then === "function") pending.then(function () {}, function () {});
      } catch (e) {}
    }
    syncWake();
  }
  function turnWakeOff() {
    wakeWanted = false;
    wakeFailed = false;
    writeWakePref(false);
    releaseWake();
  }
  function requestWake(fromClick) {
    if (!wakeWanted || !wakeSupported()) { syncWake(); return; }
    if (document.visibilityState === "hidden") { syncWake(); return; }
    if (wakeHeld()) { wakeFailed = false; syncWake(); return; }
    const gen = ++wakeGen;
    let pending;
    try { pending = navigator.wakeLock.request("screen"); }
    catch (err) { pending = Promise.reject(err); }
    Promise.resolve(pending).then(function (s) {
      if (gen !== wakeGen || !wakeWanted) {
        if (s && typeof s.release === "function") {
          try { const drop = s.release(); if (drop && typeof drop.then === "function") drop.then(function () {}, function () {}); } catch (e) {}
        }
        return;
      }
      wakeSentinel = s;
      wakeFailed = false;
      if (s && typeof s.addEventListener === "function") s.addEventListener("release", function () {
        if (wakeSentinel === s) wakeSentinel = null;
        syncWake();
      });
      syncWake();
    }, function () {
      if (gen !== wakeGen) return;
      wakeSentinel = null;
      // A refusal on the tap itself means the browser will not do it.
      // A refusal on load, or after the page was hidden, just needs that tap.
      wakeFailed = !!fromClick;
      syncWake();
    });
  }
  function initWake() {
    const b = $("wakebtn");
    if (!b) return;
    wakeWanted = wakeSupported() && readWakePref();
    b.addEventListener("click", function () {
      if (!wakeSupported()) return;
      if (wakeWanted && (wakeHeld() || wakeFailed)) { turnWakeOff(); return; }
      wakeWanted = true;
      wakeFailed = false;
      writeWakePref(true);
      requestWake(true);
    });
    document.addEventListener("visibilitychange", function () {
      if (!wakeWanted) { syncWake(); return; }
      if (document.visibilityState === "visible") requestWake(false);
      else syncWake();
    });
    // Back-forward cache restores the page without a fresh load, and the old lock is gone.
    window.addEventListener("pageshow", function (e) {
      if (e.persisted && wakeWanted) requestWake(false);
    });
    if (wakeWanted) requestWake(false);
    else syncWake();
  }
  function watchFooter() {
    fitFooter();
    const fl = $("fl");
    if (fl && window.MutationObserver) new MutationObserver(fitFooter).observe(fl, { childList: true, characterData: true, subtree: true });
  }
  addEventListener("resize", fit); fit(); initWake(); initFs(); watchFooter(); tick();
})();
