#!/usr/bin/env node
// Local updater + tiny web server for the live dashboard.
//   node updater.mjs --serve 8080            -> serves this folder at http://127.0.0.1:8080/ AND refreshes state.json every ~12s
//   node updater.mjs --once                  -> one refresh, writes state.json, exits
//   options: --lineups lineups.json  --out state.json  --host 127.0.0.1 (use 0.0.0.0 to let a TV/phone on the LAN open it)
// Also proxies the feeds at /feed/espn/... and /feed/nhl/... (used by index.html?feed=local; NHL uses it automatically).
// Page modes:  http://HOST:8080/index.html            (browser fetches ESPN itself — works for NFL/CFB/NBA, ESPN sends CORS headers)
//              http://HOST:8080/index.html?source=state.json   (page reads what this updater wrote — REQUIRED for NHL, also a fallback for any CORS/hosting trouble)
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const DK = createRequire(import.meta.url)("./load.cjs");
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i < 0 ? d : process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : true; };
const lineupsFile = path.resolve(here, arg("lineups", "lineups.json")), outFile = path.resolve(here, arg("out", "state.json"));
const once = !!arg("once", false), port = arg("serve", false), host = arg("host", "127.0.0.1");
const fetchJson = async (u) => { const r = await fetch(u, { headers: { "user-agent": "dk-live-dashboard/1.0" } }); if (!r.ok) throw new Error("HTTP " + r.status + " " + u.replace(/\?.*/, "")); return r.json(); };
const engine = DK.createEngine({ fetchJson });

async function cycle() {
  let st, cfg;
  try { cfg = JSON.parse(fs.readFileSync(lineupsFile, "utf8")); }
  catch (e) { st = { version: 1, generatedAt: new Date().toISOString(), mode: "error", entrants: [], games: [], issues: [], errors: ["lineups file problem: " + e.message], warnings: [], projections: { loaded: 0, total: 0 }, nextRefreshSec: 15 }; }
  if (!st) { try { st = await engine.refresh(cfg); } catch (e) { st = { version: 1, generatedAt: new Date().toISOString(), mode: "error", entrants: [], games: [], issues: [], errors: ["updater error: " + e.message], warnings: [], projections: { loaded: 0, total: 0 }, nextRefreshSec: 15 }; } }
  const tmp = outFile + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(st)); fs.renameSync(tmp, outFile);
  console.log(new Date().toLocaleTimeString(), st.mode, "entrants:", st.entrants.length, "live games:", (st.games || []).filter((g) => g.state === "in").length, st.errors.length ? "ERRORS: " + st.errors.join("; ") : "", "next in", st.nextRefreshSec + "s");
  return st;
}
async function loop() { for (;;) { const st = await cycle(); if (once) return; await new Promise((r) => setTimeout(r, (st.nextRefreshSec || 12) * 1000)); } }

// Same-origin passthrough to the two public feeds (GET only, fixed host allow-list) so a browser page served from here is never blocked by CORS.
const FEEDS = { espn: "https://site.api.espn.com/", nhl: "https://api-web.nhle.com/" }; const fcache = new Map();
async function feed(req, res) {
  if (req.url === "/feed/ping") { res.writeHead(200, { "content-type": "text/plain" }); return res.end("ok"); }
  const m = req.url.match(/^\/feed\/(espn|nhl)\/(.*)$/);
  if (!m || req.method !== "GET" || m[2].includes("..")) { res.writeHead(404); return res.end("not found"); }
  const url = FEEDS[m[1]] + m[2], hit = fcache.get(url);
  try {
    let body; if (hit && Date.now() - hit.t < 3000) body = hit.b; else { const r = await fetch(url, { headers: { "user-agent": "dk-live-dashboard/1.0" } }); if (!r.ok) throw new Error("HTTP " + r.status); body = await r.text(); fcache.set(url, { t: Date.now(), b: body }); if (fcache.size > 200) fcache.clear(); }
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); res.end(body);
  } catch (e) { res.writeHead(502, { "content-type": "text/plain" }); res.end("feed error: " + e.message); }
}
if (port) {
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".png": "image/png" };
  http.createServer((req, res) => {
    if (req.url.startsWith("/feed/")) return feed(req, res);
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname); if (p === "/") p = "/index.html";
    const f = path.resolve(here, "." + p);
    const ok = f.startsWith(here + path.sep) && !f.includes(path.sep + "test" + path.sep) && !f.includes(path.sep + ".") && types[path.extname(f)];
    if (!ok || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end("not found"); }
    res.writeHead(200, { "content-type": types[path.extname(f)], "cache-control": "no-store" }); fs.createReadStream(f).pipe(res);
  }).listen(Number(port), host, () => console.log("Serving " + here + " at http://" + host + ":" + port + "/  (Ctrl+C to stop)"));
}
loop();
