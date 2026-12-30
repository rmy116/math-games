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

async function boot(seed, opts) {
  opts = opts || {};
  const dom = new JSDOM(HTML, {
    url: opts.url || "https://example.com/quiz-show/index.html",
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

test("cache bust is 20261230b", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.match(html, /quiz-show\.css\?v=20261230b/);
  assert.match(html, /quiz-show\.js\?v=20261230b/);
  assert.equal(html.includes("20261230a"), false);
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

function jsQR() {
  const mod = require("jsqr");
  return mod.default || mod;
}

function rasterQr(matrix) {
  const decode = jsQR();
  const q = 4, scale = 4, n = matrix.length;
  const size = (n + q * 2) * scale;
  const data = new Uint8ClampedArray(size * size * 4);
  data.fill(255);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (matrix[y][x]) {
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
      const px = (x + q) * scale + dx, py = (y + q) * scale + dy;
      const i = (py * size + px) * 4;
      data[i] = data[i + 1] = data[i + 2] = 0;
      data[i + 3] = 255;
    }
  }
  const code = decode(data, size, size);
  return code && code.data;
}

function tinyGame() {
  const clue = { id: "c1", category: "Animals", question: "What is a dog?", answer: "A pet", points: 200, bonus: "N", media: "" };
  return {
    rounds: { first: { cats: [{ name: "Animals", clues: [clue] }] } },
    final: { category: "End", question: "What is done?", answer: "Finished", points: 0, bonus: "", media: "" },
  };
}

const RULES = { mode: "players", oneBuzzer: false, skin: "original", timer: 0, finalTimer: 30, buzzOpen: "host", buzzLock: 500 };

test("the TV QR code encodes the join link and a scan joins as a buzzer", async () => {
  const env = await boot({});
  const expectUrl = "https://example.com/quiz-show/index.html?code=WXYZ";
  env.api.S.role = "one";
  env.api.S.code = "WXYZ";
  env.api.S.game = tinyGame();
  env.api.S.play = { round: "first", scores: [0, 0, 0], used: [], bonus: [], cur: null, final: null };
  env.api.buildIndex();
  env.api.renderShow();
  assert.equal(env.api.joinUrl(), expectUrl);
  assert.ok(env.document.querySelector("#tvcode svg"));
  assert.equal(env.document.querySelector("#tvcode .qrhit span").textContent, "Enlarge");
  assert.equal(rasterQr(env.api.qrMatrix(expectUrl)), expectUrl);
  for (const text of ["A", "https://rmy116.github.io/math-games/quiz-show/?code=ABCD", "x".repeat(90), "y".repeat(140)]) {
    assert.equal(rasterQr(env.api.qrMatrix(text)), text);
  }
  env.document.querySelector("#tvcode .qrhit").click();
  assert.equal(env.document.getElementById("qrover").hidden, false);
  assert.equal(env.document.getElementById("qrbits").textContent, "WXYZ");
  assert.ok(env.document.querySelector("#qrbig svg"));
  env.document.querySelector("#qrover .qrcard").dispatchEvent(new env.window.MouseEvent("click", { bubbles: true }));
  assert.equal(env.document.getElementById("qrover").hidden, false);
  env.document.getElementById("qrclose").click();
  assert.equal(env.document.getElementById("qrover").hidden, true);
  env.document.querySelector("#tvcode .qrhit").click();
  env.document.getElementById("qrover").dispatchEvent(new env.window.MouseEvent("click", { bubbles: true }));
  assert.equal(env.document.getElementById("qrover").hidden, true);

  const scanned = await boot({}, { url: "https://example.com/quiz-show/index.html?code=abcd" });
  assert.equal(scanned.api.S.role, "player");
  assert.notEqual(scanned.api.S.role, "host");
  assert.equal(scanned.api.S.remote.code, "ABCD");
  assert.equal(scanned.document.querySelector("input.code").value, "ABCD");
  assert.equal(scanned.document.querySelector("details.join").open, true);
  scanned.api.leaveGame(false);
  assert.equal(scanned.api.S.role, null);
  assert.equal(scanned.document.querySelector("input.code").value, "ABCD");
  assert.equal(scanned.document.getElementById("setup").hidden, false);

  const sameHost = await boot({
    "turks-quiz-show:session": { code: "WXYZ", role: "host", ts: 1_700_000_000_000 - 1000 },
  }, { url: "https://example.com/quiz-show/index.html?code=WXYZ" });
  assert.equal(sameHost.api.S.role, "host");
  assert.equal(sameHost.api.S.remote.code, "WXYZ");

  const otherRoom = await boot({
    "turks-quiz-show:session": { code: "ABCD", role: "host", ts: 1_700_000_000_000 - 1000 },
  }, { url: "https://example.com/quiz-show/index.html?code=QRST" });
  assert.equal(otherRoom.api.S.role, "player");
  assert.equal(otherRoom.api.S.remote.code, "QRST");

  const plain = await boot({});
  assert.equal(plain.api.S.role, null);
  assert.equal(plain.api.urlRoomCode(), "");
  assert.equal(plain.FakePeer.all.length, 0);

  const bad = await boot({}, { url: "https://example.com/quiz-show/index.html?code=12" });
  assert.equal(bad.api.S.role, null);

  const typed = await boot({});
  typed.api.startRemote("MNOP", "host");
  assert.equal(typed.api.S.role, "host");
  assert.equal(typed.api.S.remote.code, "MNOP");
});

test("the host can lock one buzzer, and a new game clears the locks", async () => {
  const env = await boot({});
  const game = tinyGame();
  env.api.S.role = "one";
  env.api.S.code = "WXYZ";
  env.api.S.sawBuzzer = true;
  env.api.S.settings.buzzOpen = "host";
  env.api.S.settings.timer = 0;
  env.api.S.settings.lockout = true;
  env.api.S.game = game;
  env.api.buildIndex();
  env.api.S.play = { round: "first", scores: [0, 0, 0], used: [], bonus: [], cur: null, final: null, lockedOut: [] };
  env.api.S.conns = [0, 1, 2].map((i) => ({
    open: true, whatisRole: "player", whatisPlayer: i, sent: [], send(m) { this.sent.push(JSON.parse(JSON.stringify(m))); },
  }));
  env.api.apply({ type: "pick", id: "c1" });
  env.api.apply({ type: "openBuzz" });
  env.api.apply({ type: "buzz", player: 0, at: env.clock.t });
  env.api.apply({ type: "lockout", player: 0, on: true });
  env.clock.advance(300);
  assert.equal(env.api.S.play.cur.buzz.winner, null);
  assert.equal(env.api.S.play.cur.buzz.open, true);
  assert.deepEqual(env.api.S.play.scores, [0, 0, 0]);
  const state = env.api.S.conns[0].sent.filter((m) => m.t === "state").at(-1);
  assert.deepEqual(state.play.lockedOut, [0]);
  env.api.apply({ type: "buzz", player: 0, at: env.clock.t });
  env.api.apply({ type: "buzz", player: 1, at: env.clock.t });
  env.clock.advance(300);
  assert.equal(env.api.S.play.cur.buzz.winner, 1);
  env.api.apply({ type: "judge", player: 1, right: false });
  assert.equal(env.api.S.play.scores[1], -200);
  assert.equal(env.api.S.play.cur.buzz.open, true);
  env.api.apply({ type: "buzz", player: 0, at: env.clock.t });
  env.clock.advance(300);
  assert.equal(env.api.S.play.cur.buzz.winner, null);
  env.api.apply({ type: "buzz", player: 2, at: env.clock.t });
  env.clock.advance(300);
  assert.equal(env.api.S.play.cur.buzz.winner, 2);

  env.api.renderShow();
  const lockBtn = env.document.querySelector('#controls [data-player="0"]');
  assert.equal(lockBtn.getAttribute("aria-label"), "Unlock Player 1");
  assert.equal(lockBtn.textContent, "Player 1");
  assert.equal(lockBtn.getAttribute("aria-pressed"), "true");
  assert.equal(env.document.querySelector("#bzrow .bz.lock"), null);
  assert.equal(env.document.querySelector("#bzrow .bz .st").textContent, "phone on");
  assert.equal(/locked|blocked/i.test(env.document.querySelector("#scores").textContent), false);
  assert.equal(/locked|blocked/i.test(env.document.querySelector("#stage").textContent), false);
  lockBtn.click();
  assert.deepEqual(env.api.S.play.lockedOut, []);
  assert.equal(env.document.querySelector('#controls [data-player="0"]').getAttribute("aria-label"), "Lock Player 1");

  env.api.S.play.round = "final";
  env.api.S.play.cur = null;
  env.api.S.play.scores = [100, 40, 0];
  env.api.S.play.lockedOut = [0];
  env.api.S.play.final = { stage: "category", players: [0, 1], bets: {}, judged: {}, sub: {}, timerEnd: null };
  env.api.apply({ type: "finalBet", player: 0, bet: 25 });
  assert.equal(env.api.S.play.final.sub[0].bet, 25);
  assert.equal(env.api.S.play.scores[0], 100);

  env.api.apply({ type: "lockout", player: 1, on: true });
  env.api.apply({ type: "undo" });
  assert.deepEqual(env.api.S.play.lockedOut, [0, 1]);
  env.api.apply({ type: "lockout", player: 1, on: false });
  const before = JSON.stringify(env.api.S.play.scores);
  env.api.apply({ type: "undo" });
  assert.equal(JSON.stringify(env.api.S.play.scores), before);
  assert.deepEqual(env.api.S.play.lockedOut, [0]);

  env.api.S.parsed = { errors: [], warnings: [], game };
  env.api.S.settings.count = 3;
  env.api.S.play.lockedOut = [0, 2];
  env.api.startGame("one", true);
  assert.equal(JSON.stringify(env.api.S.play.lockedOut), "[]");
  assert.equal(env.api.S.play.round, "first");
});

test("a linked host and a locked buzzer phone follow the lock", async () => {
  const host = await boot({});
  host.api.startRemote("ABCD", "host");
  const up = linkUp(host);
  const game = tinyGame();
  const names = [{ name: "Alex" }, { name: "Blair" }, { name: "Casey" }];
  const play = { round: "first", scores: [0, 0, 0], used: [], bonus: [], lockedOut: [], cur: null, final: null };
  const lockRules = Object.assign({}, RULES, { lockout: true });
  up.conn.emit("data", {
    t: "full", game, players: names, play, joined: [0, 1], counts: { 0: 1, 1: 1 }, rules: lockRules, now: host.clock.t,
  });
  const btn = host.document.querySelector('#host [data-player="0"]');
  assert.equal(btn.getAttribute("aria-label"), "Lock Alex");
  assert.equal(btn.textContent, "Alex");
  btn.click();
  const act = up.conn.sent.filter((m) => m.t === "act").at(-1);
  assert.equal(act.a.type, "lockout");
  assert.equal(act.a.player, 0);
  assert.equal(act.a.on, true);
  up.conn.emit("data", {
    t: "state",
    play: Object.assign({}, play, { lockedOut: [0] }),
    joined: [0, 1], counts: { 0: 1, 1: 1 }, rules: lockRules, now: host.clock.t,
  });
  assert.equal(host.document.querySelector('#host [data-player="0"]').getAttribute("aria-label"), "Unlock Alex");
  assert.equal(host.document.querySelector("#host .locktag").textContent, "locked out");
  assert.ok(host.document.querySelector("#host .hscore.locked"));

  const player = await boot({ "turks-quiz-show:myplayer": 0 });
  player.api.startRemote("ABCD", "player");
  const p = linkUp(player);
  const openPlay = {
    round: "first", scores: [0, 0, 0], used: [], bonus: [], lockedOut: [0],
    cur: { id: "c1", stage: "clue", judged: {}, player: null, bet: null, timerEnd: null,
      buzz: { open: true, winner: null, locked: {} } },
    final: null,
  };
  p.conn.emit("data", {
    t: "full", game, players: names, play: openPlay, joined: [0], counts: { 0: 1 }, rules: Object.assign({}, RULES, { lockout: true }), now: player.clock.t,
  });
  assert.equal(player.document.querySelector(".sitout"), null);
  assert.equal(player.document.querySelector(".locktag"), null);
  const buzz = player.document.querySelector("button.buzz");
  assert.equal(buzz.disabled, false);
  assert.equal(buzz.querySelector(".bl").textContent, "BUZZ!");
  assert.match(buzz.querySelector(".bw").textContent, /A pet/);
  assert.equal(/locked|blocked|sitting out/i.test(player.document.getElementById("host").textContent), false);
  assert.equal(player.api.sendBuzz(), true);
  assert.equal(p.conn.sent.some((m) => m.t === "buzz"), true);
  const unlocked = JSON.parse(JSON.stringify(openPlay));
  unlocked.lockedOut = [];
  p.conn.emit("data", { t: "state", play: unlocked, joined: [0], counts: { 0: 1 }, rules: RULES, now: player.clock.t });
  assert.equal(player.document.querySelector("button.buzz .bl").textContent, "BUZZ!");
  assert.equal(player.document.querySelector("button.buzz").disabled, false);

  const finalPlay = {
    round: "final", scores: [80, 10, 0], used: [], bonus: [], lockedOut: [0], cur: null,
    final: { stage: "category", players: [0], bets: {}, judged: {}, sub: {}, timerEnd: null },
  };
  p.conn.emit("data", { t: "state", play: finalPlay, joined: [0], counts: { 0: 1 }, rules: Object.assign({}, RULES, { lockout: true }), now: player.clock.t });
  assert.ok(player.document.querySelector(".fbox input"));
  assert.equal(player.document.querySelector(".sitout"), null);
  assert.equal(player.document.querySelector("button.buzz"), null);
  assert.equal(/locked|blocked|sitting out/i.test(player.document.getElementById("host").textContent), false);
});

test("team icons replace photo upload, survive an old save, and sync as a string", async () => {
  const env = await boot({
    "turks-quiz-show:players": [
      { name: "Red Team", photo: "data:image/jpeg;base64,AAAA", thumb: "data:image/jpeg;base64,BBBB" },
      null,
      "nope",
    ],
  });
  assert.equal(env.document.getElementById("photo"), null);
  const players = env.api.S.players;
  assert.equal(players[0].name, "Red Team");
  assert.equal(players[0].icon, "🐶");
  assert.equal(players[0].photo, undefined);
  assert.equal(players[0].thumb, undefined);
  assert.equal(players[1].name, "Player 2");
  assert.equal(players[1].icon, "🦖");
  assert.equal(players[2].name, "Player 3");
  assert.equal(players[2].icon, "🚀");
  assert.equal([...players[3].icon].map((c) => c.codePointAt(0)).join(","), "9917"); // soccer ball
  assert.equal([...players[4].icon].map((c) => c.codePointAt(0)).join(","), "128081"); // crown
  assert.equal(env.window.localStorage.getItem("turks-quiz-show:players").includes("data:image"), false);
  const faces = [...env.document.querySelectorAll(".prow .face")];
  assert.deepEqual(faces.map((b) => b.textContent), ["🐶", "🦖", "🚀"]);
  faces[0].click();
  const choices = [...env.document.querySelectorAll(".icon-pick")];
  assert.equal(choices.length, 40);
  choices.find((b) => b.textContent === "🐙").click();
  assert.equal(env.api.S.players[0].icon, "🐙");
  assert.equal(env.document.querySelector(".prow .face").textContent, "🐙");
  assert.equal(env.document.getElementById("modal").hidden, true);

  for (const skin of ["beach", "football", "baseball", "christmas", "easter", "original"]) {
    env.api.applySkin(skin);
    assert.equal(env.document.documentElement.dataset.skin, skin);
  }
  env.api.applySkin("not-a-skin");
  assert.equal(env.document.documentElement.dataset.skin, "original");

  env.api.S.play = { scores: [0, 0, 0] };
  const conn = { open: true, sent: [], send(m) { this.sent.push(m); } };
  env.api.sendFull(conn);
  const sent0 = conn.sent[0].players[0];
  assert.equal(sent0.name, "Red Team");
  assert.equal([...sent0.icon].map((c) => c.codePointAt(0)).join(","), "128025");
  assert.equal(Object.hasOwn(conn.sent[0].players[0], "thumb"), false);
  assert.equal(Object.hasOwn(conn.sent[0].players[0], "photo"), false);
  assert.ok(JSON.stringify(conn.sent[0].players).length < 400);

  const phone = await boot({});
  phone.api.startRemote("ABCD", "player");
  const up = linkUp(phone);
  up.conn.emit("data", {
    t: "full",
    game: tinyGame(),
    players: [{ name: "Waves", icon: "🐙" }, { name: "Rocks", icon: "🦖" }],
    play: { round: "first", scores: [0, 0], used: [], bonus: [], lockedOut: [], cur: null, final: null },
    joined: [], counts: {}, rules: RULES, now: phone.clock.t,
  });
  const picks = [...phone.document.querySelectorAll(".pickme")];
  assert.match(picks[0].textContent, /🐙/);
  assert.match(picks[0].textContent, /Waves/);
  assert.match(picks[1].textContent, /🦖/);
  assert.match(picks[1].textContent, /Rocks/);
});

function quietBoard(document) {
  const board = ["#scores", "#bzrow", "#stage", "#buzzCue", "#banner"].map((sel) => document.querySelector(sel)).filter(Boolean);
  const text = board.map((el) => el.textContent).join("\n");
  assert.equal(/locked|blocked|sitting out/i.test(text), false, text);
  assert.equal(document.querySelector("#bzrow .bz.lock"), null);
  assert.equal(document.querySelector("#scores .locktag"), null);
  assert.equal(document.querySelector(".sitout"), null);
}

test("manual score corrections sync and survive a reload", async () => {
  const env = await boot({});
  env.api.S.role = "one";
  env.api.S.game = tinyGame();
  env.api.buildIndex();
  env.api.S.play = { round: "first", scores: [200, 80, 40], used: [], bonus: [], cur: null, final: null, lockedOut: [] };
  env.api.S.conns = [{
    open: true, whatisRole: "player", whatisPlayer: 0, sent: [],
    send(m) { this.sent.push(JSON.parse(JSON.stringify(m))); },
  }];
  env.api.renderShow();
  const edit = [...env.document.querySelectorAll("#controls button")].find((b) => b.textContent === "Edit scores");
  assert.ok(edit);
  assert.equal(env.document.querySelector(".scoredrawer"), null);
  edit.click();
  assert.ok(env.document.querySelector("#controls.scoreopen .scoredrawer"));
  env.document.querySelector('[aria-label="Add 100 to Player 1"]').click();
  assert.equal(env.api.S.play.scores[0], 300);
  const state = env.api.S.conns[0].sent.filter((m) => m.t === "state").at(-1);
  assert.equal(JSON.stringify(state.play.scores), "[300,80,40]");
  assert.equal(JSON.stringify(JSON.parse(env.window.localStorage.getItem("turks-quiz-show:play")).scores), "[300,80,40]");
  const zero = env.document.querySelector('.scoreline[data-player="1"] input');
  zero.value = "0";
  zero.dispatchEvent(new env.window.Event("focusout"));
  assert.equal(env.api.S.play.scores[1], 0);
  const neg = env.document.querySelector('.scoreline[data-player="2"] input');
  neg.value = "-250";
  neg.dispatchEvent(new env.window.Event("focusout"));
  assert.equal(env.api.S.play.scores[2], -250);
  assert.match(env.document.querySelector("#scores").textContent, /300/);
  assert.match(env.document.querySelector("#scores").textContent, /250/);
  env.document.querySelector(".scoretoggle").click();
  assert.equal(env.document.querySelector(".scoredrawer"), null);

  const host = await boot({});
  host.api.startRemote("ABCD", "host");
  const up = linkUp(host);
  const play = { round: "first", scores: [200, 80, 40], used: [], bonus: [], cur: null, final: null, lockedOut: [] };
  const names = [{ name: "Alex" }, { name: "Blair" }, { name: "Casey" }];
  up.conn.emit("data", {
    t: "full", game: tinyGame(), players: names, play, joined: [], counts: {}, rules: RULES, now: host.clock.t,
  });
  host.document.querySelector(".scoretoggle").click();
  host.document.querySelector('[aria-label="Subtract 100 from Alex"]').click();
  let adj = up.conn.sent.filter((m) => m.t === "act").at(-1);
  assert.equal(adj.a.type, "adjust");
  assert.equal(adj.a.player, 0);
  assert.equal(adj.a.score, 100);
  const echoed = JSON.parse(JSON.stringify(play));
  echoed.scores = [100, 80, 40];
  up.conn.emit("data", { t: "state", play: echoed, joined: [], counts: {}, rules: RULES, now: host.clock.t });
  const box = host.document.querySelector('.scoreline[data-player="0"] input');
  box.value = "0";
  box.dispatchEvent(new host.window.Event("focusout"));
  adj = up.conn.sent.filter((m) => m.t === "act").at(-1);
  assert.equal(adj.a.score, 0);
  box.value = "-40";
  box.dispatchEvent(new host.window.Event("focusout"));
  adj = up.conn.sent.filter((m) => m.t === "act").at(-1);
  assert.equal(adj.a.score, -40);
  echoed.scores = [-40, 80, 40];
  up.conn.emit("data", { t: "state", play: echoed, joined: [], counts: {}, rules: RULES, now: host.clock.t });
  assert.match(host.document.querySelector(".hscore b").textContent, /40/);

  const kept = await boot({
    "turks-quiz-show:game": tinyGame(),
    "turks-quiz-show:play": { round: "first", scores: [-40, 0, 15], used: [], bonus: [], cur: null, final: null, lockedOut: [1], started: "earlier" },
    "turks-quiz-show:settings": { count: 3, lockout: false, playMode: "one" },
  });
  const cont = [...kept.document.querySelectorAll("button")].find((b) => b.textContent === "Continue the game in progress");
  cont.click();
  assert.equal(JSON.stringify(kept.api.S.play.scores), "[-40,0,15]");
  assert.equal(JSON.stringify(kept.api.S.play.lockedOut), "[]");
  assert.match(kept.document.querySelector("#scores").textContent, /40/);
  assert.match(kept.document.querySelector("#scores").textContent, /15/);
});

test("buzzer lockout defaults off, hides on the host, and clears every block", async () => {
  const env = await boot({});
  const sw = env.document.querySelector('[aria-label="Buzzer lockout"]');
  assert.equal(sw.getAttribute("role"), "switch");
  assert.equal(sw.getAttribute("aria-checked"), "false");
  assert.equal(sw.textContent, "Off");
  assert.equal(env.api.S.settings.lockout, false);
  env.api.S.parsed = { errors: [], warnings: [], game: tinyGame() };
  env.api.S.settings.count = 3;
  env.api.startGame("one", true);
  assert.equal(env.document.querySelector("#controls .locks"), null);
  env.api.S.play.lockedOut = [0, 2];
  env.api.apply({ type: "lockout", player: 1, on: true });
  assert.equal(JSON.stringify(env.api.S.play.lockedOut), "[]");
  env.api.apply({ type: "pick", id: "c1" });
  env.api.apply({ type: "openBuzz" });
  env.api.S.conns = [{ open: true, whatisRole: "player", whatisPlayer: 0, sent: [], send() {} }];
  env.api.apply({ type: "buzz", player: 0, at: env.clock.t });
  env.clock.advance(300);
  assert.equal(env.api.S.play.cur.buzz.winner, 0);
  env.api.leaveGame(false);
  env.document.querySelector('[aria-label="Buzzer lockout"]').click();
  assert.equal(env.api.S.settings.lockout, true);
  assert.equal(env.document.querySelector('[aria-label="Buzzer lockout"]').textContent, "On");
  env.api.S.parsed = { errors: [], warnings: [], game: tinyGame() };
  env.api.startGame("one", true);
  assert.ok(env.document.querySelector("#controls .locks"));
  assert.equal(env.document.querySelectorAll("#controls .locks button").length, 3);
  env.api.apply({ type: "lockout", player: 1, on: true });
  assert.equal(JSON.stringify(env.api.S.play.lockedOut), "[1]");
  env.api.leaveGame(false);
  env.document.querySelector('[aria-label="Buzzer lockout"]').click();
  assert.equal(env.api.S.settings.lockout, false);
  assert.equal(JSON.stringify(env.api.S.play.lockedOut), "[]");
  assert.equal(JSON.parse(env.window.localStorage.getItem("turks-quiz-show:play")).lockedOut.length, 0);
});

test("a blocked buzz is ignored with no lock shown on the TV or the buzzer", async () => {
  const env = await boot({});
  env.api.S.role = "tv";
  env.api.S.code = "WXYZ";
  env.api.S.sawBuzzer = true;
  env.api.S.settings.lockout = true;
  env.api.S.settings.buzzOpen = "host";
  env.api.S.game = tinyGame();
  env.api.buildIndex();
  env.api.S.play = {
    round: "first", scores: [0, 0, 0], used: [], bonus: [], lockedOut: [0], cur: null, final: null,
  };
  env.api.S.conns = [0, 1].map((i) => ({
    open: true, whatisRole: "player", whatisPlayer: i, sent: [],
    send(m) { this.sent.push(JSON.parse(JSON.stringify(m))); },
  }));
  env.api.apply({ type: "pick", id: "c1" });
  env.api.apply({ type: "openBuzz" });
  env.api.renderShow();
  quietBoard(env.document);
  assert.equal(env.document.querySelector("#controls").hidden, true);
  assert.equal(env.document.querySelector("#controls .locks"), null);
  const sent = env.api.S.conns[0].sent.length;
  env.api.apply({ type: "buzz", player: 0, at: env.clock.t });
  env.clock.advance(300);
  assert.equal(env.api.S.play.cur.buzz.winner, null);
  assert.equal(env.api.S.play.cur.buzz.open, true);
  assert.equal(env.api.S.conns[0].sent.length, sent);
  env.api.renderShow();
  quietBoard(env.document);
  assert.equal(env.document.querySelector("#buzzCue").textContent, "Buzz now!");
  env.api.apply({ type: "buzz", player: 1, at: env.clock.t });
  env.api.apply({ type: "lockout", player: 1, on: true });
  env.clock.advance(300);
  assert.equal(env.api.S.play.cur.buzz.winner, null);
  assert.equal(JSON.stringify(env.api.S.play.scores), "[0,0,0]");
  env.api.renderShow();
  quietBoard(env.document);
  env.api.apply({ type: "judge", player: 1, right: true });
  assert.equal(env.api.S.play.scores[1], 200);
  assert.equal(env.api.S.play.cur.stage, "question");
  assert.equal(env.api.S.play.picker, 1);
});

function twoClueGame() {
  const clue = (id, points) => ({
    id, category: "Animals", question: "What is a " + id + "?",
    answer: "Clue text for " + id + " that stays readable on a phone",
    points, bonus: "", media: "",
  });
  return {
    rounds: { first: { cats: [{ name: "Animals", clues: [clue("c1", 200), clue("c2", 400)] }] } },
    final: { category: "End", question: "What is done?", answer: "Finished", points: 0, bonus: "", media: "" },
  };
}

test("a right answer names who picks next, and a new game clears it", async () => {
  const env = await boot({});
  const game = twoClueGame();
  env.api.S.role = "one";
  env.api.S.game = game;
  env.api.buildIndex();
  env.api.S.settings.count = 2;
  env.api.S.play = { round: "first", scores: [0, 0], used: [], bonus: [], cur: null, final: null, lockedOut: [], picker: null };
  const conn = { open: true, sent: [], send(m) { this.sent.push(JSON.parse(JSON.stringify(m))); } };
  env.api.S.conns = [conn];
  env.api.apply({ type: "pick", id: "c1" });
  env.api.apply({ type: "judge", player: 0, right: false });
  assert.equal(env.api.S.play.picker == null, true);
  assert.equal(env.api.S.play.scores[0], -200);
  env.api.apply({ type: "judge", player: 1, right: true });
  assert.equal(env.api.S.play.picker, 1);
  assert.equal(env.api.pickPlayer(), null);
  env.api.apply({ type: "close" });
  assert.equal(env.api.pickPlayer(), 1);
  env.api.renderShow();
  assert.match(env.document.querySelector("#scores").textContent, /Picks next/);
  assert.match(env.document.querySelector("#controls").textContent, /Player 2 picks: tap a square/);
  const state = conn.sent.filter((m) => m.t === "state").at(-1);
  assert.equal(state.play.picker, 1);
  env.api.sendFull(conn);
  assert.equal(conn.sent.at(-1).play.picker, 1);

  env.api.apply({ type: "undo" });
  assert.equal(env.api.S.play.cur && env.api.S.play.cur.id, "c1");
  env.api.apply({ type: "undo" });
  assert.equal(env.api.pickPlayer(), null);

  env.api.S.parsed = { errors: [], warnings: [], game };
  env.api.S.play.picker = 1;
  env.api.startGame("one", true);
  assert.equal(env.api.S.play.picker, null);
  assert.equal(JSON.stringify(env.api.S.play.lockedOut), "[]");
});

test("player phones show who picks, the clue, then the response", async () => {
  const css = fs.readFileSync(path.join(ROOT, "quiz-show.css"), "utf8");
  assert.match(css, /\.buzz\.wrong \{ background: #b3261e; color: #fff; \}/);
  const phone = await boot({});
  const game = twoClueGame();
  const players = [{ name: "Ada", icon: "🐶" }, { name: "Bea", icon: "🦖" }];
  phone.api.startRemote("ABCD", "player");
  const up = linkUp(phone);
  phone.api.S.myPlayer = 1;
  const board = {
    round: "first", scores: [0, 200], used: ["c1"], bonus: [], lockedOut: [], picker: 1, cur: null, final: null,
  };
  up.conn.emit("data", {
    t: "full", game, players, play: board, joined: [1], counts: { 1: 1 }, rules: Object.assign({ lockout: false }, RULES), now: phone.clock.t,
  });
  assert.match(phone.document.querySelector(".buzz").textContent, /You pick the next square/);
  phone.api.S.rules.mode = "teams";
  phone.api.S.playerKey = null;
  phone.api.renderAll();
  assert.match(phone.document.querySelector(".buzz").textContent, /Your team picks the next square/);
  phone.api.S.rules.mode = "players";
  phone.api.S.myPlayer = 0;
  phone.api.S.playerKey = null;
  phone.api.renderAll();
  assert.match(phone.document.querySelector(".buzz").textContent, /Bea picks the next square/);

  const clue = {
    round: "first", scores: [0, 200], used: ["c1"], bonus: [], lockedOut: [], picker: 1,
    cur: { id: "c2", stage: "clue", judged: {}, player: null, buzz: { open: false, winner: null, locked: {} } },
    final: null,
  };
  up.conn.emit("data", { t: "state", play: clue, joined: [0, 1], counts: { 0: 1, 1: 1 }, rules: RULES, now: phone.clock.t });
  const buzz = phone.document.querySelector(".buzz");
  assert.match(buzz.querySelector(".bw").textContent, /Clue text for c2/);
  assert.equal(/Get ready/.test(buzz.textContent), false);
  clue.cur.stage = "question";
  up.conn.emit("data", { t: "state", play: clue, joined: [0, 1], counts: {}, rules: RULES, now: phone.clock.t });
  assert.match(phone.document.querySelector(".bw").textContent, /What is a c2\?/);
  clue.cur.stage = "clue";
  clue.cur.judged = { 0: "wrong" };
  up.conn.emit("data", { t: "state", play: clue, joined: [0, 1], counts: {}, rules: RULES, now: phone.clock.t });
  const wrong = phone.document.querySelector(".buzz.wrong");
  assert.ok(wrong);
  assert.match(wrong.textContent, /Wrong/);
  assert.match(wrong.textContent, /Clue text for c2/);

  Object.defineProperty(phone.window, "innerWidth", { configurable: true, value: 800 });
  Object.defineProperty(phone.window, "innerHeight", { configurable: true, value: 360 });
  Object.defineProperty(phone.window, "orientation", { configurable: true, value: 90 });
  phone.api.S.playerKey = null;
  phone.api.renderAll();
  assert.equal(phone.document.querySelector("#host").classList.contains("turned"), true);
  assert.ok(phone.document.querySelector(".bw"));
  phone.window.dispatchEvent(new phone.window.Event("orientationchange"));
  assert.equal(phone.document.querySelector("#host").classList.contains("turned"), true);
});

test("voice judging is off until set, then confirms after 2 seconds unless cancelled", async () => {
  const env = await boot({});
  assert.equal(env.api.vData().on, false);
  assert.equal(env.api.voiceSetupLabel(), "Off · set up");
  assert.equal(env.document.querySelector("#voiceSetup").textContent, "Off · set up");
  const errors = [];
  const orig = env.window.console.error;
  env.window.console.error = (...args) => { errors.push(args.map(String).join(" ")); orig.apply(env.window.console, args); };

  env.document.querySelector("#voiceSetup").click();
  assert.equal(env.document.getElementById("modal").hidden, false);
  assert.match(env.document.querySelector("#modal").textContent, /Answers by voice/);
  env.document.querySelector("#voiceToggle").click();
  assert.equal(env.api.vData().on, false);
  assert.match(env.api.voiceStatusText(), /cannot listen for speech/);
  assert.equal(errors.length, 0);
  env.document.querySelector("#modal .btn.go").click();
  assert.equal(env.document.getElementById("modal").hidden, true);

  class Rec {
    start() { Rec.current = this; this.started = true; }
    stop() { this.started = false; }
    abort() { this.stop(); }
  }
  env.window.SpeechRecognition = Rec;
  env.api.vData().right = "That is correct";
  env.api.vData().wrong = "Sorry anyone else";
  env.api.vData().on = true;
  const game = twoClueGame();
  env.api.S.role = "one";
  env.api.S.game = game;
  env.api.buildIndex();
  env.api.S.play = {
    round: "first", scores: [0, 0], used: [], bonus: [], lockedOut: [], picker: null, final: null,
    cur: { id: "c1", stage: "clue", judged: {}, player: null, buzz: { open: false, winner: 0, locked: {} } },
  };
  env.api.voiceArm();
  assert.equal(Rec.current.started, true);
  const say = (transcript) => {
    const result = [{ transcript }];
    result.isFinal = true;
    Rec.current.onresult({ results: [result] });
  };
  say("well that is correct thanks");
  const heard = env.document.getElementById("heard");
  assert.ok(heard);
  assert.match(heard.textContent, /Cancel · 2/);
  assert.equal(env.api.S.play.scores[0], 0);
  env.clock.advance(1000);
  assert.match(env.document.getElementById("heard").textContent, /Cancel · 1/);
  env.clock.advance(999);
  assert.equal(env.api.S.play.scores[0], 0);
  env.clock.advance(1);
  assert.equal(env.api.S.play.scores[0], 200);
  assert.equal(env.api.S.play.picker, 0);
  assert.equal(env.api.S.play.cur.judged[0], "right");
  assert.equal(env.document.getElementById("heard"), null);

  env.api.S.play.cur = { id: "c2", stage: "clue", judged: {}, player: null, buzz: { open: false, winner: 1, locked: {} } };
  env.api.S.play.picker = 0;
  env.api.renderAll();
  say("sorry anyone else");
  assert.match(env.document.getElementById("heard").textContent, /Cancel/);
  env.document.querySelector("#heard button").click();
  assert.equal(env.document.getElementById("heard"), null);
  env.clock.advance(5000);
  assert.equal(env.api.S.play.scores[1], 0);
  assert.equal(env.api.S.play.cur.judged[1], undefined);
  assert.equal(env.api.S.play.picker, 0);

  Rec.current.onerror({ error: "not-allowed" });
  assert.match(env.api.voiceStatusText(), /microphone is not allowed/);
  env.api.renderAll();
  assert.match(env.document.querySelector(".voicenote").textContent, /microphone is not allowed/);
  env.api.apply({ type: "judge", player: 1, right: false });
  assert.equal(env.api.S.play.scores[1], -400);
  assert.equal(errors.length, 0);

  const host = await boot({});
  host.window.SpeechRecognition = Rec;
  host.api.vData().on = true;
  host.api.vData().right = "That is correct";
  host.api.vData().wrong = "Sorry anyone else";
  host.api.S.role = "host";
  host.api.S.game = game;
  host.api.buildIndex();
  host.api.S.hostPlayers = [{ name: "Ada", icon: "🐶" }, { name: "Bea", icon: "🦖" }];
  host.api.S.play = {
    round: "first", scores: [0, 0], used: [], bonus: [], lockedOut: [], picker: null, final: null,
    cur: null,
  };
  host.api.view("host");
  host.api.renderAll();
  assert.match(host.document.querySelector(".hleft").textContent, /Picks next|tap the square/);
  host.api.S.play.picker = 0;
  host.api.renderAll();
  assert.match(host.document.querySelector(".picknext").textContent, /Picks next/);
  assert.match(host.document.querySelector(".hleft").textContent, /Ada picks: tap the square/);
  const sent = [];
  host.api.S.hostConn = { open: true, send(m) { sent.push(m); } };
  host.api.S.play.cur = { id: "c1", stage: "clue", judged: {}, player: null, buzz: { open: false, winner: 0, locked: {} } };
  host.api.voiceArm();
  const heardHost = [{ transcript: "That is correct" }];
  heardHost.isFinal = true;
  Rec.current.onresult({ results: [heardHost] });
  host.clock.advance(2000);
  assert.equal(sent.at(-1).t, "act");
  assert.equal(sent.at(-1).a.type, "judge");
  assert.equal(sent.at(-1).a.player, 0);
  assert.equal(sent.at(-1).a.right, true);
});

test("a fresh game and an undo past the first right answer do not mark a picker", async () => {
  const env = await boot({});
  const game = twoClueGame();
  game.rounds.first.cats[0].clues.forEach((c) => { c.bonus = "N"; });
  env.api.S.parsed = { errors: [], warnings: [], game };
  env.api.S.settings.count = 2;
  env.api.startGame("one", true);
  assert.equal(env.api.S.play.picker, null);
  assert.equal(env.api.pickPlayer(), null);
  assert.equal(/Picks next/.test(env.document.querySelector("#scores").textContent), false);

  env.api.apply({ type: "pick", id: "c1" });
  env.api.apply({ type: "judge", player: 0, right: true });
  env.api.apply({ type: "close" });
  assert.equal(env.api.pickPlayer(), 0);
  env.api.apply({ type: "undo" });
  env.api.apply({ type: "undo" });
  env.api.apply({ type: "undo" });
  assert.equal(env.api.S.play.cur, null);
  assert.equal(env.api.S.play.picker == null, true);
  assert.equal(env.api.pickPlayer(), null);
  env.api.renderShow();
  assert.equal(/Picks next/.test(env.document.querySelector("#scores").textContent), false);
});

test("voice notes say where speech goes, stay outside the TV controls, and a give-up sticks", async () => {
  const env = await boot({});
  assert.match(env.document.body.textContent, /may send the audio to Google or Apple/);
  assert.equal(/no sound is sent/.test(env.document.body.textContent), false);
  env.document.querySelector("#voiceSetup").click();
  const sheet = env.document.querySelector("#modal").textContent;
  assert.match(sheet, /may send the audio to Google or Apple/);
  assert.equal(/Nothing is sent anywhere/.test(sheet), false);
  env.document.querySelector("#modal .btn.go").click();

  class Rec {
    static starts = 0;
    start() { Rec.starts += 1; Rec.current = this; }
    stop() {}
    abort() {}
  }
  env.window.SpeechRecognition = Rec;
  env.api.vData().on = true;
  env.api.vData().right = "That is correct";
  env.api.vData().wrong = "Sorry anyone else";
  const game = twoClueGame();
  env.api.S.role = "one";
  env.api.S.game = game;
  env.api.buildIndex();
  env.api.S.play = {
    round: "first", scores: [0, 0], used: [], bonus: [], lockedOut: [], picker: null, final: null,
    cur: { id: "c1", stage: "clue", judged: {}, player: null, buzz: { open: false, winner: 0, locked: {} } },
  };
  env.api.view("show");
  env.api.renderAll();
  const bar = env.document.querySelector("#voicebar");
  assert.equal(bar.hidden, false);
  assert.ok(bar.querySelector(".voicenote"));
  assert.equal(env.document.querySelector("#controls .voicenote"), null);

  Rec.current.onerror({ error: "service-not-allowed" });
  assert.match(env.api.voiceStatusText(), /Siri & Dictation/);
  env.api.renderAll();
  assert.match(env.document.querySelector("#voicebar").textContent, /Siri & Dictation/);
  assert.equal(env.document.querySelector("#controls .voicenote"), null);
  const afterService = Rec.starts;
  env.api.renderAll();
  assert.equal(Rec.starts, afterService);

  env.api.S.play.cur = { id: "c2", stage: "clue", judged: {}, player: null, buzz: { open: false, winner: 1, locked: {} } };
  env.api.renderAll();
  let guard = 0;
  while (!/could not start/.test(env.api.voiceStatusText()) && guard++ < 12) Rec.current.onend();
  assert.match(env.api.voiceStatusText(), /could not start/);
  const stuck = Rec.starts;
  env.api.renderAll();
  env.api.renderAll();
  assert.equal(Rec.starts, stuck);
  assert.match(env.document.querySelector("#voicebar").textContent, /could not start/);
});
