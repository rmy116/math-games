"use strict";

/* Wake / reload reconnection for Turk's Quiz Show.
   Run: NODE_PATH=/tmp/qsdeps/node_modules node --test quiz-show/reconnect.test.js
   (jsdom is required; `npm install --prefix /tmp/qsdeps jsdom@24`.) */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const ROOT = __dirname;
const SCRIPT = fs.readFileSync(path.join(ROOT, "quiz-show.js"), "utf8");
const HTML = fs.readFileSync(path.join(ROOT, "index.html"), "utf8").replace(/<script[\s\S]*?<\/script>/g, "");
const SESSION_MS = 3 * 60 * 60 * 1000;
const CODE_HOLDS = [5000, 5000, 5000, 10000, 10000, 30000];

function installClock(window) {
  const clock = { t: 1_700_000_000_000, timers: [], n: 1 };
  const add = (fn, ms, interval) => {
    const id = clock.n++;
    clock.timers.push({ id, fn, at: clock.t + Math.max(0, Number(ms) || 0), interval, ms: Number(ms) || 0 });
    return id;
  };
  window.setTimeout = (fn, ms) => add(fn, ms, false);
  window.setInterval = (fn, ms) => add(fn, ms, true);
  const clear = (id) => { clock.timers = clock.timers.filter((t) => t.id !== id); };
  window.clearTimeout = clear;
  window.clearInterval = clear;
  window.Date.now = () => clock.t;
  clock.advance = (ms) => {
    const end = clock.t + ms;
    let guard = 0;
    while (guard++ < 200000) {
      let next = null;
      for (const t of clock.timers) if (t.at <= end && (!next || t.at < next.at || (t.at === next.at && t.id < next.id))) next = t;
      if (!next) break;
      clock.t = next.at;
      if (next.interval) next.at += next.ms;
      else clock.timers = clock.timers.filter((t) => t !== next);
      next.fn();
    }
    if (guard >= 200000) throw new Error("timer loop");
    clock.t = end;
  };
  return clock;
}

async function boot(seed) {
  const dom = new JSDOM(HTML, {
    url: "https://example.com/quiz-show/index.html",
    runScripts: "dangerously",
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const clock = installClock(window);
  let online = true;
  let vis = "visible";
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
  Object.defineProperty(window.document, "visibilityState", { configurable: true, get: () => vis });
  window.HTMLMediaElement.prototype.play = () => Promise.resolve();
  window.HTMLMediaElement.prototype.pause = () => {};
  window.fetch = () => Promise.reject(new Error("no network in test"));

  class FakeConn {
    constructor(id, opts) {
      this.peer = id;
      this.metadata = opts && opts.metadata;
      this.reliable = !!(opts && opts.reliable);
      this.open = false;
      this.closed = false;
      this.sent = [];
      this.throwOnSend = false;
      this._h = {};
      this.peerConnection = { iceConnectionState: "new", connectionState: "new" };
    }
    on(ev, fn) { (this._h[ev] ||= []).push(fn); }
    emit(ev, arg) { for (const fn of [...(this._h[ev] || [])]) fn(arg); }
    send(msg) {
      if (this.throwOnSend) throw new Error("send failed");
      if (!this.open) throw new Error("not open");
      this.sent.push(msg);
    }
    close() { this.closed = true; this.open = false; this.emit("close"); }
  }
  class FakePeer {
    static all = [];
    static times = [];
    constructor(id) {
      this.id = id;
      this.destroyed = false;
      this.disconnected = false;
      this.open = false;
      this.reconnects = 0;
      this._h = {};
      this.conns = [];
      FakePeer.all.push(this);
      FakePeer.times.push(clock.t);
    }
    on(ev, fn) { (this._h[ev] ||= []).push(fn); }
    emit(ev, arg) { for (const fn of [...(this._h[ev] || [])]) fn(arg); }
    connect(id, opts) { const c = new FakeConn(id, opts); this.conns.push(c); return c; }
    reconnect() { this.reconnects += 1; FakePeer.times.push(clock.t); }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.open = false;
      this.disconnected = true;
      this.emit("disconnected");
    }
  }
  window.Peer = FakePeer;
  let api = null;
  window.__WHATIS_TEST__ = (x) => { api = x; };
  if (seed) {
    for (const [k, v] of Object.entries(seed)) window.localStorage.setItem(k, JSON.stringify(v));
  }
  const el = window.document.createElement("script");
  el.textContent = SCRIPT;
  window.document.body.appendChild(el);
  for (let i = 0; i < 8; i++) await Promise.resolve();
  if (!api) throw new Error("quiz-show.js did not report a test hook");

  const document = window.document;
  const hide = () => { vis = "hidden"; document.dispatchEvent(new window.Event("visibilitychange")); };
  const show = () => { vis = "visible"; document.dispatchEvent(new window.Event("visibilitychange")); };
  const button = (text) => [...document.querySelectorAll("button")].find((b) => b.textContent === text);
  return { window, document, clock, api, FakePeer, hide, show, button, setOnline: (v) => { online = v; } };
}

function pings(conn) { return conn.sent.filter((m) => m && m.t === "ping"); }

function linkUp(env) {
  const peer = env.FakePeer.all.at(-1);
  peer.open = true;
  peer.disconnected = false;
  peer.emit("open");
  const conn = env.api.S.hostConn;
  conn.open = true;
  conn.emit("open");
  return { peer, conn };
}

test("cache bust is 20261224b", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.match(html, /quiz-show\.css\?v=20261224b/);
  assert.match(html, /quiz-show\.js\?v=20261224b/);
  assert.equal(html.includes("20261224a"), false);
});

test("fresh host and buzzer sessions rejoin on load; a stale one does not", async () => {
  const fresh = await boot({
    "turks-quiz-show:session": { code: "abcd", role: "player", ts: 1_700_000_000_000 - 1000 },
    "turks-quiz-show:cid": "cid-keep",
    "turks-quiz-show:myplayer": 2,
  });
  assert.equal(fresh.api.S.role, "player");
  assert.equal(fresh.api.S.myPlayer, 2);
  assert.equal(fresh.api.CID, "cid-keep");
  assert.equal(fresh.document.getElementById("setup").hidden, true);
  assert.equal(fresh.document.getElementById("host").hidden, false);
  assert.equal(fresh.document.body.dataset.view, "host");
  assert.ok(fresh.button("Leave"), "Leave stays on the buzzer");
  const peer = fresh.FakePeer.all[0];
  assert.match(peer.id, /^turks-quiz-show-p-[a-z0-9]{16}$/);
  const { conn } = linkUp(fresh);
  assert.equal(conn.metadata.cid, "cid-keep");
  assert.equal(conn.metadata.role, "player");
  assert.ok(conn.sent.some((m) => m.t === "claim" && m.player === 2));
  fresh.button("Leave").click();
  assert.equal(fresh.api.S.role, null);
  assert.equal(fresh.document.getElementById("setup").hidden, false);
  assert.equal(fresh.window.localStorage.getItem("turks-quiz-show:session"), null);

  const host = await boot({
    "turks-quiz-show:session": { code: "WXYZ", role: "host", ts: 1_700_000_000_000 - 60 * 1000 },
  });
  assert.equal(host.api.S.role, "host");
  assert.equal(host.api.S.remote.code, "WXYZ");
  assert.equal(host.document.getElementById("setup").hidden, true);
  assert.ok([...host.document.querySelectorAll("button")].some((b) => b.textContent.includes("Menu")));

  const stale = await boot({
    "turks-quiz-show:session": { code: "ABCD", role: "player", ts: 1_700_000_000_000 - SESSION_MS - 1 },
  });
  assert.equal(stale.api.S.role, null);
  assert.equal(stale.FakePeer.all.length, 0);
  assert.equal(stale.document.getElementById("setup").hidden, false);
  assert.equal(stale.window.localStorage.getItem("turks-quiz-show:session"), null);

  const gone = await boot({});
  assert.equal(gone.api.S.role, null);
  assert.equal(gone.FakePeer.all.length, 0);
});

test("an explicit leave clears the saved session", async () => {
  const env = await boot({});
  env.api.startRemote("QRST", "host");
  assert.equal(JSON.parse(env.window.localStorage.getItem("turks-quiz-show:session")).code, "QRST");
  env.api.leaveGame(false);
  assert.equal(env.window.localStorage.getItem("turks-quiz-show:session"), null);
  assert.equal(env.document.body.dataset.view, "setup");
});

test("wake pings a live link, even after 7s, and does not touch PeerJS", async () => {
  const env = await boot({});
  env.api.startRemote("ABCD", "player");
  const { peer, conn } = linkUp(env);
  env.api.S.lastTV = env.clock.t - 20000;
  peer.disconnected = true;
  const before = pings(conn).length;
  const made = env.FakePeer.all.length;
  env.api.onPageWake(false);
  assert.equal(pings(conn).length, before + 1);
  assert.equal(peer.reconnects, 0);
  assert.equal(peer.destroyed, false);
  assert.equal(env.FakePeer.all.length, made);
  const mark = env.api.S.lastTV;
  conn.emit("data", { t: "pong", t0: pings(conn).at(-1).t0, tv: env.clock.t });
  assert.notEqual(env.api.S.lastTV, mark);
  env.clock.advance(2000);
  assert.equal(env.FakePeer.all.length, made);
  assert.equal(peer.destroyed, false);
  assert.equal(peer.reconnects, 0);
});

test("no pong within 1.5s rejoins; a send failure rejoins immediately", async () => {
  const env = await boot({});
  env.api.startRemote("ABCD", "host");
  const { peer, conn } = linkUp(env);
  env.api.S.lastTV = env.clock.t - 20000;
  env.api.onPageWake(false);
  env.clock.advance(1499);
  assert.equal(peer.destroyed, false);
  assert.equal(env.FakePeer.all.length, 1);
  env.clock.advance(1);
  assert.equal(peer.destroyed, true);
  assert.equal(env.FakePeer.all.length, 2);
  assert.equal(peer.reconnects, 0);

  const env2 = await boot({});
  env2.api.startRemote("ABCD", "host");
  const up = linkUp(env2);
  up.conn.throwOnSend = true;
  env2.api.onPageWake(false);
  assert.equal(up.peer.destroyed, true);
  assert.equal(env2.FakePeer.all.length, 2);
  assert.equal(up.peer.reconnects, 0);
});

test("the heartbeat does not kill a link during the wake probe", async () => {
  const env = await boot({});
  env.api.startRemote("ABCD", "player");
  const { peer, conn } = linkUp(env);
  env.clock.advance(1600);
  env.api.S.lastTV = env.clock.t;
  env.api.S.lastTV = env.clock.t - 20000;
  const made = env.FakePeer.all.length;
  env.api.onPageWake(false);
  env.clock.advance(500);                 // crosses the 2s heartbeat while the probe is open
  assert.equal(peer.destroyed, false);
  assert.equal(env.FakePeer.all.length, made);
  assert.equal(conn.open, true);
});

test("background return skips the young guard and waits for Wi-Fi; a fresh dial does not", async () => {
  const stay = await boot({});
  stay.api.startRemote("ABCD", "host");
  stay.FakePeer.all[0].open = true;
  stay.FakePeer.all[0].emit("open");
  stay.api.onPageWake(false);
  stay.clock.advance(5000);
  assert.equal(stay.FakePeer.all.length, 1, "a handshake that just started is left alone");

  const back = await boot({});
  back.api.startRemote("ABCD", "host");
  back.FakePeer.all[0].open = true;
  back.FakePeer.all[0].emit("open");
  back.hide();
  back.clock.advance(30);
  back.show();
  back.clock.advance(399);
  assert.equal(back.FakePeer.all.length, 1);
  back.clock.advance(1);
  assert.equal(back.FakePeer.all.length, 2, "returning from background dials after the Wi-Fi settle");

  const offline = await boot({});
  offline.api.startRemote("ABCD", "host");
  offline.FakePeer.all[0].open = true;
  offline.FakePeer.all[0].emit("open");
  offline.setOnline(false);
  offline.hide();
  offline.show();
  offline.clock.advance(1000);
  assert.equal(offline.FakePeer.all.length, 1, "offline: do not dial PeerJS yet");
  offline.setOnline(true);
  offline.clock.advance(200);
  assert.equal(offline.FakePeer.all.length, 2);
});

test("a force pageshow is not swallowed by the visibility wake just before it", async () => {
  const env = await boot({});
  env.api.startRemote("ABCD", "player");
  const { conn } = linkUp(env);
  const n = pings(conn).length;
  env.api.onPageWake(false);
  env.api.onPageWake(true);
  assert.equal(pings(conn).length, n + 2);
  const env2 = await boot({});
  env2.api.startRemote("ABCD", "player");
  const up = linkUp(env2);
  const n2 = pings(up.conn).length;
  env2.api.onPageWake(true);
  env2.api.onPageWake(false);
  assert.equal(pings(up.conn).length, n2 + 1, "a following non-force wake is still debounced");
});

test("a broken link is replaced; an open one is never peer.reconnect()", async () => {
  const env = await boot({});
  env.api.startRemote("ABCD", "host");
  const { peer, conn } = linkUp(env);
  conn.peerConnection.iceConnectionState = "failed";
  env.api.onPageWake(false);
  assert.equal(peer.destroyed, true);
  assert.equal(peer.reconnects, 0);
  assert.equal(env.FakePeer.all.length, 2);
});

test("real unlock resets TV-find backoff at most every 12s and never a signaling backoff", async () => {
  const quick = await boot({});
  quick.api.S.role = "host";
  quick.api.S.remote = { code: "ABCD", role: "host", known: true };
  quick.api.S.retry = 8;
  quick.api.S.svcFails = 5;
  quick.api.S.svcWait = false;
  quick.api.S.retryTimer = quick.window.setTimeout(() => {}, 30000);
  quick.hide();
  quick.clock.advance(1000);
  quick.show();
  assert.equal(quick.api.S.retry, 8, "hidden for under 2s does not reset");
  assert.equal(quick.FakePeer.all.length, 0);

  quick.hide();
  quick.clock.advance(2000);
  quick.show();
  assert.equal(quick.api.S.retry, 0);
  assert.equal(quick.api.S.svcFails, 5, "svcFails is not cleared with the TV-find counter");
  quick.clock.advance(999);
  assert.equal(quick.FakePeer.all.length, 0);
  quick.clock.advance(1);
  assert.equal(quick.FakePeer.all.length, 1, "the long wait is pulled forward once");

  quick.api.S.retry = 4;
  quick.hide();
  quick.clock.advance(2000);
  quick.show();
  assert.equal(quick.api.S.retry, 4, "a second unlock inside 12s does not reset again");

  const svc = await boot({});
  svc.api.startRemote("ABCD", "player");
  let peer = svc.FakePeer.all[0];
  peer.open = true;
  peer.emit("open");
  peer.emit("disconnected");
  assert.equal(svc.api.S.svcWait, true);
  assert.equal(svc.api.S.svcFails, 1);
  svc.clock.advance(2000);                     // the scheduled 2s retry, not a wake
  peer = svc.FakePeer.all.at(-1);
  peer.open = true;
  peer.emit("open");
  peer.emit("disconnected");                   // now a 4s signaling wait, svcFails === 2
  assert.equal(svc.api.S.svcFails, 2);
  assert.equal(svc.api.S.svcWait, true);
  const made = svc.FakePeer.all.length;
  const fails = svc.api.S.svcFails;
  svc.hide();
  svc.clock.advance(2100);
  svc.show();
  assert.equal(svc.api.S.svcFails, fails, "wake during a signaling outage keeps svcFails");
  assert.equal(svc.api.S.retry, 0, "the TV-find counter can still reset");
  assert.equal(svc.FakePeer.all.length, made);
  svc.clock.advance(1899);
  assert.equal(svc.FakePeer.all.length, made, "wake must not dial over the signaling wait");
  svc.clock.advance(1);
  assert.equal(svc.FakePeer.all.length, made + 1);
  const gap = svc.FakePeer.times.at(-1) - svc.FakePeer.times.at(-2);
  assert.ok(gap >= 4000, `signaling retry gap ${gap}ms`);
});

test("svcFails cools off after the peer has stayed open 30s without a disconnected event", async () => {
  const env = await boot({});
  env.api.startRemote("ABCD", "host");
  const { peer } = linkUp(env);
  env.api.S.svcFails = 4;
  env.api.S.svcOpenedAt = env.clock.t - 31000;
  env.api.S.svcWait = false;
  peer.open = true;
  peer.disconnected = false;
  env.clock.advance(2000);
  assert.equal(env.api.S.svcFails, 0);

  env.api.S.svcFails = 4;
  env.api.S.svcWait = true;
  env.api.S.svcOpenedAt = env.clock.t - 60000;
  peer.disconnected = true;
  peer.open = false;
  env.clock.advance(2000);
  assert.equal(env.api.S.svcFails, 4);
});

test("signaling retries stay on the 2–60s clock while the phone is unlocked repeatedly", async () => {
  const env = await boot({});
  env.api.startRemote("ABCD", "host");
  let peer = env.FakePeer.all.at(-1);
  peer.open = true;
  peer.emit("open");
  peer.emit("disconnected");
  const waits = [2000, 4000, 8000];
  for (const wait of waits) {
    const n = env.FakePeer.all.length;
    const started = env.FakePeer.times.at(-1);
    env.clock.advance(Math.floor(wait / 2));
    for (let i = 0; i < 5; i++) {
      env.hide();
      env.clock.advance(10);
      env.show();
    }
    assert.equal(env.FakePeer.all.length, n, "unlock flaps must not place another PeerJS call");
    env.clock.advance(wait);
    assert.equal(env.FakePeer.all.length, n + 1);
    const gap = env.FakePeer.times.at(-1) - started;
    assert.ok(gap >= wait, `gap ${gap} < ${wait}`);
    peer = env.FakePeer.all.at(-1);
    peer.open = true;
    peer.emit("open");
    peer.emit("disconnected");
  }
  assert.equal(env.api.S.svcFails >= 3, true);
});

test("TV phone recovers signaling on backoff, releases its code on pagehide, and holds unavailable-id ~65s", async () => {
  const env = await boot({});
  env.api.S.role = "tv";
  env.api.S.code = "TVOK";
  env.api.startPeerTV();
  const peer = env.FakePeer.all.at(-1);
  assert.equal(peer.id, "turks-quiz-show-TVOK");
  peer.emit("open");
  peer.open = true;

  peer.emit("error", { type: "network" });
  env.clock.advance(3000);
  assert.equal(peer.reconnects, 0, "network is followed by disconnected; no second clock");
  peer.disconnected = true;
  peer.emit("disconnected");
  env.clock.advance(1999);
  assert.equal(peer.reconnects, 0);
  env.api.onPageWake(false);
  env.api.onPageWake(true);
  assert.equal(peer.reconnects, 0, "wake must not reconnect outside the backoff");
  env.clock.advance(1);
  assert.equal(peer.reconnects, 1);

  for (let i = 0; i < 8; i++) peer.emit("error", { type: i % 2 ? "server-error" : "socket-closed" });
  env.clock.advance(3999);
  assert.equal(peer.reconnects, 1);
  env.clock.advance(1);
  assert.equal(peer.reconnects, 2);

  peer.emit("error", { type: "socket-error" });
  env.clock.advance(7999);
  assert.equal(peer.reconnects, 2);
  env.clock.advance(1);
  assert.equal(peer.reconnects, 3);

  const made = env.FakePeer.all.length;
  env.window.dispatchEvent(new env.window.Event("pagehide"));
  assert.equal(peer.destroyed, true);
  assert.equal(env.api.S.peer, null);
  assert.equal(env.FakePeer.all.length, made, "pagehide releases the id and does not dial");

  const held = await boot({});
  held.api.S.role = "tv";
  held.api.S.code = "ABCD";
  held.api.LS.set("turks-quiz-show:code", "ABCD");
  held.api.startPeerTV();
  let cur = held.FakePeer.all.at(-1);
  for (const wait of CODE_HOLDS) {
    const n = held.FakePeer.all.length;
    cur.emit("error", { type: "unavailable-id" });
    assert.equal(held.api.S.code, "ABCD");
    held.clock.advance(wait - 1);
    assert.equal(held.FakePeer.all.length, n);
    held.clock.advance(1);
    assert.equal(held.FakePeer.all.length, n + 1);
    cur = held.FakePeer.all.at(-1);
    assert.equal(cur.id, "turks-quiz-show-ABCD");
  }
  const span = held.FakePeer.times.at(-1) - held.FakePeer.times[0];
  assert.equal(span, CODE_HOLDS.reduce((a, b) => a + b, 0));
  cur.emit("error", { type: "unavailable-id" });
  assert.notEqual(held.api.S.code, "ABCD");
  assert.match(held.api.S.code, /^[A-Z]{4}$/);
  assert.equal(held.FakePeer.all.at(-1).id, "turks-quiz-show-" + held.api.S.code);
});

test("a TV wake does not cancel an unavailable-id hold or a destroyed signaling backoff", async () => {
  const held = await boot({});
  held.api.S.role = "tv";
  held.api.S.code = "ABCD";
  held.api.startPeerTV();
  const waiting = held.FakePeer.all.at(-1);
  waiting.emit("error", { type: "unavailable-id" });
  assert.equal(held.api.S.peer, null);
  assert.ok(held.api.S.retryTimer);
  const duringHold = held.FakePeer.all.length;
  held.api.onPageWake(false);
  held.api.onPageWake(true);
  held.clock.advance(4999);
  assert.equal(held.FakePeer.all.length, duringHold, "wake must not dial during the code hold");
  held.window.dispatchEvent(new held.window.Event("pagehide"));
  assert.equal(held.api.S.retryTimer, null, "leaving the page clears the hold so a restore can dial");
  const afterHide = held.FakePeer.all.length;
  held.api.onPageWake(false);
  assert.equal(held.FakePeer.all.length, afterHide + 1);

  const down = await boot({});
  down.api.S.role = "tv";
  down.api.S.code = "DOWN";
  down.api.startPeerTV();
  const peer = down.FakePeer.all.at(-1);
  peer.emit("error", { type: "server-error" });   // pre-open: backoff arms, then PeerJS destroy()
  peer.destroy();
  assert.equal(peer.destroyed, true);
  assert.ok(down.api.S.retryTimer);
  const made = down.FakePeer.all.length;
  down.api.onPageWake(false);
  down.clock.advance(1999);
  assert.equal(down.FakePeer.all.length, made, "wake must not replace a destroyed socket before the backoff");
  assert.equal(peer.reconnects, 0);
  down.clock.advance(1);
  assert.equal(down.FakePeer.all.length, made + 1);
});

test("remote signaling errors wait 2s and leave an open TV link up", async () => {
  const up = await boot({});
  up.api.startRemote("ABCD", "host");
  const live = linkUp(up);
  const made = up.FakePeer.all.length;
  live.peer.emit("error", { type: "server-error" });
  live.peer.emit("error", { type: "socket-error" });
  up.clock.advance(3000);
  assert.equal(live.peer.destroyed, false);
  assert.equal(live.conn.open, true);
  assert.equal(up.FakePeer.all.length, made);

  const env = await boot({});
  env.api.startRemote("ABCD", "host");
  const peer = env.FakePeer.all.at(-1);
  peer.open = true;
  peer.emit("open");
  const n = env.FakePeer.all.length;
  peer.emit("error", { type: "socket-closed" });
  assert.equal(env.api.S.svcWait, true);
  env.clock.advance(1000);
  assert.equal(env.FakePeer.all.length, n, "not the 1s TV-find retry");
  env.clock.advance(999);
  assert.equal(env.FakePeer.all.length, n);
  env.clock.advance(1);
  assert.equal(env.FakePeer.all.length, n + 1);
  assert.ok(env.FakePeer.times.at(-1) - env.FakePeer.times.at(-2) >= 2000);
});

test("Reconnect stays on this screen, keeps the 12s handshake, and closes a half-open dial", async () => {
  const env = await boot({});
  env.api.startRemote("ABCD", "host");
  const play = { round: "end", scores: [3, 1, 4] };
  const game = { rounds: { first: null, second: null }, final: null };
  env.api.S.play = play;
  env.api.S.game = game;
  env.api.S.remote.known = true;
  env.api.S.retry = 9;
  const btn = env.button("Reconnect");
  assert.ok(btn);
  btn.click();
  assert.equal(env.api.S.play, play);
  assert.equal(env.api.S.game, game);
  assert.equal(env.api.S.role, "host");
  assert.equal(env.api.S.retry, 0);
  assert.equal(env.api.S.remote.known, true);
  assert.equal(env.document.getElementById("setup").hidden, true);
  assert.equal(env.document.getElementById("host").hidden, false);
  const peer = env.FakePeer.all.at(-1);
  peer.open = true;
  peer.emit("open");
  env.clock.advance(6000);
  assert.equal(peer.destroyed, false, "known game waits 12s, not 4s");
  env.clock.advance(9000);
  assert.equal(peer.destroyed, true);

  const player = await boot({ "turks-quiz-show:myplayer": 1 });
  player.api.startRemote("ABCD", "player");
  player.api.S.myPlayer = 1;
  player.api.S.sent = { keep: true };
  player.api.S.retry = 6;
  player.button("Reconnect").click();
  assert.equal(player.api.S.myPlayer, 1);
  assert.equal(player.api.S.sent.keep, true);
  assert.equal(player.api.S.role, "player");
  assert.equal(player.api.S.retry, 0);
  assert.equal(player.document.getElementById("setup").hidden, true);

  const dial = await boot({});
  dial.api.startRemote("ABCD", "host");
  const p = dial.FakePeer.all[0];
  p.open = true;
  p.emit("open");
  const first = dial.api.S.hostConn;
  assert.equal(first.closed, false);
  p.emit("open");
  assert.equal(first.closed, true);
  assert.notEqual(dial.api.S.hostConn, first);
  assert.equal(p.destroyed, false);
  assert.equal(p.reconnects, 0);
});
