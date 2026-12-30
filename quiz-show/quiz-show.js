/* Turk's Quiz Show - a family quiz game for a phone mirrored to the TV.
 *
 * Roles:  one      = one phone: the board and the controls (mirrored to the TV)
 *         tv       = the TV phone of a linked pair: shows the game; the host's phone runs it
 *         host     = the host's phone of a linked pair: a remote that also shows the questions
 *         hostview = the host's phone, not linked: tap the same square to see its question
 *         player   = a player's phone: a buzzer, and the private final bet and answer
 * The game (one sheet: Comment, Round, Category, Points, Question, Answer, Bonus, Note, Media) is read on the phone
 * with SheetJS; photos and videos are kept on the phone (IndexedDB).  Nothing is uploaded.  Linking uses PeerJS:
 * its free public server only introduces the two phones, then they talk directly.
 */
"use strict";

const VERSION = "2026-12-30";
const SHEET_EXT = /\.(xlsx|xlsm|xls|numbers|csv|ods)$/i;
const IMG_EXT = /\.(jpe?g|png|gif|webp|heic|heif|bmp)$/i;
const VID_EXT = /\.(mp4|m4v|mov|webm)$/i;
const PEER_PREFIX = "turks-quiz-show-";
const STORE = "turks-quiz-show:";   // localStorage prefix, separate from the other Turk's Puzzles games
// Linked phones ping the TV phone every PING_MS. The TV phone drops a phone it has not heard from for DEAD_MS.
// A phone that has not heard back for LOST_MS rejoins by itself. A buzz waits BUZZ_WAIT, so the first PRESS wins.
// Coming back to the phone pings a link that is still open before it dials again. A reload of a host or buzzer
// phone rejoins the same game for SESSION_MS, until Leave.
// A try that cannot find the TV (including the first one) waits 1s, 2s, 4s, 8s, then 10s, and after 12 tries
// waits 30s. It keeps going until this phone leaves the game or joins a different code.
// The introduction service (PeerJS) is only needed to find the TV. A phone already linked to the TV stays
// linked if that service drops. A phone that still needs it waits 2s, 4s, 8s, 16s, 32s, then 60s, and starts
// that wait over only after the service has stayed up for more than 30s. Asking faster gets this network blocked.
const PING_MS = 2000, DEAD_MS = 10000, LOST_MS = 7000, BUZZ_WAIT = 250;
const PROBE_MS = 1500, WAKE_SETTLE_MS = 400, BG_RESET_MS = 2000, RETRY_RESET_GAP = 12000;
const SESSION_MS = 3 * 60 * 60 * 1000;
const SESSION_KEY = "turks-quiz-show:session";
// Hold a 4-letter code that is still taken for 65s (the 30s step is the long wait). Then mint a new code.
const CODE_HOLD_MS = [5000, 5000, 5000, 10000, 10000, 30000];
const TV_RECOVERABLE = { "socket-closed": 1, "socket-error": 1, "server-error": 1, "disconnected": 1 };
const LINK_HINT = "Check that this phone is on the same Wi-Fi as the TV, and that the code matches.";
let wakeWatch = 0, wokeAt = 0, wokeForce = false, hiddenAt = 0;
let probeUntil = 0, retryResetAt = 0, settling = false, settleTimer = 0;
const MAX_PLAYERS = 5;
const COLORS = ["#ff8a5c", "#4fc3f7", "#b388ff", "#9ccc65", "#f48fb1"];
// Team marks are emoji strings (one tap, no photo upload, no image blobs on the link).
const TEAM_ICONS = [
  ["🐶", "Dog"], ["🦖", "T-Rex"], ["🚀", "Rocket"], ["⚽", "Soccer ball"], ["👑", "Crown"],
  ["🐱", "Cat"], ["🦕", "Dinosaur"], ["🪐", "Planet"], ["🏀", "Basketball"], ["🦸", "Superhero"],
  ["🐰", "Bunny"], ["🐙", "Octopus"], ["🎮", "Game controller"], ["🎸", "Guitar"], ["🍕", "Pizza"],
  ["🦊", "Fox"], ["🦈", "Shark"], ["👽", "Alien"], ["🏈", "Football"], ["🍦", "Ice cream"],
  ["🐼", "Panda"], ["🐸", "Frog"], ["🎵", "Music"], ["🚗", "Car"], ["🍪", "Cookie"],
  ["🦁", "Lion"], ["🦋", "Butterfly"], ["🎲", "Dice"], ["✈️", "Airplane"], ["🧁", "Cupcake"],
  ["🐧", "Penguin"], ["🐝", "Bee"], ["🎯", "Target"], ["🚒", "Fire truck"], ["🍩", "Donut"],
  ["🦉", "Owl"], ["🧙", "Wizard"], ["⚾", "Baseball"], ["🌈", "Rainbow"], ["🦄", "Unicorn"],
];
const DEFAULT_ICONS = ["🐶", "🦖", "🚀", "⚽", "👑"];
const HEADS = { comment: "Comment", round: "Round", category: "Category", points: "Points", question: "Question",
                answer: "Answer", bonus: "Bonus", note: "Note", media: "Media" };
const REQUIRED = ["round", "category", "points", "question", "answer"];
const ROUND_NAME = { first: "first round", second: "second round", final: "final", end: "end" };
const RANDOM_BONUS = { first: 1, second: 2 };
const SKINS = [["original", "Original"], ["christmas", "Christmas"], ["easter", "Easter"], ["beach", "Beach"], ["football", "Football Field"], ["baseball", "Baseball Field"]];   // the look (quiz-show.css: :root[data-skin=...])

// ------------------------------------------------------------------------------------------------ small helpers
const $ = (sel) => document.querySelector(sel);
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k === "style") el.style.cssText = v;
    else if (k === "value") el.value = v;
    else if (k === "disabled" || k === "checked" || k === "selected") el[k] = !!v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* fine */ } },
};
const DB = (() => {          // IndexedDB: the game's photos and videos, by lower-case file name
  let opening = null;
  const open = () => opening || (opening = new Promise((res, rej) => {
    const r = indexedDB.open("turks-quiz-show", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("media");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  async function run(mode, fn) {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction("media", mode);
      const req = fn(t.objectStore("media"));
      t.oncomplete = () => res(req ? req.result : undefined);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  }
  return {
    put: (k, v) => run("readwrite", (s) => s.put(v, k)),
    get: (k) => run("readonly", (s) => s.get(k)),
    keys: () => run("readonly", (s) => s.getAllKeys()),
    clear: () => run("readwrite", (s) => s.clear()),
  };
})();
const range = (n) => [...Array(n).keys()];
const fmt = (n) => (n < 0 ? "-" : "") + Math.abs(n).toLocaleString("en-US");
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function toast(msg, ms) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, ms || 2600);
}
function newCode() {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ";            // no I or O (they look like 1 and 0)
  return range(4).map(() => A[Math.floor(Math.random() * A.length)]).join("");
}
// A host or buzzer picks its own PeerJS id. Without one, every join asks the link service twice
// (once for an id, once to connect). The id is ours, so it cannot be the TV phone's room id.
function remotePeerId() {
  let tail = "";
  while (tail.length < 16) tail += Math.random().toString(36).slice(2);
  return PEER_PREFIX + "p-" + tail.slice(0, 16);
}
const linkWait = (fails) => Math.min(60000, 2000 * 2 ** Math.min(fails, 5)); // 2s, 4s, 8s, 16s, 32s, then 60s

// ------------------------------------------------------------------------------------------------ state
const S = {
  role: null,
  book: LS.get("turks-quiz-show:book", null),          // the spreadsheet as text: {file, sheets: [{name, rows}], sheet}
  media: LS.get("turks-quiz-show:media", []),          // the photo / video file names loaded (lower case)
  parsed: null,                               // {errors, warnings, game} of the chosen sheet
  players: LS.get("turks-quiz-show:players", null),    // [{name, icon}] (older saves may still have photo / thumb)
  settings: Object.assign({ count: 3, timer: 0, finalTimer: 30, buzzOpen: "host", buzzLock: 500, mode: "players", oneBuzzer: false, skin: "original", playMode: "one", lockout: false }, LS.get("turks-quiz-show:settings", {})),
  game: LS.get("turks-quiz-show:game", null),          // the game being played (fixed when it starts)
  play: LS.get("turks-quiz-show:play", null),          // scores, used squares, the open clue ...
  index: {},                                  // clue id -> clue
  history: [],                                // for Undo
  urls: {},                                   // media name -> object URL
  shownKey: null, audio: null, wake: null, beeped: null,
  peer: null, conns: [], fast: [], code: LS.get("turks-quiz-show:code", null), tvStatus: "",
  remote: null, retry: 0, retryTimer: null, svcFails: 0, svcOpenedAt: 0, svcWait: false, lastTV: 0, rtt: null, rtts: [], fastConn: null, buzzPending: null,
  linkHint: "", dialAt: 0, sawBuzzer: false,
  cands: [], candTimer: null,                 // TV phone: buzzes from the last BUZZ_WAIT (the earliest press wins)
  hostConn: null, hostStatus: "", hostPlayers: null, clockOffset: 0,
  joined: [],                                 // host / player phones: the players with a buzzer phone (from the TV)
  myPlayer: null, sent: {},                   // player phone: who I am; what I sent in the final
  counts: {}, rules: { mode: "players", oneBuzzer: false, lockout: false },   // host / player phones: from the TV
  hv: LS.get("turks-quiz-show:hv", { round: "first", used: [], open: null }),
  ui: { bonusPlayer: null, scoreEdit: false },
  loadNote: null,
};
if (!Array.isArray(S.players)) S.players = [];
S.settings.lockout = !!S.settings.lockout;
// this phone's own id, so the TV phone knows a phone that rejoins and drops its old link
const CID = LS.get("turks-quiz-show:cid", null) || (() => { const id = Math.random().toString(36).slice(2, 12); LS.set("turks-quiz-show:cid", id); return id; })();
function rememberSession(code, role) {
  if ((role !== "host" && role !== "player") || !/^[A-Z]{4}$/.test(code)) return;
  LS.set(SESSION_KEY, { code, role, ts: Date.now() });
}
function forgetSession() { LS.del(SESSION_KEY); }
function savedSession() {
  const s = LS.get(SESSION_KEY, null);
  if (!s || typeof s !== "object") return null;
  const code = String(s.code || "").trim().toUpperCase();
  if ((s.role !== "host" && s.role !== "player") || !/^[A-Z]{4}$/.test(code)) { forgetSession(); return null; }
  if (!Number.isFinite(s.ts) || Date.now() - s.ts > SESSION_MS) { forgetSession(); return null; }
  return { code, role: s.role, ts: s.ts };
}
function noteHidden() {
  if (!hiddenAt) hiddenAt = Date.now();
  if ((S.role === "host" || S.role === "player") && S.remote) rememberSession(S.remote.code, S.remote.role);
}
function validIcon(icon) {
  return typeof icon === "string" && TEAM_ICONS.some(([mark]) => mark === icon) ? icon : "";
}
function playerIcon(pl, i) {
  const n = ((Number(i) % DEFAULT_ICONS.length) + DEFAULT_ICONS.length) % DEFAULT_ICONS.length;
  return validIcon(pl && pl.icon) || DEFAULT_ICONS[n];
}
function freshPlayer(i) {
  return { name: `Player ${i + 1}`, icon: DEFAULT_ICONS[i % DEFAULT_ICONS.length] };
}
// Older phones saved {name, photo, thumb} with JPEG blobs. Keep the name, drop the blobs, and
// give every slot an icon so a half-written save cannot crash setup or the scoreboard.
function normalizePlayer(raw, i) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { player: freshPlayer(i), changed: true };
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name : `Player ${i + 1}`;
  const icon = playerIcon(raw, i);
  const changed = raw.name !== name || raw.icon !== icon || raw.photo != null || raw.thumb != null
    || Object.keys(raw).some((k) => k !== "name" && k !== "icon");
  return { player: { name, icon }, changed };
}
(function settlePlayers() {
  const src = Array.isArray(S.players) ? S.players : [];
  let changed = !Array.isArray(S.players) || src.length !== MAX_PLAYERS;
  const next = [];
  for (let i = 0; i < MAX_PLAYERS; i++) {
    const got = normalizePlayer(src[i], i);
    if (got.changed) changed = true;
    next.push(got.player);
  }
  S.players = next;
  if (changed) LS.set("turks-quiz-show:players", S.players);
})();

const savePlay = () => LS.set("turks-quiz-show:play", S.play);
const saveSettings = () => LS.set("turks-quiz-show:settings", S.settings);
const savePlayers = () => { if (!LS.set("turks-quiz-show:players", S.players)) toast("The players could not be saved on this phone."); };

function players() {                          // the people in the game being shown
  if ((S.role === "host" || S.role === "player") && S.hostPlayers) return S.hostPlayers;
  return S.players;
}
const teams = () => ((S.role === "host" || S.role === "player") ? S.rules.mode : S.settings.mode) === "teams";
const T = (playerText, teamText) => (teams() ? teamText : playerText);          // the words for players or teams
const defaultName = (i) => `${teams() ? "Team" : "Player"} ${i + 1}`;
const pname = (i) => (players()[i] && players()[i].name) || defaultName(i);

// ------------------------------------------------------------------------------------------------ the spreadsheet
function normRound(s) {
  const t = String(s).trim().toLowerCase();
  if (["first", "1", "1st", "round 1", "one"].includes(t)) return "first";
  if (["second", "2", "2nd", "round 2", "two"].includes(t)) return "second";
  if (["final", "final round"].includes(t)) return "final";
  return null;
}
function parsePoints(s) {
  const t = String(s).replace(/[$,\s]/g, "");
  return /^-?\d+(\.\d+)?$/.test(t) ? Math.round(Number(t)) : null;
}

/* rows: arrays of cell text.  Returns {errors, warnings, game}; game = {rounds: {first, second}, final}. */
function parseSheet(rows, mediaNames) {
  const errors = [], warnings = [];
  const hi = rows.findIndex((r) => r && r.some((c) => String(c).trim() !== ""));
  if (hi < 0) return { errors: ["The sheet is empty."], warnings };
  const col = {};
  rows[hi].forEach((c, i) => {
    const text = String(c).trim(), k = text.toLowerCase();
    if (!k) return;
    if (HEADS[k]) {
      if (col[k] === undefined) col[k] = i;
      else warnings.push(`The column "${HEADS[k]}" is there twice; the first one is used.`);
    } else warnings.push(`The column "${text}" is not one Turk's Quiz Show knows, so it is ignored (check the spelling).`);
  });
  for (const k of REQUIRED) if (col[k] === undefined) errors.push(`Missing column: ${HEADS[k]}`);
  if (errors.length) return { errors, warnings };
  const cell = (r, k) => (col[k] === undefined ? "" : String(r[col[k]] == null ? "" : r[col[k]]).trim());
  const rounds = { first: [], second: [] }, finals = [];
  for (let i = hi + 1; i < rows.length; i++) {
    const r = rows[i], line = i + 1;
    if (!r || r.every((c) => String(c).trim() === "")) continue;
    if (cell(r, "comment")) continue;                                   // anything in Comment: skip the row
    const rd = normRound(cell(r, "round"));
    if (!rd) { errors.push(`Row ${line}: Round must be first, second or final (it says "${cell(r, "round")}").`); continue; }
    const clue = { row: line, category: cell(r, "category"), question: cell(r, "question"), answer: cell(r, "answer"),
                   media: cell(r, "media"), bonus: "" };
    if (!clue.category) errors.push(`Row ${line}: no Category.`);
    if (!clue.answer && !clue.media) errors.push(`Row ${line}: no Answer (the clue shown on the TV).`);
    if (!clue.question) errors.push(`Row ${line}: no Question.`);
    const b = cell(r, "bonus").toUpperCase();
    if (b === "Y" || b === "YES") clue.bonus = "Y";
    else if (b === "N" || b === "NO") clue.bonus = "N";
    else if (b) errors.push(`Row ${line}: Bonus must be Y or N (it says "${cell(r, "bonus")}").`);
    if (clue.media && !mediaNames.has(clue.media.toLowerCase()))
      warnings.push(`Row ${line}: the file "${clue.media}" was not picked, so the clue is shown without it.`);
    if (rd === "final") { finals.push(clue); continue; }
    const pts = parsePoints(cell(r, "points"));
    if (pts === null) { errors.push(`Row ${line}: Points must be a number (it says "${cell(r, "points")}").`); continue; }
    clue.points = pts;
    rounds[rd].push(clue);
  }
  if (!rounds.first.length) errors.push("There are no rows for the first round.");
  if (finals.length > 1) errors.push(`There are ${finals.length} final rows (rows ${finals.map((f) => f.row).join(", ")}); there can be only one.`);
  if (!finals.length) warnings.push("There is no final row: the game ends after the last round.");
  if (finals[0] && finals[0].bonus === "Y") warnings.push(`Row ${finals[0].row}: Bonus is ignored in the final.`);
  const game = { rounds: {}, final: finals[0] ? Object.assign(finals[0], { id: "final" }) : null };
  for (const rd of ["first", "second"]) {
    const label = rd === "first" ? "First round" : "Second round";
    if (!rounds[rd].length) { if (rd === "second") warnings.push("There are no rows for the second round, so it is skipped."); continue; }
    const cats = [], byName = new Map();
    for (const c of rounds[rd]) {
      const key = c.category.toLowerCase();
      if (!byName.has(key)) { const cat = { name: c.category, clues: [] }; byName.set(key, cat); cats.push(cat); }
      byName.get(key).clues.push(c);
    }
    let id = 0;
    const sizes = new Set();
    for (const cat of cats) {
      cat.clues.sort((x, y) => x.points - y.points);
      sizes.add(cat.clues.length);
      const seen = new Set();
      for (const c of cat.clues) {
        if (seen.has(c.points)) warnings.push(`${label}, ${cat.name}: two clues are worth ${c.points}.`);
        seen.add(c.points);
        c.id = `${rd[0]}${id++}`;
        c.category = cat.name;
      }
    }
    if (sizes.size > 1) warnings.push(`${label}: the categories do not all have the same number of clues.`);
    if (cats.length > 6) warnings.push(`${label} has ${cats.length} categories; 6 or fewer fit the TV best.`);
    const all = cats.flatMap((c) => c.clues);
    const ys = all.filter((c) => c.bonus === "Y").length;
    if (!ys && !all.some((c) => c.bonus !== "N")) warnings.push(`${label}: every square is Bonus N, so it has no bonus square.`);
    game.rounds[rd] = { cats };
  }
  return { errors, warnings, game };
}

function chooseBonus(game) {          // the Y squares of a round, or random ones among the squares not marked N
  const out = [];
  for (const rd of ["first", "second"]) {
    const R = game.rounds[rd];
    if (!R) continue;
    const all = R.cats.flatMap((c) => c.clues);
    const ys = all.filter((c) => c.bonus === "Y");
    if (ys.length) { out.push(...ys.map((c) => c.id)); continue; }
    out.push(...shuffle(all.filter((c) => c.bonus !== "N")).slice(0, RANDOM_BONUS[rd]).map((c) => c.id));
  }
  return out;
}

function chooseSheetIndex(book) {
  const i = book.sheets.findIndex((s) => {
    const head = (s.rows.find((r) => r && r.some((c) => String(c).trim())) || []).map((c) => String(c).trim().toLowerCase());
    return head.includes("round") && head.includes("answer");
  });
  return i < 0 ? 0 : i;
}
function parseCurrent() {
  S.parsed = null;
  if (!S.book) return;
  if (S.book.builtin && S.book.game) {
    S.parsed = { errors: [], warnings: [], game: S.book.game };
    return;
  }
  if (!S.book.sheets || !S.book.sheets.length) return;
  const sh = S.book.sheets[S.book.sheet] || S.book.sheets[0];
  S.parsed = parseSheet(sh.rows, new Set(S.media));
}

/* Ready-made games: games/index.json lists files, each file is {title, audience, game}. */
let CATALOG = null;
function selectBuiltin(item) {
  S.book = { file: item.title, loaded: "built-in", builtin: item.file, audience: item.audience, game: item.game };
  if (!LS.set(STORE + "book", S.book)) S.loadNote = ["This game could not be saved on this phone. It will still play until you leave the page."];
  else S.loadNote = null;
  S.media = [];
  LS.set(STORE + "media", S.media);
  parseCurrent();
  renderSetup();
}
async function loadCatalog() {
  try {
    const idx = await (await fetch("games/index.json")).json();
    const files = Array.isArray(idx) ? idx : (idx.games || []);
    const games = [];
    for (const entry of files) {
      const file = typeof entry === "string" ? entry : entry && entry.file;
      if (!file || file.indexOf("/") >= 0 || file.indexOf("\\") >= 0) continue;
      try {
        const data = await (await fetch("games/" + file)).json();
        const game = data.game || (data.rounds ? { rounds: data.rounds, final: data.final || null } : null);
        if (!game || !game.rounds || !game.rounds.first) continue;
        games.push({
          file,
          title: data.title || (entry && entry.title) || file,
          audience: data.audience || (entry && entry.audience) || "",
          game,
        });
      } catch (e) { /* skip a game file that failed to load */ }
    }
    CATALOG = games;
    S.catalogError = games.length ? null : "The ready-made games could not be loaded. You can still upload a spreadsheet.";
  } catch (e) {
    CATALOG = [];
    S.catalogError = "The ready-made games could not be loaded. You can still upload a spreadsheet.";
  }
  if (!S.role) renderSetup();
}

async function loadFiles(list) {
  const files = [...list];
  if (!files.length) return;
  const sheet = files.find((f) => SHEET_EXT.test(f.name));
  const media = files.filter((f) => IMG_EXT.test(f.name) || VID_EXT.test(f.name));
  const other = files.filter((f) => f !== sheet && !media.includes(f));
  const notes = [];
  toast("Reading ...", 10000);
  try {
    if (sheet) {
      const wb = XLSX.read(await sheet.arrayBuffer(), { cellDates: true });
      const book = {
        file: sheet.name, loaded: new Date().toLocaleString(), sheet: 0,
        sheets: wb.SheetNames.map((name) => ({
          name, rows: XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: "" }) })),
      };
      book.sheet = chooseSheetIndex(book);
      S.book = book;
      if (!LS.set("turks-quiz-show:book", book)) notes.push("The spreadsheet is too big to remember: load it again next time.");
    }
    if (media.length) {
      await DB.clear();
      for (const f of media) await DB.put(f.name.toLowerCase(), f);
      S.media = media.map((f) => f.name.toLowerCase());
      LS.set("turks-quiz-show:media", S.media);
      Object.values(S.urls).forEach((u) => URL.revokeObjectURL(u));
      S.urls = {};
      await preloadMedia();
      notes.push(`${media.length} photo / video file(s) loaded.`);
    } else if (sheet && S.media.length) {
      notes.push(`The ${S.media.length} photo / video file(s) loaded before are kept.`);
    }
    if (other.length) notes.push(`Not used: ${other.map((f) => f.name).join(", ")}`);
    if (!sheet && !media.length) notes.push("No spreadsheet or photo / video was picked.");
  } catch (e) {
    notes.push(`Could not read the files: ${e.message || e}.` +
      (sheet && /\.numbers$/i.test(sheet.name) ? " For a Numbers file: File > Advanced > Change File Type > Single File, or File > Export To > Excel." : ""));
  }
  $("#toast").hidden = true;
  S.loadNote = notes;
  parseCurrent();
  renderSetup();
}

async function preloadMedia() {
  try {
    for (const k of await DB.keys()) {
      if (S.urls[k]) continue;
      const blob = await DB.get(k);
      if (blob) S.urls[k] = URL.createObjectURL(blob);
    }
  } catch (e) { /* no IndexedDB (private window): media is not available */ }
}


// ------------------------------------------------------------------------------------------------ the game rules
function buildIndex() {
  S.index = {};
  if (!S.game) return;
  for (const R of Object.values(S.game.rounds)) for (const cat of R.cats) for (const c of cat.clues) S.index[c.id] = c;
  if (S.game.final) S.index.final = S.game.final;
}
const roundClues = (rd) => (S.game && S.game.rounds[rd] ? S.game.rounds[rd].cats.flatMap((c) => c.clues) : []);
const topValue = (rd) => Math.max(0, ...roundClues(rd).map((c) => c.points));
function roundDone() {
  const p = S.play;
  return p && !p.cur && (p.round === "first" || p.round === "second") && roundClues(p.round).every((c) => p.used.includes(c.id));
}
function nextRound(rd) {
  const order = ["first", "second", "final", "end"];
  for (let i = order.indexOf(rd) + 1; i < order.length; i++) {
    const r = order[i];
    if (r === "end" || (r === "final" ? S.game.final : S.game.rounds[r])) return r;
  }
  return "end";
}
function buzzerCounts() {     // how many buzzer phones each player / team has
  if (S.role === "one" || S.role === "tv") {
    const n = {};
    for (const c of S.conns) if (c.open && c.whatisRole === "player" && c.whatisPlayer != null) n[c.whatisPlayer] = (n[c.whatisPlayer] || 0) + 1;
    return n;
  }
  return S.counts || {};
}
function phones(i) { const n = buzzerCounts()[i] || 0; return n ? (n > 1 ? ` 📱×${n}` : " 📱") : ""; }
function buzzers() {          // the players who have a buzzer phone linked
  if (S.role === "one" || S.role === "tv") {
    return [...new Set(S.conns.filter((c) => c.open && c.whatisRole === "player" && c.whatisPlayer != null).map((c) => c.whatisPlayer))].sort();
  }
  return S.joined || [];
}
function lockoutEnabled() {  // setup switch. The host phone follows the TV's rules; the TV uses its own setting.
  if (S.role === "host" || S.role === "player") return !!(S.rules && S.rules.lockout);
  return !!S.settings.lockout;
}
function isLockedOut(i) {     // the host sat this player out of buzzing (not the brief early-buzz lock)
  if (!lockoutEnabled()) return false;
  const list = S.play && S.play.lockedOut;
  return Array.isArray(list) && list.includes(i);
}
function newBuzz(auto) { return { open: !!auto, winner: null, locked: {} }; }
function startTimer(t, secs) { t.timerSecs = secs; t.timerEnd = secs > 0 ? Date.now() + secs * 1000 : null; }
function activeTimer() {
  const p = S.play;
  if (!p) return null;
  if (p.round === "final" && p.final && p.final.stage === "clue") return p.final;
  if (p.cur && p.cur.stage === "clue") return p.cur;
  return null;
}

/* Every change to the game goes through apply (on the phone that owns the game: one or tv). */
function apply(a) {
  const p = S.play;
  if (!p || !S.game) return;
  const before = JSON.stringify(p);
  let changed = true;
  switch (a.type) {
    case "pick": {
      if (p.cur || p.used.includes(a.id) || !S.index[a.id] || p.round === "final" || p.round === "end") { changed = false; break; }
      const bonus = p.bonus.includes(a.id);
      clearBuzzRace();
      p.cur = { id: a.id, stage: bonus ? "bonus" : "clue", judged: {}, player: null, bet: null, timerEnd: null,
                buzz: newBuzz(!bonus && S.settings.buzzOpen === "auto" && buzzers().some((i) => !isLockedOut(i))) };
      if (p.cur.buzz.open) p.cur.buzz.openedAt = Date.now();
      if (!bonus) startTimer(p.cur, S.settings.timer);
      break;
    }
    case "openBuzz":
      if (!p.cur || p.cur.stage !== "clue" || p.cur.player != null) { changed = false; break; }
      clearBuzzRace();
      p.cur.buzz = Object.assign(p.cur.buzz || newBuzz(false), { open: true, winner: null, openedAt: Date.now() });
      break;
    case "buzz": {          // from a player's phone (the player is the phone's, never the message's)
      const c = p.cur, i = a.player;
      if (!c || c.stage !== "clue" || c.player != null || c.judged[i] || !c.buzz || c.buzz.winner != null || isLockedOut(i)) { changed = false; break; }
      const now = Date.now();
      let at = Number(a.at);                                // when it was pressed (the TV phone's clock), else now
      if (!Number.isFinite(at) || at > now || at < now - 3000) at = now;
      if (!c.buzz.open || at < (c.buzz.openedAt || 0) - 150) {   // too early (clocks can be a little apart): locked out a moment
        if (S.settings.buzzLock > 0 && !S.cands.some((x) => x.i === i)) c.buzz.locked[i] = now + S.settings.buzzLock; else changed = false;
        break;
      }
      if ((c.buzz.locked[i] || 0) > now) { changed = false; break; }
      at = Math.max(at, c.buzz.openedAt || 0);
      if (!S.cands.some((x) => x.i === i)) S.cands.push({ i, at, id: c.id });
      if (!S.candTimer) S.candTimer = setTimeout(decideBuzz, BUZZ_WAIT);   // the others' presses may still be on the way
      changed = false;
      break;
    }
    case "finalBet": {      // a player's private bet (until the clue is shown)
      const f = p.final;
      if (!f || f.stage !== "category" || !f.players.includes(a.player)) { changed = false; break; }
      const bet = Math.floor(Number(a.bet));
      if (!(bet >= 0 && bet <= p.scores[a.player])) { changed = false; break; }
      f.sub = f.sub || {};
      f.sub[a.player] = Object.assign(f.sub[a.player] || {}, { bet });
      break;
    }
    case "finalAnswer": {   // a player's private answer (until the question is shown)
      const f = p.final;
      if (!f || f.stage !== "clue" || !f.players.includes(a.player)) { changed = false; break; }
      f.sub = f.sub || {};
      f.sub[a.player] = Object.assign(f.sub[a.player] || {}, { answer: String(a.text || "").slice(0, 120) });
      break;
    }
    case "bonusBet":
      if (!p.cur || p.cur.stage !== "bonus") { changed = false; break; }
      p.cur.player = a.player; p.cur.bet = a.bet; p.cur.stage = "clue";
      startTimer(p.cur, S.settings.timer);
      break;
    case "reveal":
      if (!p.cur) { changed = false; break; }
      clearBuzzRace();
      p.cur.stage = "question"; p.cur.timerEnd = null;
      if (p.cur.buzz) p.cur.buzz.open = false;
      break;
    case "judge": {
      const c = p.cur;
      if (!c || c.stage === "bonus" || c.judged[a.player]) { changed = false; break; }
      clearBuzzRace();
      const val = c.bet != null ? c.bet : S.index[c.id].points;
      c.judged[a.player] = a.right ? "right" : "wrong";
      p.scores[a.player] += a.right ? val : -val;
      if (a.right) {
        const who = Number(a.player);
        if (Number.isInteger(who) && who >= 0 && who < p.scores.length) p.picker = who;   // they choose the next square
        c.stage = "question"; c.timerEnd = null; if (c.buzz) c.buzz.open = false;
      }
      else if (c.buzz && c.player == null) {                 // wrong: the buzzers open again for the others
        c.buzz.winner = null;
        c.buzz.open = buzzers().some((i) => !c.judged[i] && !isLockedOut(i));
        c.buzz.openedAt = Date.now();
      }
      break;
    }
    case "close":
      if (!p.cur) { changed = false; break; }
      clearBuzzRace();
      p.used.push(p.cur.id); p.cur = null;
      break;
    case "next":
      clearBuzzRace();
      if (p.cur) { p.used.push(p.cur.id); p.cur = null; }
      p.round = nextRound(p.round);
      if (p.round === "final") {
        p.final = { stage: "category", players: range(p.scores.length).filter((i) => p.scores[i] > 0),
                    bets: {}, judged: {}, sub: {}, timerEnd: null };
      }
      break;
    case "finalClue":
      if (!p.final) { changed = false; break; }
      p.final.stage = "clue";
      startTimer(p.final, S.settings.finalTimer);
      break;
    case "finalReveal":
      if (!p.final) { changed = false; break; }
      p.final.stage = "question"; p.final.timerEnd = null;
      break;
    case "finalJudge": {
      const f = p.final;
      if (!f || f.judged[a.player]) { changed = false; break; }
      f.bets[a.player] = a.bet; f.judged[a.player] = a.right ? "right" : "wrong";
      p.scores[a.player] += a.right ? a.bet : -a.bet;
      break;
    }
    case "end":
      p.cur = null; p.round = "end";
      break;
    case "adjust": {    // host typed a score, or nudged it. 0 and negatives are allowed.
      const i = Number(a.player);
      const score = Number(a.score);
      if (!Number.isInteger(i) || i < 0 || i >= p.scores.length) { changed = false; break; }
      if (!Number.isInteger(score) || score < -1000000 || score > 1000000) { changed = false; break; }
      if (p.scores[i] === score) { changed = false; break; }
      p.scores[i] = score;
      break;
    }
    case "settings": {
      const v = a.values || {};
      if (SKINS.some(([k]) => k === v.skin)) S.settings.skin = v.skin;
      for (const k of ["timer", "finalTimer", "buzzLock"]) if (Number.isFinite(v[k]) && v[k] >= 0 && v[k] <= 120000) S.settings[k] = v[k];
      if (v.buzzOpen === "host" || v.buzzOpen === "auto") S.settings.buzzOpen = v.buzzOpen;
      if (typeof v.oneBuzzer === "boolean") S.settings.oneBuzzer = v.oneBuzzer;
      saveSettings();
      applySkin(S.settings.skin);
      break;
    }
    case "timer": {
      const t = p.round === "final" ? p.final : p.cur;
      if (!t) { changed = false; break; }
      if (a.on) startTimer(t, (p.round === "final" ? S.settings.finalTimer : S.settings.timer) || (p.round === "final" ? 30 : 15));
      else t.timerEnd = null;
      break;
    }
    case "lockout": {   // host sat one player out of buzzing; scores and the final are left alone
      if (!S.settings.lockout) {
        if (Array.isArray(p.lockedOut) && p.lockedOut.length) { p.lockedOut = []; break; }
        changed = false; break;
      }
      const i = Number(a.player);
      if (!Number.isInteger(i) || i < 0 || i >= p.scores.length) { changed = false; break; }
      const cur = (Array.isArray(p.lockedOut) ? p.lockedOut : []).filter((x) => Number.isInteger(x) && x >= 0 && x < p.scores.length);
      if (!!a.on === cur.includes(i)) { changed = false; break; }
      p.lockedOut = (a.on ? cur.concat(i) : cur.filter((x) => x !== i)).sort((x, y) => x - y);
      break;
    }
    case "undo": {
      const keep = Array.isArray(p.lockedOut) ? p.lockedOut.slice() : [];
      const prev = S.history.pop();
      if (!prev) { toast("Nothing to undo."); return; }
      clearBuzzRace();                                 // a press still in the 250 ms window must not land on the restored clue
      S.play = JSON.parse(prev);
      S.play.lockedOut = keep;                         // a lock is not an undo step, and undo does not clear one
      savePlay(); renderAll(); broadcast();
      return;
    }
    default:
      changed = false;
  }
  if (!changed) return;
  if (!["timer", "buzz", "finalBet", "finalAnswer", "settings", "lockout"].includes(a.type)) { S.history.push(before); if (S.history.length > 60) S.history.shift(); }
  savePlay(); renderAll(); broadcast();
}

/* Drop a buzz race (a new clue, a new opening, or the clue is over) so a late press cannot win the next window. */
function clearBuzzRace() {
  S.cands = [];
  if (S.candTimer) { clearTimeout(S.candTimer); S.candTimer = null; }
}

/* The first to buzz: of the buzzes that arrived within BUZZ_WAIT, the one PRESSED first (not the first to arrive). */
function decideBuzz() {
  const cands = S.cands;
  S.cands = []; S.candTimer = null;
  const p = S.play, c = p && p.cur;
  if (!c || c.stage !== "clue" || c.player != null || !c.buzz || c.buzz.winner != null || !c.buzz.open) return;
  const ok = cands.filter((x) => x.id === c.id && !c.judged[x.i] && !isLockedOut(x.i)).sort((a, b) => a.at - b.at);
  if (!ok.length) return;
  c.buzz.winner = ok[0].i; c.buzz.open = false;
  buzzSound();
  savePlay(); renderAll(); broadcast();
}

/* A button press: the host's phone sends it to the TV phone; the others apply it here. */
function act(a) {
  if (S.role === "host") { sendToTV({ t: "act", a }); return; }
  apply(a);
}

// ------------------------------------------------------------------------------------------------ sound, video, keep awake
function mediaSession() {         // newer iPhones: this page plays media, so its beeps sound even with the phone on silent
  try { if (navigator.audioSession && navigator.audioSession.type !== "playback") navigator.audioSession.type = "playback"; }
  catch (e) { /* older phones: beeps follow the silent switch */ }
}
function unlockMedia() {          // called straight from a tap, so the phone lets sound and video play later
  mediaSession();
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!S.audio && AC) S.audio = new AC();
    if (S.audio) {
      if (S.audio.state === "suspended") S.audio.resume();
      const o = S.audio.createOscillator(), g = S.audio.createGain();
      g.gain.value = 0; o.connect(g); g.connect(S.audio.destination); o.start(); o.stop(S.audio.currentTime + 0.02);
    }
  } catch (e) { /* no sound: fine */ }
  const vid = $("#vid");
  const first = S.media.find((n) => VID_EXT.test(n) && S.urls[n]);
  if (first) {
    vid.muted = false; vid.src = S.urls[first];
    const pr = vid.play();
    if (pr) pr.then(() => { vid.pause(); vid.currentTime = 0; }).catch(() => {});
    S.shownKey = "-unlock-";
  }
}
function beep(freq, secs, type) {
  if (!S.audio || (S.role !== "one" && S.role !== "tv")) return;
  try {
    const o = S.audio.createOscillator(), g = S.audio.createGain(), t = S.audio.currentTime, d = secs || 0.7;
    o.type = type || "sine"; o.frequency.value = freq || 660;
    g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + d);
    o.connect(g); g.connect(S.audio.destination); o.start(t); o.stop(t + d);
  } catch (e) { /* fine */ }
}
function buzzSound() { beep(880, 0.35, "square"); }
async function keepAwake() {          // 1. the proper way (iOS 16.4+ in Safari, 18.4+ from the Home Screen)
  if ("wakeLock" in navigator) {
    try {
      if (!S.wake || S.wake.released) S.wake = await navigator.wakeLock.request("screen");
      stopAwakeVideo();
      return;
    } catch (e) { /* refused (older Home Screen apps): the backup below */ }
  }
  startAwakeVideo();                   // 2. the backup: a tiny silent video on a loop (works on many older devices)
}
function startAwakeVideo() {
  let v = $("#awake");
  if (!v) {
    v = h("video", { id: "awake", src: "awake.mp4", muted: true, loop: true, playsinline: true, "webkit-playsinline": true,
                     preload: "auto", "aria-hidden": "true" });
    v.muted = true;
    document.body.append(v);
  }
  if (v.paused) v.play().catch(() => {});
}
function stopAwakeVideo() { const v = $("#awake"); if (v && !v.paused) v.pause(); }
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") noteHidden();
  else onPageWake(false);   // unlock, or back from another app
});
window.addEventListener("pageshow", (e) => onPageWake(!!e.persisted));   // includes a page restored from bfcache
window.addEventListener("pagehide", () => { noteHidden(); releaseTvPeer(); });
window.addEventListener("online", () => onPageWake(false));
window.addEventListener("focus", () => onPageWake(false));

function setMedia(name, key) {           // the photo or video of the clue on the TV screen (synchronous: urls preloaded)
  if (key === S.shownKey) return;
  S.shownKey = key;
  const box = $("#clueMedia"), img = $("#img"), vid = $("#vid"), miss = $("#mediaMissing"), snd = $("#soundBtn");
  img.hidden = vid.hidden = miss.hidden = snd.hidden = true;
  box.classList.remove("on");
  if (!vid.paused) vid.pause();
  if (!name) return;
  box.classList.add("on");
  const url = S.urls[name.toLowerCase()];
  if (!url) { miss.textContent = `(the file ${name} is not loaded on this phone)`; miss.hidden = false; return; }
  if (VID_EXT.test(name)) {
    vid.hidden = false; vid.muted = false; vid.src = url; vid.currentTime = 0;
    const pr = vid.play();
    if (pr) pr.catch(() => {          // the phone blocked sound: play it silently and offer a tap for sound
      vid.muted = true;
      vid.play().catch(() => {});
      snd.hidden = false;
    });
  } else {
    img.src = url; img.hidden = false;
  }
}
$("#soundBtn").addEventListener("click", () => {
  const vid = $("#vid");
  vid.muted = false; vid.currentTime = 0; vid.play().catch(() => {});
  $("#soundBtn").hidden = true;
});
$("#vid").addEventListener("click", () => { const v = $("#vid"); if (v.paused) { v.currentTime = v.ended ? 0 : v.currentTime; v.play().catch(() => {}); } });

// ------------------------------------------------------------------------------------------------ the timer
setInterval(() => {
  const t = activeTimer();
  document.querySelectorAll(".timer").forEach((el) => {
    if (!t || !t.timerEnd) { el.hidden = true; return; }
    el.hidden = false;
    const end = t.timerEnd + (S.role === "host" ? S.clockOffset : 0);
    const left = end - Date.now();
    el.classList.toggle("up", left <= 0);
    el.querySelector("i").style.width = `${Math.max(0, Math.min(100, (left / (t.timerSecs * 1000)) * 100))}%`;
    el.querySelector("b").textContent = left > 0 ? Math.ceil(left / 1000) : "Time's up";
  });
  if (t && t.timerEnd && Date.now() >= t.timerEnd && S.beeped !== t.timerEnd && (S.role === "one" || S.role === "tv")) {
    S.beeped = t.timerEnd;
    beep();
  }
}, 200);

function applySkin(name) {
  document.documentElement.dataset.skin = SKINS.some(([k]) => k === name) ? name : "original";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#12131a";
}

// ------------------------------------------------------------------------------------------------ screens
function view(name) {
  for (const id of ["setup", "show", "host"]) $("#" + id).hidden = id !== name;
  document.body.dataset.view = name;
  document.body.style.overflow = name === "show" ? "hidden" : "";
  const home = $("#homeBtn");
  if (home) home.hidden = name === "setup";
  const sub = $("#hsub");
  if (sub) sub.textContent = name === "host" ? (S.role === "player" ? "Buzzer" : S.role === "hostview" ? "Host view" : "Host") : "Setup";
}
function renderAll() {
  voiceArm();
  if (S.role === "one" || S.role === "tv") renderShow();
  else if (S.role === "host") renderHost();
  else if (S.role === "hostview") renderHostView();
  else if (S.role === "player") renderPlayer();
  if (S.role === "host" || S.role === "hostview") fitLabels($("#host"));
  if (S.role !== "player") { const host = $("#host"); if (host) host.classList.remove("turned", "cw"); }
}
function face(i, list) {
  const pl = (list || players())[i] || {};
  const icon = playerIcon(pl, i);
  const name = (TEAM_ICONS.find(([mark]) => mark === icon) || [, "team icon"])[1];
  return h("div", { class: "face iconface", style: `background:${COLORS[i % COLORS.length]}`, role: "img", "aria-label": name, text: icon });
}

// ---------------- the TV screen
function renderShow() {
  const p = S.play, g = S.game;
  const n = p.scores.length;
  const hot = hotPlayer(), pick = pickPlayer();
  const judged = p.round === "final" && p.final ? p.final.judged : p.cur ? p.cur.judged : {};
  const bz = buzzers();
  $("#scores").classList.toggle("many", n >= 5);
  $("#scores").replaceChildren(...range(n).map((i) => {
    const out = p.round === "final" && p.final && !p.final.players.includes(i);
    return h("div", { class: `player${hot === i || pick === i ? " hot" : ""}${judged[i] ? " " + judged[i] : ""}${out ? " out" : ""}` },
      face(i), h("div", { class: "who" }, h("div", { class: "nm" }, pname(i), phones(i) ? h("span", { class: "phone", text: phones(i) }) : null),
        h("div", { class: "pts" + (p.scores[i] < 0 ? " neg" : ""), text: fmt(p.scores[i]) }),
        pick === i ? h("div", { class: "picknext", text: "👉 Picks next" }) : null));
  }));
  const cue = $("#buzzCue"), fres = $("#finalRes");
  cue.hidden = fres.hidden = true;
  const board = $("#board"), clue = $("#clue"), banner = $("#banner");
  board.hidden = clue.hidden = banner.hidden = true;
  const showBanner = (...kids) => { banner.hidden = false; banner.replaceChildren(...kids.filter((k) => k != null && k !== false)); setMedia(null, null); };

  if (p.round === "end") {
    const order = range(n).sort((a, b) => p.scores[b] - p.scores[a]);
    const best = p.scores[order[0]];
    const winners = order.filter((i) => p.scores[i] === best);
    showBanner(h("div", { class: "big-label", text: "Final scores" }),
      h("div", { class: "banner-main", text: winners.length > 1 ? "It's a tie!" : `${pname(winners[0])} wins!` }),
      h("div", { class: "ranks" }, order.map((i) => h("div", { class: "rank" + (winners.includes(i) ? " win" : "") },
        face(i), h("div", { text: pname(i) }), h("div", { class: "pts", text: fmt(p.scores[i]) })))));
  } else if (p.round === "final") {
    const f = p.final, fc = g.final;
    const sub = f.sub || {};
    const inLine = (key) => f.players.filter((i) => bz.includes(i))
      .map((i) => `${pname(i)} ${sub[i] && sub[i][key] != null && sub[i][key] !== "" ? "✓" : "…"}`).join("   ");
    if (f.stage === "category") {
      const phones = f.players.some((i) => bz.includes(i)), paper = f.players.some((i) => !bz.includes(i));
      showBanner(h("div", { class: "big-label", text: "Final" }), h("div", { class: "banner-main", text: fc.category }),
        h("div", { class: "banner-sub", text: !f.players.length ? T("Nobody has", "No team has") + " more than 0 points, so there is no final."
          : phones && !paper ? "Enter your bet on your phone (up to your score)"
          : phones ? "Bet on your phone, or write it down (up to your score)" : "Write down your bet (up to your score)" }),
        phones ? h("div", { class: "banner-sub", text: `Bets in:   ${inLine("bet")}` }) : null);
    } else {
      fillClue(`Final · ${fc.category}`, fc, f.stage === "question", "final");
      if (f.stage === "clue" && f.players.some((i) => bz.includes(i))) {
        fres.hidden = false; fres.textContent = `Answers in:   ${inLine("answer")}`;
      }
      if (f.stage === "question") {
        const done = f.players.filter((i) => f.judged[i]);
        if (done.length) {
          fres.hidden = false;
          fres.replaceChildren(...done.map((i) => h("div", { class: f.judged[i] === "right" ? "ok" : "err" },
            `${pname(i)}: ${sub[i] && sub[i].answer ? `"${sub[i].answer}"  ` : ""}${f.judged[i] === "right" ? "✓ +" : "✗ -"}${fmt(f.bets[i])}`)));
        }
      }
    }
  } else if (p.cur) {
    const c = S.index[p.cur.id];
    if (p.cur.stage === "bonus") {
      showBanner(h("div", { class: "bonus-word", text: "Bonus!" }), h("div", { class: "banner-sub", text: `${c.category} · ${c.points}` }),
        h("div", { class: "banner-sub", text: "How much will you bet?" }));
    } else {
      const label = p.cur.bet != null ? `${c.category} · Bonus: ${pname(p.cur.player)} bets ${fmt(p.cur.bet)}` : `${c.category} · ${c.points}`;
      fillClue(label, c, p.cur.stage === "question", c.id);
      const b = p.cur.buzz;
      if (b && p.cur.stage === "clue" && p.cur.player == null && bz.length) {
        if (b.winner != null) { cue.hidden = false; cue.className = "win"; cue.textContent = `${pname(b.winner)} buzzed first!`; }
        else if (b.open) { cue.hidden = false; cue.className = "open"; cue.textContent = "Buzz now!"; }
      }
    }
  } else if (roundDone()) {
    const nx = nextRound(p.round);
    showBanner(h("div", { class: "big-label", text: `End of the ${ROUND_NAME[p.round]}` }),
      h("div", { class: "banner-main", text: nx === "second" ? "Next: the second round" : nx === "final" ? "Next: the final" : "Last round done" }));
  } else {
    board.hidden = false;
    drawBoard(board);
    setMedia(null, null);
  }
  const ctl = $("#controls");
  ctl.hidden = S.role !== "one";
  ctl.classList.toggle("many", n >= 5);
  ctl.classList.toggle("scoreopen", S.role === "one" && !!S.ui.scoreEdit);
  if (S.role === "one") ctl.replaceChildren(...controlItems());
  renderVoiceBar();
  renderCode();
  fitShowText();
  fitScoreRow();
}

function fillClue(label, c, showQuestion, key) {
  const clue = $("#clue");
  clue.hidden = false;
  clue.classList.toggle("withmedia", !!c.media);
  $("#clueHead").textContent = label;
  const t = $("#clueText");
  t.textContent = c.answer;
  const len = c.answer.length;
  t.className = len < 40 ? "s" : len < 90 ? "m" : len < 160 ? "l" : "xl";
  const q = $("#clueQuestion");
  q.hidden = !showQuestion;
  q.textContent = c.question;
  setMedia(c.media || null, c.media ? key : null);
}

/* Shrink a label until it fits. Words may wrap only at spaces. */
function shrinkToFit(el, fits, minRatio) {
  if (!el) return;
  el.style.fontSize = "";
  const max = parseFloat(getComputedStyle(el).fontSize);
  if (!max) return;
  if (fits()) return;
  const min = Math.max(8, max * (minRatio == null ? 0.42 : minRatio));
  let lo = min, hi = max, best = min;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    el.style.fontSize = mid + "px";
    if (fits()) { best = mid; lo = mid; }
    else hi = mid;
    if (hi - lo < 0.4) break;
  }
  el.style.fontSize = best + "px";
}
function fitLabels(root) {
  if (!root) return;
  root.querySelectorAll(".cat, .hcat").forEach((cell) => {
    const label = cell.querySelector(".catlabel");
    if (!label || !cell.clientWidth || !cell.clientHeight) return;
    const roomH = cell.clientHeight - 1;
    shrinkToFit(label, () => label.scrollWidth <= label.clientWidth + 1 && label.scrollHeight <= roomH);
  });
}
function fitTiles(board) {
  board.querySelectorAll(".tile:not(.used):not(.empty)").forEach((el) => {
    if (!el.clientWidth) return;
    shrinkToFit(el, () => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1, 0.55);
  });
}
function fitsParent(el, box) {
  // A long word can hang past the label while the label's own box stays inside.
  if (el.scrollWidth > el.clientWidth + 1) return false;
  // These labels are overflow:visible and grow with their text, so a taller scrollHeight
  // is not clipped text. It runs a few pixels past clientHeight even when every line is
  // on screen, and the gap grows with the font size, which shrank clues toward the minimum.
  // A label that really clips still has to contain its own text.
  if (getComputedStyle(el).overflowY !== "visible" && el.scrollHeight > el.clientHeight + 1) return false;
  const cs = getComputedStyle(box);
  const br = box.getBoundingClientRect();
  const top = br.top + parseFloat(cs.paddingTop);
  const bottom = br.bottom - parseFloat(cs.paddingBottom);
  const left = br.left + parseFloat(cs.paddingLeft);
  const right = br.right - parseFloat(cs.paddingRight);
  const inside = (r) => r.top >= top - 1 && r.bottom <= bottom + 1 && r.left >= left - 1 && r.right <= right + 1;
  if (!inside(el.getBoundingClientRect())) return false;
  // The line boxes sit a few pixels outside the border box (the same gap as scrollHeight).
  // Count those, or a tight clue clips its last line.
  if (!el.childNodes.length) return true;
  const range = document.createRange();
  range.selectNodeContents(el);
  const tr = range.getBoundingClientRect();
  return (!tr.width && !tr.height) || inside(tr);
}
function verticallyIn(el, box) {
  if (!el || el.hidden) return true;
  const er = el.getBoundingClientRect();
  if (!er.height) return true;
  const cs = getComputedStyle(box);
  const br = box.getBoundingClientRect();
  return er.top >= br.top + parseFloat(cs.paddingTop)
    && er.bottom <= br.bottom - parseFloat(cs.paddingBottom);
}
/* Lines sharing one blue screen. A short clue keeps its size class. When the lines
   together are too tall, the clue shrinks first, so the heading, question, buzz cue
   and results keep their size. Only a line that still sticks out then shrinks, and
   only until that line itself fits. keep are things that are not resized (the final
   faces) but still have to stay inside the screen vertically. */
function fitCluster(els, box, keep) {
  const info = [];
  for (const el of els) {
    if (!el || el.hidden) continue;
    el.style.fontSize = "";
    const max = parseFloat(getComputedStyle(el).fontSize) || 0;
    if (max) info.push({ el, max, min: Math.max(8, max * 0.42) });
  }
  if (!info.length) return;
  const held = (keep || []).filter((el) => el && !el.hidden);
  const allFit = () => info.every((x) => fitsParent(x.el, box)) && held.every((el) => verticallyIn(el, box));
  if (allFit()) return;
  const largest = (x, hi, ok) => {
    x.el.style.fontSize = hi + "px";
    if (ok()) return hi;
    let lo = x.min, best = x.min;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      x.el.style.fontSize = mid + "px";
      if (ok()) { best = mid; lo = mid; }
      else hi = mid;
      if (hi - lo < 0.4) break;
    }
    return best;
  };
  const apply = (x, size) => {
    x.el.style.fontSize = "";
    if (size >= x.max - 0.4 && allFit()) return;
    x.el.style.fontSize = size + "px";
  };
  const text = info.find((x) => x.el.id === "clueText");
  const ordered = info.slice().sort((a, b) => b.max - a.max);
  const primary = text || ordered[0];
  if (primary) apply(primary, largest(primary, primary.max, allFit));
  ordered.forEach((x) => {
    if (x === primary || fitsParent(x.el, box)) return;
    apply(x, largest(x, x.max, () => fitsParent(x.el, box) && held.every((el) => verticallyIn(el, box))));
  });
  if (primary) apply(primary, largest(primary, primary.max, allFit));
}
function fitShowText() {
  const clue = $("#clue");
  if (clue && !clue.hidden) fitCluster(["#clueHead", "#clueText", "#clueQuestion", "#finalRes", "#buzzCue"].map($), clue);
  const banner = $("#banner");
  if (banner && !banner.hidden) fitCluster([...banner.querySelectorAll(".big-label, .banner-main, .banner-sub, .bonus-word")], banner, [...banner.querySelectorAll(".rank")]);
  const bar = $("#controls");
  if (bar && !bar.hidden) {
    const buttons = [...bar.querySelectorAll(".c")];
    buttons.forEach((b) => { b.style.fontSize = ""; b.style.paddingLeft = ""; b.style.paddingRight = ""; });
    if (bar.scrollWidth > bar.clientWidth + 1 && buttons.length) {
      const max = Math.max(...buttons.map((b) => parseFloat(getComputedStyle(b).fontSize) || 16));
      const pad = Math.max(...buttons.map((b) => parseFloat(getComputedStyle(b).paddingLeft) || 0));
      let lo = 11, hi = max, best = 11, bestPad = 4;
      const apply = (px, p) => buttons.forEach((b) => {
        b.style.fontSize = px + "px";
        b.style.paddingLeft = p + "px";
        b.style.paddingRight = p + "px";
      });
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        const p = Math.max(4, pad * (mid / max));
        apply(mid, p);
        if (bar.scrollWidth <= bar.clientWidth + 1) { best = mid; bestPad = p; lo = mid; }
        else hi = mid;
        if (hi - lo < 0.4) break;
      }
      apply(best, bestPad);
    }
  }
}
/* Keep the score cards clear of whatever sits on top of them: the link code, Home, and the menu.
   A control that is only above the cards (the big menu on an upright phone) does not narrow them. */
function fitScoreRow() {
  const scores = $("#scores");
  const show = $("#show");
  if (!scores || !show || show.hidden) return;
  const showR = show.getBoundingClientRect();
  const cards = [...scores.querySelectorAll(".player")];
  const band = cards.reduce((b, el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return b;
    return { top: Math.min(b.top, r.top), bottom: Math.max(b.bottom, r.bottom) };
  }, { top: Infinity, bottom: -Infinity });
  const overlaps = (el) => {
    if (!el || el.hidden || band.top === Infinity) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.top < band.bottom - 1 && r.bottom > band.top + 1;
  };
  const gap = 14;
  let left = 8;
  let right = 8;
  const code = $("#tvcode");
  if (overlaps(code)) left = Math.max(left, code.getBoundingClientRect().right - showR.left + gap);
  for (const el of [$("#homeBtn"), $("#menuBtn")]) {
    if (!overlaps(el)) continue;
    right = Math.max(right, showR.right - el.getBoundingClientRect().left + gap);
  }
  scores.style.marginLeft = left + "px";
  scores.style.marginRight = right + "px";
  fitPlayerNames();
}
/* One line if it fits at a readable size. Otherwise two lines. Ellipsis only if two lines still overflow. */
function fitPlayerNames() {
  document.querySelectorAll("#scores .nm").forEach((el) => {
    el.style.fontSize = "";
    el.style.whiteSpace = "nowrap";
    el.style.display = "block";
    el.style.webkitLineClamp = "unset";
    el.style.webkitBoxOrient = "";
    el.style.textOverflow = "clip";
    const max = parseFloat(getComputedStyle(el).fontSize) || 16;
    const oneLine = () => el.scrollWidth <= el.clientWidth + 0.5;
    if (!oneLine() && max > 11) {
      let lo = 11, hi = max, best = 11;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        el.style.fontSize = mid + "px";
        if (oneLine()) { best = mid; lo = mid; }
        else hi = mid;
        if (hi - lo < 0.35) break;
      }
      el.style.fontSize = best + "px";
    }
    if (oneLine()) return;
    el.style.whiteSpace = "normal";
    el.style.display = "-webkit-box";
    el.style.webkitBoxOrient = "vertical";
    el.style.webkitLineClamp = "2";
    let lo = 11, hi = max, best = 11;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      el.style.fontSize = mid + "px";
      const lh = parseFloat(getComputedStyle(el).lineHeight) || mid * 1.15;
      const fits = el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= lh * 2 + 2;
      if (fits) { best = mid; lo = mid; }
      else hi = mid;
      if (hi - lo < 0.35) break;
    }
    el.style.fontSize = best + "px";
  });
  document.querySelectorAll("#scores .pts").forEach((el) => {
    el.style.fontSize = "";
    shrinkToFit(el, () => el.scrollWidth <= el.clientWidth + 0.5, 0.5);
  });
}
let fitFrame = 0;
window.addEventListener("resize", () => {
  cancelAnimationFrame(fitFrame);
  fitFrame = requestAnimationFrame(() => {
    fitLabels($("#board"));
    fitTiles($("#board"));
    fitLabels($("#host"));
    fitShowText();
    fitScoreRow();
  });
});

function drawBoard(board) {
  const p = S.play, R = S.game.rounds[p.round];
  const rows = Math.max(...R.cats.map((c) => c.clues.length));
  board.style.gridTemplateColumns = `repeat(${R.cats.length}, minmax(0, 1fr))`;
  board.style.gridTemplateRows = `1.15fr repeat(${rows}, 1fr)`;
  const cells = [];
  R.cats.forEach((cat, ci) => cells.push(h("div", { class: `cat col${ci % 6}`, style: `grid-column:${ci + 1};grid-row:1` },
    h("span", { class: "catlabel", text: cat.name }))));
  R.cats.forEach((cat, ci) => {
    for (let r = 0; r < rows; r++) {
      const c = cat.clues[r];
      const pos = `grid-column:${ci + 1};grid-row:${r + 2}`;
      if (!c) { cells.push(h("div", { class: "tile empty", style: pos })); continue; }
      const used = p.used.includes(c.id);
      cells.push(h("button", { class: `tile col${ci % 6}` + (used ? " used" : ""), style: pos, text: used ? "" : c.points,
                               onclick: () => act({ type: "pick", id: c.id }) }));
    }
  });
  board.replaceChildren(...cells);
  fitLabels(board);
  fitTiles(board);
}

function hotPlayer() {          // the player answering now: the bonus player, or the first to buzz
  const c = S.play && S.play.cur;
  if (!c) return null;
  if (c.player != null) return c.player;
  return c.buzz && c.buzz.winner != null ? c.buzz.winner : null;
}
function pickPlayer() {         // the last player with a right answer picks the next square, while the board is up
  const p = S.play;
  if (!p || p.picker == null || p.cur || (p.round !== "first" && p.round !== "second") || roundDone()) return null;
  const i = Number(p.picker);
  return Number.isInteger(i) && i >= 0 && i < p.scores.length ? i : null;
}
/* A QR code drawn on this page (no image server). Byte mode, the smallest version
   that fits, error correction Q when it can, so a phone across the room can scan it. */
const QR_SPEC = {
  L: [null,
    [7, 1, 19, 0, 0], [10, 1, 34, 0, 0], [15, 1, 55, 0, 0], [20, 1, 80, 0, 0], [26, 1, 108, 0, 0],
    [18, 2, 68, 0, 0], [20, 2, 78, 0, 0], [24, 2, 97, 0, 0], [30, 2, 116, 0, 0], [18, 2, 68, 2, 69]],
  M: [null,
    [10, 1, 16, 0, 0], [16, 1, 28, 0, 0], [26, 1, 44, 0, 0], [18, 2, 32, 0, 0], [24, 2, 43, 0, 0],
    [16, 4, 27, 0, 0], [18, 4, 31, 0, 0], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44]],
  Q: [null,
    [13, 1, 13, 0, 0], [22, 1, 22, 0, 0], [18, 2, 17, 0, 0], [26, 2, 24, 0, 0], [18, 2, 15, 2, 16],
    [24, 4, 19, 0, 0], [18, 2, 14, 4, 15], [22, 4, 18, 2, 19], [20, 4, 16, 4, 17], [24, 6, 19, 2, 20]],
};
const QR_ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const QR_EC_BITS = { L: 1, M: 0, Q: 3 };
const QR_EXP = new Uint8Array(512), QR_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) { QR_EXP[i] = x; QR_LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) QR_EXP[i] = QR_EXP[i - 255];
})();
const qrMul = (a, b) => (a && b ? QR_EXP[QR_LOG[a] + QR_LOG[b]] : 0);
const qrRsCache = {};
function qrRsCoef(degree) {
  if (qrRsCache[degree]) return qrRsCache[degree];
  const coef = new Array(degree).fill(0);
  coef[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      coef[j] = qrMul(coef[j], root);
      if (j + 1 < degree) coef[j] ^= coef[j + 1];
    }
    root = qrMul(root, 2);
  }
  qrRsCache[degree] = coef;
  return coef;
}
function qrRsRemainder(coef, data) {
  const result = new Array(coef.length).fill(0);
  for (const b of data) {
    const factor = b ^ result[0];
    result.copyWithin(0, 1);
    result[result.length - 1] = 0;
    for (let i = 0; i < result.length; i++) result[i] ^= qrMul(coef[i], factor);
  }
  return result;
}
function qrUtf8(text) {
  const out = [];
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < text.length) {
      const n = text.charCodeAt(i + 1);
      if (n >= 0xDC00 && n <= 0xDFFF) { c = 0x10000 + ((c - 0xD800) << 10) + (n - 0xDC00); i++; }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xF0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}
function qrPick(len) {
  for (const level of ["Q", "M", "L"]) {
    for (let version = 1; version <= 10; version++) {
      const spec = QR_SPEC[level][version];
      const total = spec[1] * spec[2] + spec[3] * spec[4];
      const bits = 4 + (version <= 9 ? 8 : 16) + 8 * len;
      if (Math.ceil(bits / 8) <= total) return { level, version, spec, total };
    }
  }
  return null;
}
function qrDataBytes(raw, version, total) {
  const bits = [];
  const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  push(0b0100, 4);
  push(raw.length, version <= 9 ? 8 : 16);
  for (const b of raw) push(b, 8);
  const cap = total * 8;
  const term = Math.min(4, Math.max(0, cap - bits.length));
  if (term) push(0, term);
  while (bits.length % 8) bits.push(0);
  const pads = [0xEC, 0x11];
  let p = 0;
  while (bits.length + 8 <= cap) push(pads[p++ % 2], 8);
  const out = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    out.push(v);
  }
  return out;
}
function qrInterleave(codewords, spec) {
  const ecLen = spec[0], groups = [[spec[1], spec[2]]];
  if (spec[3]) groups.push([spec[3], spec[4]]);
  const coef = qrRsCoef(ecLen), blocks = [];
  let off = 0;
  for (const [count, len] of groups) {
    for (let i = 0; i < count; i++) {
      const data = codewords.slice(off, off + len);
      off += len;
      blocks.push({ data, ec: qrRsRemainder(coef, data) });
    }
  }
  const out = [], max = Math.max(...blocks.map((b) => b.data.length));
  for (let i = 0; i < max; i++) for (const b of blocks) if (i < b.data.length) out.push(b.data[i]);
  for (let i = 0; i < ecLen; i++) for (const b of blocks) out.push(b.ec[i]);
  return out;
}
function qrFormatBits(level, mask) {
  const data = (QR_EC_BITS[level] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}
function qrVersionBits(version) {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
  return (version << 12) | rem;
}
const QR_MASKS = [
  (x, y) => ((x + y) & 1) === 0,
  (x, y) => (y & 1) === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (((y >> 1) + Math.floor(x / 3)) & 1) === 0,
  (x, y) => ((x * y) % 2 + (x * y) % 3) === 0,
  (x, y) => (((x * y) % 2 + (x * y) % 3) & 1) === 0,
  (x, y) => ((((x + y) & 1) + (x * y) % 3) & 1) === 0,
];
function qrPenalty(grid) {
  const n = grid.length;
  let score = 0;
  const runs = (line) => {
    let s = 0, run = 1;
    for (let i = 1; i < line.length; i++) {
      if (line[i] === line[i - 1]) { run++; if (run === 5) s += 3; else if (run > 5) s += 1; }
      else run = 1;
    }
    return s;
  };
  const finderish = (line) => {
    let s = 0;
    for (let i = 0; i + 10 < line.length; i++) {
      const a = line.slice(i, i + 11).join("");
      if (a === "00001011101" || a === "10111010000") s += 40;
    }
    return s;
  };
  for (let y = 0; y < n; y++) score += runs(grid[y]) + finderish(grid[y]);
  for (let x = 0; x < n; x++) {
    const col = [];
    for (let y = 0; y < n; y++) col.push(grid[y][x]);
    score += runs(col) + finderish(col);
  }
  for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) {
    const v = grid[y][x];
    if (v === grid[y][x + 1] && v === grid[y + 1][x] && v === grid[y + 1][x + 1]) score += 3;
  }
  let dark = 0;
  for (const row of grid) for (const v of row) dark += v;
  score += 10 * Math.floor(Math.abs(dark * 100 / (n * n) - 50) / 5);
  return score;
}
function qrMatrix(text) {
  const raw = qrUtf8(String(text));
  const picked = qrPick(raw.length);
  if (!picked) return null;
  const { level, version, spec, total } = picked;
  const bytes = qrInterleave(qrDataBytes(raw, version, total), spec);
  const n = 17 + 4 * version;
  const grid = range(n).map(() => new Array(n).fill(0));
  const func = range(n).map(() => new Array(n).fill(false));
  const finder = (x0, y0) => {
    for (let dy = -1; dy <= 7; dy++) for (let dx = -1; dx <= 7; dx++) {
      const x = x0 + dx, y = y0 + dy;
      if (x < 0 || y < 0 || x >= n || y >= n) continue;
      const on = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6 &&
        (dx === 0 || dx === 6 || dy === 0 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4));
      grid[y][x] = on ? 1 : 0;
      func[y][x] = true;
    }
  };
  finder(0, 0); finder(n - 7, 0); finder(0, n - 7);
  for (let i = 0; i < n; i++) {
    if (!func[6][i]) { grid[6][i] = i % 2 === 0 ? 1 : 0; func[6][i] = true; }
    if (!func[i][6]) { grid[i][6] = i % 2 === 0 ? 1 : 0; func[i][6] = true; }
  }
  const pos = QR_ALIGN[version], last = pos.length - 1;
  for (let i = 0; i < pos.length; i++) for (let j = 0; j < pos.length; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
    const cx = pos[j], cy = pos[i];
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      grid[cy + dy][cx + dx] = Math.max(Math.abs(dx), Math.abs(dy)) !== 1 ? 1 : 0;
      func[cy + dy][cx + dx] = true;
    }
  }
  grid[n - 8][8] = 1; func[n - 8][8] = true;
  const reserve = (x, y) => { if (x >= 0 && y >= 0 && x < n && y < n) func[y][x] = true; };
  for (let i = 0; i <= 8; i++) { if (i !== 6) { reserve(8, i); reserve(i, 8); } }
  for (let i = 0; i < 8; i++) reserve(n - 1 - i, 8);
  for (let i = 0; i < 7; i++) reserve(8, n - 7 + i);
  if (version >= 7) {
    const bits = qrVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const on = (bits >>> i) & 1;
      const a = n - 11 + (i % 3), b = Math.floor(i / 3);
      grid[b][a] = on; func[b][a] = true;
      grid[a][b] = on; func[a][b] = true;
    }
  }
  const data = range(n).map(() => new Array(n).fill(0));
  let bitI = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < n; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? n - 1 - vert : vert;
        if (!func[y][x] && bitI < bytes.length * 8) {
          data[y][x] = (bytes[bitI >> 3] >> (7 - (bitI & 7))) & 1;
          bitI++;
        }
      }
    }
  }
  let best = null, bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const fn = QR_MASKS[mask];
    const painted = range(n).map((y) => range(n).map((x) => (func[y][x] ? grid[y][x] : data[y][x] ^ (fn(x, y) ? 1 : 0))));
    const bits = qrFormatBits(level, mask);
    const bit = (i) => (bits >>> i) & 1;
    for (let i = 0; i <= 5; i++) painted[i][8] = bit(i);
    painted[7][8] = bit(6); painted[8][8] = bit(7); painted[8][7] = bit(8);
    for (let i = 9; i < 15; i++) painted[8][14 - i] = bit(i);
    for (let i = 0; i < 8; i++) painted[8][n - 1 - i] = bit(i);
    for (let i = 8; i < 15; i++) painted[n - 15 + i][8] = bit(i);
    painted[n - 8][8] = 1;
    const score = qrPenalty(painted);
    if (score < bestScore) { bestScore = score; best = painted; }
  }
  return best;
}
function qrSvg(text) {
  const m = qrMatrix(text);
  if (!m) return null;
  const NS = "http://www.w3.org/2000/svg", n = m.length, q = 4, s = n + q * 2;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${s} ${s}`);
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.setAttribute("aria-hidden", "true");
  const bg = document.createElementNS(NS, "rect");
  bg.setAttribute("width", String(s)); bg.setAttribute("height", String(s)); bg.setAttribute("fill", "#fff");
  const path = document.createElementNS(NS, "path");
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (m[y][x]) d += `M${x + q} ${y + q}h1v1h-1z`;
  path.setAttribute("d", d); path.setAttribute("fill", "#111");
  svg.append(bg, path);
  return svg;
}
function joinUrl() {
  const base = location.origin + location.pathname;
  const code = String(S.code || "").trim().toUpperCase();
  return /^[A-Z]{4}$/.test(code) ? base + "?code=" + code : base;
}
function urlRoomCode() {
  try {
    const code = String(new URLSearchParams(location.search).get("code") || "").trim().toUpperCase();
    return /^[A-Z]{4}$/.test(code) ? code : "";
  } catch (e) { return ""; }
}
function showJoinQr() {
  const url = joinUrl();
  const box = $("#qrbig");
  if (box && box.dataset.url !== url) {
    box.dataset.url = url;
    const svg = qrSvg(url);
    box.replaceChildren(svg || h("div", { text: url }));
  }
  const bits = $("#qrbits");
  if (bits) bits.textContent = /^[A-Z]{4}$/.test(String(S.code || "")) ? S.code : "";
  const over = $("#qrover");
  if (over) over.hidden = false;
}
function closeJoinQr() {
  const over = $("#qrover");
  if (over) over.hidden = true;
}

function renderCode() {
  const el = $("#tvcode");
  const show = S.role === "tv" || S.role === "one";
  el.hidden = !show;
  if (!show) { closeJoinQr(); return; }
  const hosts = S.conns.filter((c) => c.open && c.whatisRole === "host").length;
  const bz = buzzers(), total = Object.values(buzzerCounts()).reduce((a, b) => a + b, 0);
  el.title = bz.length ? `Buzzers: ${bz.map((i) => pname(i) + phones(i)).join(", ")}` : "";
  const sig = {};                                  // each player's slowest buzzer phone (its round trip)
  for (const c of S.conns) if (c.open && c.whatisRole === "player" && c.whatisPlayer != null && c.rtt != null)
    sig[c.whatisPlayer] = Math.max(sig[c.whatisPlayer] || 0, c.rtt);
  const sigText = Object.keys(sig).map((i) => `${pname(+i)} ${sigMs(sig[i])}`).join(" · ");
  const statusText = hosts && S.tvStatus && S.tvStatus !== "ready" ? `host ✓ · ${S.tvStatus}` : (hosts ? "host ✓" : S.tvStatus);
  const lines = [h("div", { text: [statusText, total ? `${total} buzzer${total > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ") })];
  if (sigText) lines.push(h("div", { class: "sigs", text: sigText }));
  const url = joinUrl();
  const svg = qrSvg(url);
  const qrBtn = h("button", { type: "button", class: "qrhit", onclick: showJoinQr,
    "aria-label": "Enlarge the QR code so the room can scan to join" }, svg, h("span", { text: "Enlarge" }));
  el.replaceChildren(qrBtn, h("div", { class: "qrtext" }, "Code ", h("b", { text: S.code || "...." }), ...lines));
  if (show) syncOpenQr();
  renderBuzzRow();
  fitScoreRow();
}
function syncOpenQr() {
  const over = $("#qrover");
  if (!over || over.hidden) return;
  showJoinQr();
}
/* Under the scores once buzzer phones are part of this game: the TV-phone setup, or a one-phone
   game after a buzzer has joined. A later dropout stays on the row as "no phone". */
function buzzerRowOn() {
  return (S.role === "tv" || (S.role === "one" && S.sawBuzzer)) && !!S.play;
}
function renderBuzzRow() {
  const el = $("#bzrow");
  if (!el) return;
  const on = buzzerRowOn();
  el.hidden = !on;
  if (!on) { el.dataset.key = ""; return; }
  const counts = buzzerCounts();
  const key = range(S.play.scores.length).map((i) => `${i}:${counts[i] || 0}:${pname(i)}`).join("|");
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.replaceChildren(h("span", { class: "bzlabel", text: "Buzzers" }), ...range(S.play.scores.length).map((i) => {
    const n = counts[i] || 0;
    const connected = n > 0;
    const state = n > 1 ? `${n} phones` : connected ? "phone on" : "no phone";
    return h("span", { class: "bz " + (connected ? "on" : "off"),
      title: connected ? `${pname(i)} has a buzzer phone connected` : `${pname(i)} has no buzzer phone` },
      h("i", { "aria-hidden": "true" }),
      h("span", { class: "nm", text: pname(i) }),
      h("span", { class: "st", text: state }));
  }));
}
const sigMs = (ms) => (ms == null ? "" : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);

// ---------------- the buttons (bottom of the TV screen in one-phone mode; the host's phone when linked)
const SCORE_CAP = 1000000;
function readExact(raw) {
  const s = String(raw == null ? "" : raw).trim();
  if (!/^-?\d+$/.test(s)) return null;
  const v = Number(s);
  if (v < -SCORE_CAP || v > SCORE_CAP) return null;
  return v;
}
function commitScore(i, raw) {
  const v = readExact(raw);
  if (v == null) { toast("Type a whole number, including 0 or a negative."); return; }
  if (!S.play || v === S.play.scores[i]) return;
  act({ type: "adjust", player: i, score: v });
}
function nudgeScore(i, delta, input) {
  if (!S.play) return;
  const typed = input ? readExact(input.value) : null;
  const base = typed == null ? Number(S.play.scores[i]) || 0 : typed;
  const next = Math.max(-SCORE_CAP, Math.min(SCORE_CAP, base + delta));
  if (next === S.play.scores[i]) return;
  act({ type: "adjust", player: i, score: next });
}
function scoreLine(i) {
  const input = h("input", { type: "number", inputmode: "numeric", "aria-label": `Score for ${pname(i)}`,
    value: String(S.play.scores[i]),
    onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); commitScore(i, e.currentTarget.value); } },
    onfocusout: (e) => {
      const to = e.relatedTarget;
      const row = e.currentTarget.closest && e.currentTarget.closest(".scoreline");
      if (to && to.classList && to.classList.contains("step") && row && to.closest && to.closest(".scoreline") === row) return;
      commitScore(i, e.currentTarget.value);
    } });
  return h("div", { class: "scoreline", "data-player": String(i) },
    h("span", { class: "sn", text: pname(i) }),
    h("button", { type: "button", class: "step", "aria-label": `Subtract 100 from ${pname(i)}`,
      onclick: () => nudgeScore(i, -100, input) }, "−100"),
    input,
    h("button", { type: "button", class: "step", "aria-label": `Add 100 to ${pname(i)}`,
      onclick: () => nudgeScore(i, 100, input) }, "+100"));
}
function scoreEditor() {
  const p = S.play;
  if (!p || !p.scores) return null;
  const open = !!S.ui.scoreEdit;
  const toggleScores = (e) => {
    // A pointer press commits a focused score first. The press itself closes the drawer,
    // so the redraw from that commit does not swallow the tap.
    if (e.type === "click" && e.detail) return;
    if (e.type === "pointerdown") {
      e.preventDefault();
      const field = document.querySelector(".scoreedit input:focus");
      S.ui.scoreEdit = !S.ui.scoreEdit;
      if (field) {
        const i = Number(field.closest(".scoreline") && field.closest(".scoreline").getAttribute("data-player"));
        const before = S.play && S.play.scores[i];
        if (Number.isInteger(i)) commitScore(i, field.value);
        if (!S.play || S.play.scores[i] === before) renderAll();
        return;
      }
      renderAll();
      return;
    }
    S.ui.scoreEdit = !S.ui.scoreEdit;
    renderAll();
  };
  const toggle = h("button", { type: "button", class: "btn small scoretoggle",
    "aria-expanded": open ? "true" : "false",
    onpointerdown: toggleScores, onclick: toggleScores },
    open ? "Close scores" : "Edit scores");
  if (!open) return h("div", { class: "scoreedit" }, toggle);
  return h("div", { class: "scoreedit open" }, toggle,
    h("div", { class: "scoredrawer" }, range(p.scores.length).map(scoreLine)));
}
function lockoutBar() {
  const p = S.play;
  if (!lockoutEnabled() || !p || p.round === "end" || !p.scores) return null;
  const locked = new Set(p.lockedOut || []);
  return h("div", { class: "locks" },
    h("span", { class: "locklabel", text: "Block" }),
    range(p.scores.length).map((i) => {
      const on = locked.has(i);
      return h("button", { type: "button", class: "c lock" + (on ? " on" : ""), "data-player": String(i),
        "aria-pressed": on ? "true" : "false",
        "aria-label": on ? `Unlock ${pname(i)}` : `Lock ${pname(i)}`,
        title: on ? `Let ${pname(i)} buzz again` : `Block ${pname(i)} from buzzing. Only you can see this.`,
        onclick: () => act({ type: "lockout", player: i, on: !on }) },
        pname(i));
    }));
}
function controlItems() {
  const p = S.play, items = [];
  const pack = (list) => {
    if (S.role === "one") list.unshift(scoreEditor());
    const bar = lockoutBar();
    if (!bar) return list;
    if (S.role === "host") list.unshift(bar);
    else list.push(bar);
    return list;
  };
  const B = (text, a, cls, dis) => h("button", { class: "c " + (cls || ""), disabled: dis, onclick: () => act(a) }, text);
  if (!(p.cur && p.cur.stage === "bonus")) S.ui.bonusPlayer = null;
  if (p.round === "end") {
    items.push(S.role === "host" ? h("button", { class: "c go", onclick: () => leaveGame(false) }, "Disconnect")
                                 : h("button", { class: "c go", onclick: () => leaveGame(true) }, "New game / setup"));
    return pack(items);
  }
  if (p.round === "final") {
    const f = p.final;
    if (f.stage === "category") {
      if (f.players.length) items.push(B("Show clue", { type: "finalClue" }, "go"));
      else items.push(B("Final scores", { type: "end" }, "go"));
    } else if (f.stage === "clue") {
      items.push(B("Show question", { type: "finalReveal" }, "go"));
      if (!f.timerEnd) items.push(B("Start timer", { type: "timer", on: true }));
    } else {
      for (const i of f.players) items.push(finalJudgeItem(i));
      const all = f.players.every((i) => f.judged[i]);
      items.push(B("Final scores", { type: "end" }, all ? "go" : ""));
    }
    return pack(items);
  }
  if (p.cur) {
    const c = p.cur;
    if (c.stage === "bonus") return pack([bonusItem()]);
    const b = c.buzz;
    const canOpen = c.stage === "clue" && c.player == null && b && !b.open && b.winner == null && buzzers().some((i) => !c.judged[i] && !isLockedOut(i));
    if (canOpen) items.push(B("Open buzzers", { type: "openBuzz" }, "buzzopen pair"));   // green, beside Show question
    if (c.stage === "clue" && c.player == null && !buzzers().length && S.role !== "host")   // the host's card says it too
      items.push(h("span", { class: "note", text: "No buzzer phones joined" }));
    if (c.stage !== "question") items.push(B("Show question", { type: "reveal" },
      canOpen ? "pair" : b && b.winner == null && b.open ? "" : "go"));   // grey while Open buzzers is the next tap
    let who = c.player != null ? [c.player] : range(p.scores.length);
    if (b && b.winner != null) who = [b.winner, ...who.filter((i) => i !== b.winner)];
    for (const i of who) items.push(judgeItem(i, c));
    if (c.stage === "clue") items.push(c.timerEnd ? B("Stop timer", { type: "timer", on: false }) : B("Start timer", { type: "timer", on: true }));
    items.push(B("Board", { type: "close" }, c.stage === "question" ? "go" : ""));
    return pack(items);
  }
  if (roundDone()) {
    const nx = nextRound(p.round);
    items.push(B(nx === "second" ? "Start the second round" : nx === "final" ? "Go to the final" : "Final scores", { type: "next" }, "go"));
    return pack(items);
  }
  if (S.role === "one") {
    const pick = pickPlayer();
    items.push(h("span", { class: "note", text: pick != null ? `${pname(pick)} picks: tap a square` : "Tap a square" }));
  }
  return pack(items);
}
function judgeItem(i, c) {
  const res = c.judged[i];
  return h("div", { class: "judge" }, h("span", { text: pname(i) }),
    res ? h("span", { class: "res " + (res === "right" ? "ok" : "err"), text: res === "right" ? "✓ right" : "✗ wrong" })
        : [h("button", { class: "c ok", onclick: () => act({ type: "judge", player: i, right: true }) }, "✓"),
           h("button", { class: "c no", onclick: () => act({ type: "judge", player: i, right: false }) }, "✗")]);
}
function bonusItem() {
  const p = S.play;
  const sel = S.ui.bonusPlayer;
  const max = sel != null ? Math.max(p.scores[sel], topValue(p.round)) : null;
  const input = h("input", { type: "number", inputmode: "numeric", min: 0, placeholder: max != null ? `0 to ${max}` : "bet" });
  const ok = () => {
    if (S.ui.bonusPlayer == null) return toast("First tap who found the bonus.");
    const pl = S.ui.bonusPlayer, mx = Math.max(p.scores[pl], topValue(p.round));
    const bet = parseInt(input.value, 10);
    if (!(bet >= 0 && bet <= mx)) return toast(`${pname(pl)} can bet 0 to ${fmt(mx)}.`);
    S.ui.bonusPlayer = null;
    act({ type: "bonusBet", player: pl, bet });
  };
  return h("div", { class: "judge" }, h("span", { text: "Who?" }),
    range(p.scores.length).map((i) => h("button", { class: "c" + (sel === i ? " on" : ""),
      onclick: () => { S.ui.bonusPlayer = i; renderAll(); } }, pname(i))),
    input, h("button", { class: "c go", onclick: ok }, "Bet"));
}
function finalJudgeItem(i) {
  const f = S.play.final, res = f.judged[i];
  if (res) return h("div", { class: "judge" }, h("span", { text: pname(i) }),
    h("span", { class: "res " + (res === "right" ? "ok" : "err"), text: `${res === "right" ? "✓ +" : "✗ -"}${fmt(f.bets[i])}` }));
  const sub = (f.sub || {})[i] || {};
  const input = h("input", { type: "number", inputmode: "numeric", min: 0, placeholder: "bet", value: sub.bet != null ? sub.bet : null });
  const go = (right) => {
    const max = S.play.scores[i];
    const bet = parseInt(input.value, 10);
    if (!(bet >= 0 && bet <= max)) return toast(`${pname(i)} can bet 0 to ${fmt(max)}.`);
    act({ type: "finalJudge", player: i, bet, right });
  };
  return h("div", { class: "judge" }, h("span", { text: pname(i) }),
    sub.answer ? h("span", { class: "said", text: `"${sub.answer}"` }) : null, input,
    h("button", { class: "c ok", onclick: () => go(true) }, "✓"), h("button", { class: "c no", onclick: () => go(false) }, "✗"));
}

// ---------------- the menu (TV screen ☰ and the host's buttons)
function openMenu() {
  const close = () => { $("#modal").hidden = true; };
  const item = (text, fn) => h("button", { class: "btn", onclick: () => { close(); fn(); } }, text);
  const p = S.play;
  const canSkip = p && (p.round === "first" || p.round === "second" || p.round === "final");
  const sheet = h("div", { class: "sheet" }, h("h3", { text: "Menu" }),
    item("Undo the last step", () => act({ type: "undo" })),
    item("Change scores ...", adjustScores),
    item("Settings (skin, timer, buzzers) ...", gameSettings),
    (S.role === "host" || S.role === "one") ? item("Answers by voice ...", voiceSheet) : null,
    canSkip ? item(p.round === "final" ? "Skip to the final scores" : `Skip to the ${ROUND_NAME[nextRound(p.round)] || "end"}`,
      () => { if (confirm("Skip the rest of this round?")) act(p.round === "final" ? { type: "end" } : { type: "next" }); }) : null,
    item(S.role === "host" ? "Disconnect (back to setup)" : "Back to setup (the game is kept)", () => leaveGame(false)),
    item("All Turk's Puzzles", () => askLeave(() => { location.href = "../"; }, {
      title: "Leave this game?",
      body: "You'll go to all of Turk's Puzzles. Your saved game stays on this phone.",
      leaveLabel: "Leave",
    })),
    h("button", { class: "btn", onclick: close }, "Close"));
  $("#modal").replaceChildren(sheet);
  $("#modal").hidden = false;
}
$("#menuBtn").addEventListener("click", openMenu);
$("#modal").addEventListener("click", (e) => {
  if (e.target.id !== "modal") return;
  $("#modal").hidden = true;
  if (typeof VOICE !== "undefined" && VOICE.sheet) { VOICE.sheet = false; voiceArm(); }
});

/* Settings that can change during a game.  The TV phone keeps them; the host's phone sends its changes there. */
function gameSettings() {
  const cur = S.role === "host" ? S.rules : S.settings;
  const sel = (val, opts) => h("select", {}, opts.map(([v, t]) => h("option", { value: v, selected: String(v) === String(val), text: t })));
  const f = {
    skin: sel(cur.skin || "original", SKINS),
    timer: sel(cur.timer || 0, [[0, "Off"], [10, "10 seconds"], [15, "15 seconds"], [20, "20 seconds"], [30, "30 seconds"], [45, "45 seconds"], [60, "60 seconds"]]),
    finalTimer: sel(cur.finalTimer || 0, [[0, "Off"], [30, "30 seconds"], [45, "45 seconds"], [60, "60 seconds"], [90, "90 seconds"]]),
    buzzOpen: sel(cur.buzzOpen || "host", [["host", "when the host taps Open buzzers"], ["auto", "automatically when the clue appears"]]),
    buzzLock: sel(cur.buzzLock == null ? 500 : cur.buzzLock, [[0, "no lockout"], [250, "0.25 second"], [500, "0.5 second"], [1000, "1 second"]]),
    oneBuzzer: sel(cur.oneBuzzer ? "one" : "any", [["any", "any number"], ["one", "one"]]),
  };
  const save = () => {
    const values = { skin: f.skin.value, timer: +f.timer.value, finalTimer: +f.finalTimer.value, buzzOpen: f.buzzOpen.value,
                     buzzLock: +f.buzzLock.value, oneBuzzer: f.oneBuzzer.value === "one" };
    $("#modal").hidden = true;
    act({ type: "settings", values });
  };
  const row = (label, el) => h("div", { class: "srow" }, h("span", { text: label }), el);
  $("#modal").replaceChildren(h("div", { class: "sheet" }, h("h3", { text: "Settings" }),
    row("Skin", f.skin), row("Clue timer", f.timer), row("Final timer", f.finalTimer),
    row("Buzzers open", f.buzzOpen), row("Early-buzz lockout", f.buzzLock), row("Buzzer phones per player / team", f.oneBuzzer),
    h("div", { class: "muted", style: "margin:6px 0", text: "A new timer setting starts with the next clue. The number of players / teams cannot change during a game." }),
    h("div", { class: "row" }, h("button", { class: "btn go", onclick: save }, "Save"),
      h("button", { class: "btn", onclick: () => { $("#modal").hidden = true; } }, "Cancel"))));
  $("#modal").hidden = false;
}

function adjustScores() {
  const p = S.play;
  const inputs = range(p.scores.length).map((i) => h("input", { type: "number", inputmode: "numeric", value: p.scores[i] }));
  const save = () => {
    inputs.forEach((inp, i) => {
      const v = parseInt(inp.value, 10);
      if (Number.isFinite(v) && v !== S.play.scores[i]) act({ type: "adjust", player: i, score: v });
    });
    $("#modal").hidden = true;
  };
  $("#modal").replaceChildren(h("div", { class: "sheet" }, h("h3", { text: "Change scores" }),
    range(p.scores.length).map((i) => h("div", { class: "prow" }, face(i), h("span", { style: "flex:1", text: pname(i) }), inputs[i])),
    h("div", { class: "row" }, h("button", { class: "btn go", onclick: save }, "Save"),
      h("button", { class: "btn", onclick: () => { $("#modal").hidden = true; } }, "Cancel"))));
  $("#modal").hidden = false;
}

function linkHintNode() {
  if (!S.linkHint || (S.hostConn && S.hostConn.open)) return null;
  return h("p", { class: "linkhint", text: S.linkHint });
}
// ---------------- the host's phone, linked
function renderHost() {
  const el = $("#host");
  el.classList.remove("buzzer");
  el.classList.add("remote");                     // sideways layout (quiz-show.css #host.remote)
  // upright: title, then the link status; sideways: title, status and Menu on one line
  const kids = [h("div", { class: "hhead" }, h("b", { class: "htitle", text: "Turk's Quiz Show · host" }),
    h("div", { class: "status" }, S.hostStatus, h("span", { class: "sig", text: sigLine() }),
      S.hostConn && S.hostConn.open ? null : h("button", { class: "btn small", style: "margin-left:8px",
        onclick: () => manualReconnect() }, "Reconnect")),
    h("button", { class: "btn small hmenu", onclick: openMenu }, "☰ Menu"),
    linkHintNode())];
  const p = S.play;
  if (!p || !S.game) {
    kids.push(h("p", { class: "muted", text: "Waiting for the TV phone ..." }));
    el.replaceChildren(...kids, h("a", { class: "dash", href: "../" }, "All Turk's Puzzles"));
    return;
  }
  const hot = hotPlayer(), pick = pickPlayer(), bz = buzzers(), left = [];
  const vnote = voiceBanner();
  if (vnote) left.push(vnote);
  left.push(h("div", { class: "hscores" }, range(p.scores.length).map((i) =>
    h("div", { class: "hscore" + (hot === i || pick === i ? " hot" : "") + (isLockedOut(i) ? " locked" : ""), style: `--pc:${COLORS[i]}` },
      h("span", { class: "hn" }, face(i), h("span", { text: (pick === i ? "👉 " : "") + pname(i) + phones(i) })),
      pick === i ? h("span", { class: "picknext", text: "Picks next" }) : null,
      isLockedOut(i) ? h("span", { class: "locktag", text: "locked out" }) : null,
      h("b", { text: fmt(p.scores[i]) })))),
    scoreEditor());
  const card = (label, c, extra) => h("div", { class: "qcard" }, h("div", { class: "lbl", text: label }),
    h("div", { class: "clue", text: c.answer }),
    c.media ? h("div", { class: "media", text: `${VID_EXT.test(c.media) ? "🎬 video" : "📷 photo"}: ${c.media}` }) : null,
    h("div", { class: "q" }, h("small", { text: "The question (only on your phone until you show it)" }), c.question),
    extra || null, h("div", { class: "timer", hidden: true }, h("i"), h("b")));
  if (p.round === "end") {
    left.push(h("div", { class: "qcard" }, h("div", { class: "lbl", text: "Game over" })));
  } else if (p.round === "final") {
    const f = p.final, sub = f.sub || {};
    const ins = f.players.filter((i) => bz.includes(i)).map((i) => {
      const s = sub[i] || {};
      return `${pname(i)}: bet ${s.bet != null ? "✓" : "…"}${f.stage !== "category" ? `, answer ${s.answer ? "✓" : "…"}` : ""}`;
    }).join(" · ");
    left.push(card(`Final · ${S.game.final.category}`, S.game.final,
      h("div", {}, h("div", { class: "muted", text: f.stage === "category" ? "The TV shows the category only." :
        f.stage === "clue" ? "The TV shows the clue." : "The TV shows the question." }),
        ins ? h("div", { class: "muted", text: `From the players' phones: ${ins}` }) : null)));
  } else if (p.cur) {
    const c = S.index[p.cur.id], b = p.cur.buzz;
    const buzzLine = p.cur.player != null || p.cur.stage !== "clue" ? null
      : !bz.length ? h("div", { class: "muted", text: "No buzzer phones joined" })
      : !b ? null
      : b.winner != null ? h("div", { class: "ok", text: `🔔 ${pname(b.winner)} buzzed first` })
      : h("div", { class: "muted", text: b.open ? "Buzzers are open" : "Buzzers are closed: tap Open buzzers after reading the clue" });
    left.push(card(`${c.category} · ${p.cur.bet != null ? `Bonus: ${pname(p.cur.player)} bets ${fmt(p.cur.bet)}` : c.points}`, c,
      p.cur.stage === "bonus" ? h("div", { class: "warn", text: "Bonus square! The TV shows only BONUS until the bet is in." }) : buzzLine));
  } else if (roundDone()) {
    left.push(h("div", { class: "qcard" }, h("div", { class: "lbl", text: `End of the ${ROUND_NAME[p.round]}` })));
  } else {
    const R = S.game.rounds[p.round];
    const rows = Math.max(...R.cats.map((c) => c.clues.length));
    const grid = h("div", { class: "hboard", style: `grid-template-columns:repeat(${R.cats.length},minmax(0,1fr))` });
    R.cats.forEach((cat) => grid.append(h("div", { class: "hcat" }, h("span", { class: "catlabel", text: cat.name }))));
    for (let r = 0; r < rows; r++) R.cats.forEach((cat) => {
      const c = cat.clues[r];
      if (!c) { grid.append(h("div")); return; }
      const used = p.used.includes(c.id);
      grid.append(h("button", { class: "htile" + (used ? " used" : ""), disabled: used, onclick: () => act({ type: "pick", id: c.id }) },
        c.points, p.bonus.includes(c.id) && !used ? h("span", { class: "star", text: "★" }) : null));
    });
    const who = pickPlayer();
    left.push(h("div", { class: "muted", text: `${ROUND_NAME[p.round][0].toUpperCase()}${ROUND_NAME[p.round].slice(1)} · ${who != null ? `👉 ${pname(who)} picks: tap the square` : "tap the square the player picks"} (★ = bonus)` }), grid);
  }
  left.push(h("a", { class: "dash", href: "../" }, "All Turk's Puzzles"));
  const ctl = controlItems();
  kids.push(h("div", { class: "hmain" + (ctl.length ? "" : " noctl") }, h("div", { class: "hleft" }, left),
    h("div", { class: "ctl" + (p.scores.length >= 5 ? " many" : "") }, ctl)));
  el.replaceChildren(...kids);
}

// ---------------- a player's phone: the buzzer, and the private final bet and answer
function renderPlayer() {
  const p = S.play, me = S.myPlayer;
  const tvNow = Date.now() - S.clockOffset;                     // the TV phone's clock
  const c = p && p.cur, f = p && p.final;
  const lockedFor = c && c.buzz && me != null ? (c.buzz.locked[me] || 0) - tvNow : 0;
  // redraw only when something this screen shows has changed (so typing is not wiped out)
  const key = JSON.stringify([S.hostStatus, S.linkHint, !!(S.hostConn && S.hostConn.open), me, !!S.game, p && p.round, p && p.scores, p && p.picker,
    c && [c.id, c.stage, c.player, c.judged[me], c.buzz && [c.buzz.open, c.buzz.winner]], lockedFor > 0,
    f && [f.stage, f.players, (f.sub || {})[me], f.judged[me]], me == null ? S.counts : null, S.rules, players().map((x) => x && [x.name, x.icon])]);
  if (key === S.playerKey) { fitBuzz(); return; }
  S.playerKey = key;
  const el = $("#host");
  el.classList.remove("remote");
  el.classList.add("buzzer");
  const kids = [h("div", { class: "row" }, h("b", { style: "font-size:22px", text: "Turk's Quiz Show · buzzer" }), h("span", { style: "flex:1" }),
    me != null && p ? h("button", { class: "btn small", onclick: () => { S.myPlayer = null; LS.del("turks-quiz-show:myplayer"); S.playerKey = null; renderPlayer(); } }, "Change player") : null,
    h("button", { class: "btn small", onclick: () => leaveGame(false) }, "Leave"))];
  kids.push(h("div", { class: "status" }, S.hostStatus, h("span", { class: "sig", text: sigLine() }),
    S.hostConn && S.hostConn.open ? null : h("button", { class: "btn small", style: "margin-left:8px",
      onclick: () => manualReconnect() }, "Reconnect")));
  const hint = linkHintNode();
  if (hint) kids.push(hint);
  if (!p || !S.game) { kids.push(h("p", { class: "muted", text: "Waiting for the TV phone ..." })); el.replaceChildren(...kids, h("a", { class: "dash", href: "../" }, "All Turk's Puzzles")); fitBuzz(); return; }
  if (me == null) {
    kids.push(h("h2", { text: T("Who are you?", "Which team are you on?") }), ...range(p.scores.length).map((i) => {
      const n = buzzerCounts()[i] || 0, taken = S.rules.oneBuzzer && n > 0;
      return h("button", { class: "btn pickme", disabled: taken,
        onclick: () => { S.myPlayer = i; LS.set("turks-quiz-show:myplayer", i); sendToTV({ t: "claim", player: i }); S.playerKey = null; renderPlayer(); } },
        face(i), h("span", { text: pname(i) + (taken ? "   (has its buzzer)" : n ? `   (${n} phone${n > 1 ? "s" : ""})` : "") }));
    }));
    el.replaceChildren(...kids, h("a", { class: "dash", href: "../" }, "All Turk's Puzzles"));
    fitBuzz();
    return;
  }
  kids.push(h("div", { class: "me" }, face(me), h("div", {}, h("div", { class: "nm", text: pname(me) }),
    h("div", { class: "pts" + (p.scores[me] < 0 ? " neg" : ""), text: fmt(p.scores[me]) }))));
  const box = (cls, text, onTap, words) => {               // words: the clue, or the response once it is revealed
    const faceClass = String(cls).split(" ")[0];
    const b = h("button", { type: "button", class: `buzz ${cls}${words ? " has" : ""}`, disabled: faceClass === "locked" && !onTap,
      onpointerdown: onTap ? (e) => { e.preventDefault(); onTap(e); } : null },
      words ? h("div", { class: "bt" }, text ? h("div", { class: "bl", text }) : null, h("div", { class: "bw", text: words })) : text);
    return ["ready", "open", "first", "locked"].includes(faceClass) ? h("div", { class: `buzzbase ${faceClass}` }, b) : b;
  };
  const buzz = (e) => { if (sendBuzz()) { e.currentTarget.classList.add("sent"); } };
  const sq = c && S.index[c.id];
  const clueWords = c && c.stage === "clue" ? (sq && sq.answer) || "Look at the TV" : null;
  let big;
  if (p.round === "end") {
    const best = Math.max(...p.scores);
    big = box(p.scores[me] === best ? "first" : "wait", p.scores[me] === best ? T("You win! 🎉", "Your team wins! 🎉") : `Game over · ${fmt(p.scores[me])}`);
  } else if (p.round === "final") {
    big = playerFinal(me);
  } else if (!c) {
    const pick = pickPlayer();
    big = pick === me ? box("wait picknext", T("👉 You pick the next square", "👉 Your team picks the next square"))
      : box("wait", pick != null ? `${pname(pick)} picks the next square` : "Wait for the clue");
  } else if (c.stage === "question") {                      // the response, where the clue was
    const res = c.judged[me];
    big = box(res || "wait shown", res ? (res === "right" ? "✓ Right!" : "✗ Wrong") : null, null, (sq && sq.question) || "Look at the TV");
  } else if (c.stage === "bonus" || c.player != null) {
    big = c.player === me ? box("first", T("Your bonus: answer now!", "Your team's bonus: answer now!"), null, clueWords)
      : box("wait", c.player != null ? `${pname(c.player)}'s bonus square` : "Bonus square!", null, clueWords);
  } else if (c.judged[me]) {
    big = box(c.judged[me], c.judged[me] === "right" ? "✓ Right!" : "✗ Wrong", null, clueWords);
  } else if (c.buzz && c.buzz.winner === me) {
    big = box("first", T("You're first! Answer now", "Your team is first! Answer now"), null, clueWords);
  } else if (c.buzz && c.buzz.winner != null) {
    big = box("wait", `${pname(c.buzz.winner)} was first`, null, clueWords);
  } else if (lockedFor > 0) {
    big = box("locked", "Too early! Wait ...", null, clueWords);
    setTimeout(() => { S.playerKey = null; renderPlayer(); }, lockedFor + 60);
  } else if (c.buzz && c.buzz.open) {
    big = box("open", "BUZZ!", buzz, clueWords);
  } else {
    big = box("ready", null, buzz, clueWords);            // the clue replaces "Get ready"; tapping early still locks you out
  }
  kids.push(big);
  el.replaceChildren(...kids, h("a", { class: "dash", href: "../" }, "All Turk's Puzzles"));
  fitBuzz();
}
/* The words on the buzzer: as large as fits, down to 10px. On a phone turned sideways the buzzer
   turns with it, so the round button stays upright (not during the final, where players type). */
function screenAngle() {
  try {
    if (typeof window.orientation === "number") return window.orientation;
    const o = screen.orientation;
    if (o && typeof o.angle === "number") return o.angle;
  } catch (e) { /* no orientation: the buzzer just uses the wide layout */ }
  return null;
}
function fitBuzz() {
  const el = $("#host");
  if (!el) return;
  if (S.role !== "player") { el.classList.remove("turned", "cw"); return; }
  const p = S.play;
  const a = screenAngle();
  const wide = window.innerWidth > window.innerHeight;
  const angled = a === 90 || a === -90 || a === 270;
  const side = wide && angled && S.myPlayer != null && !!p && p.round !== "final" && p.round !== "end";
  el.classList.toggle("turned", side);
  el.classList.toggle("cw", side && a !== 90);
  if (side) {
    el.style.setProperty("--long", window.innerWidth + "px");
    el.style.setProperty("--short", window.innerHeight + "px");
  } else {
    el.style.removeProperty("--long");
    el.style.removeProperty("--short");
  }
  const t = el.querySelector(".bt"), w = t && t.querySelector(".bw");
  if (!w) return;
  w.classList.remove("break");
  const fits = () => t.scrollHeight <= t.clientHeight + 1 && t.scrollWidth <= t.clientWidth + 1;
  let lo = 10, hi = 46;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    w.style.fontSize = mid + "px";
    if (fits()) lo = mid; else hi = mid - 1;
  }
  w.style.fontSize = lo + "px";
  if (!fits()) w.classList.add("break");
}
function buzzTurned() { fitBuzz(); setTimeout(fitBuzz, 350); }
window.addEventListener("resize", buzzTurned);
window.addEventListener("orientationchange", buzzTurned);
function playerFinal(me) {
  const p = S.play, f = p.final, sub = (f.sub || {})[me] || {}, fc = S.game.final;
  const boxEl = (...k) => h("div", { class: "fbox" }, h("div", { class: "lbl", text: `Final · ${fc.category}` }), ...k);
  if (!f.players.includes(me)) return boxEl(h("div", { text: T("You sit out", "Your team sits out") + " the final (0 points or less)." }));
  if (f.stage === "category") {
    const mx = p.scores[me];
    const inp = h("input", { type: "number", inputmode: "numeric", min: 0, placeholder: `0 to ${mx}`, value: sub.bet != null ? sub.bet : null });
    return boxEl(h("div", { text: `${T("Your", "Your team's")} secret bet (0 to ${fmt(mx)}):` }), inp,
      h("button", { class: "btn primary", onclick: () => {
        const v = parseInt(inp.value, 10);
        if (!(v >= 0 && v <= mx)) return toast(`Bet 0 to ${fmt(mx)}.`);
        sendToTV({ t: "finalBet", bet: v });
      } }, sub.bet != null ? "Change bet" : "Send bet"),
      sub.bet != null ? h("div", { class: "ok", text: `✓ Bet in: ${fmt(sub.bet)}. You can change it until the clue is shown.` }) : null);
  }
  if (f.stage === "clue") {
    const inp = h("input", { type: "text", placeholder: "What is ...?", maxlength: 120, value: sub.answer || null, autocomplete: "off" });
    return boxEl(h("div", { class: "fclue", text: fc.answer }),
      sub.bet == null ? h("div", { class: "warn", text: "No bet was sent: tell the host your bet." }) : h("div", { class: "muted", text: `Your bet: ${fmt(sub.bet)}` }),
      h("div", { text: T("Your answer:", "Your team's answer:") }), inp,
      h("button", { class: "btn primary", onclick: () => {
        if (!inp.value.trim()) return toast("Type your answer first.");
        sendToTV({ t: "finalAnswer", text: inp.value.trim() });
      } }, sub.answer ? "Change answer" : "Send answer"),
      sub.answer ? h("div", { class: "ok", text: "✓ Answer in. You can change it until the question is shown." }) : null);
  }
  const res = f.judged[me];
  return boxEl(h("div", { class: "fclue", text: fc.answer }),
    h("div", { text: `${T("Your", "Your team's")} answer: ${sub.answer || "(none sent)"}` }),
    h("div", { text: `${T("Your", "Your team's")} bet: ${sub.bet != null ? fmt(sub.bet) : "(none sent)"}` }),
    res ? h("div", { class: res === "right" ? "ok" : "err", style: "font-size:24px;font-weight:800",
      text: res === "right" ? `✓ Right! +${fmt(f.bets[me])}` : `✗ Wrong. -${fmt(f.bets[me])}` })
        : h("div", { class: "muted", text: "Waiting for the host ..." }));
}

// ---------------- the host's phone, not linked (host view)
function renderHostView() {
  const el = $("#host"), g = S.parsed && S.parsed.game, hv = S.hv;
  el.classList.remove("remote");
  el.classList.remove("buzzer");
  const kids = [h("div", { class: "row" }, h("b", { style: "font-size:22px", text: "Turk's Quiz Show · host view" }), h("span", { style: "flex:1" }),
    h("button", { class: "btn small", onclick: () => leaveGame(false) }, "Setup"))];
  if (!g) { kids.push(h("p", { text: "Load the game first (Setup > Load game)." })); el.replaceChildren(...kids, h("a", { class: "dash", href: "../" }, "All Turk's Puzzles")); return; }
  kids.push(h("div", { class: "status", text: "Not linked: when a player picks a square on the TV, tap the same square here to see its question." }));
  const tabs = ["first", "second", "final"].filter((r) => (r === "final" ? g.final : g.rounds[r]));
  kids.push(h("div", { class: "tabs" }, tabs.map((r) => h("button", { class: "c" + (hv.round === r ? " on" : ""),
    onclick: () => { hv.round = r; hv.open = null; LS.set("turks-quiz-show:hv", hv); renderHostView(); } }, r === "first" ? "First" : r === "second" ? "Second" : "Final")),
    h("span", { style: "flex:1" }), h("button", { class: "c", onclick: () => { if (confirm("Clear the used squares?")) { hv.used = []; hv.open = null; LS.set("turks-quiz-show:hv", hv); renderHostView(); } } }, "Reset")));
  const index = {};
  for (const R of Object.values(g.rounds)) for (const cat of R.cats) for (const c of cat.clues) index[c.id] = c;
  const openId = hv.round === "final" ? "final" : hv.open;
  const c = openId === "final" ? g.final : index[openId];
  if (c) {
    kids.push(h("div", { class: "qcard" }, h("div", { class: "lbl", text: openId === "final" ? `Final · ${c.category}` : `${c.category} · ${c.points}${c.bonus === "Y" ? " · bonus (Y)" : ""}` }),
      h("div", { class: "clue", text: c.answer }),
      c.media ? h("div", { class: "media", text: `${VID_EXT.test(c.media) ? "🎬 video" : "📷 photo"}: ${c.media}` }) : null,
      h("div", { class: "q" }, h("small", { text: "The question" }), c.question)));
    if (openId !== "final") kids.push(h("div", { class: "ctl" },
      h("button", { class: "c go", onclick: () => { hv.used.push(openId); hv.open = null; LS.set("turks-quiz-show:hv", hv); renderHostView(); } }, "Done"),
      h("button", { class: "c", onclick: () => { hv.open = null; LS.set("turks-quiz-show:hv", hv); renderHostView(); } }, "Back")));
  } else {
    const R = g.rounds[hv.round];
    const rows = Math.max(...R.cats.map((x) => x.clues.length));
    const grid = h("div", { class: "hboard", style: `grid-template-columns:repeat(${R.cats.length},minmax(0,1fr))` });
    R.cats.forEach((cat) => grid.append(h("div", { class: "hcat" }, h("span", { class: "catlabel", text: cat.name }))));
    for (let r = 0; r < rows; r++) R.cats.forEach((cat) => {
      const x = cat.clues[r];
      if (!x) { grid.append(h("div")); return; }
      const used = hv.used.includes(x.id);
      grid.append(h("button", { class: "htile" + (used ? " used" : ""), onclick: () => { hv.open = x.id; LS.set("turks-quiz-show:hv", hv); renderHostView(); } }, x.points));
    });
    kids.push(grid);
  }
  el.replaceChildren(...kids, h("a", { class: "dash", href: "../" }, "All Turk's Puzzles"));
}

// ------------------------------------------------------------------------------------------------ answers by voice (host phone, off until set)
/* Optional. The host sets two phrases (typed, or recorded with speech recognition). After a player
   buzzes in, this phone listens and marks the answer, with 2 seconds to cancel. No Web Speech API,
   or a denied microphone, leaves a note and does not throw. The ✓ and ✗ buttons always work. */
const VOICE_KEY = "turks-quiz-show:voice";
const V_WAIT = 2000;
const VOICE = { data: null, rec: null, key: null, pend: null, err: "", sheet: false, restarts: 0 };
function vFresh() { return { on: false, right: "That is correct", wrong: "Sorry, anyone else" }; }
function vPhrase(s) { return vNorm(s).length >= 2; }
function vNorm(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim(); }
function speechCtor() {
  try { return window.SpeechRecognition || window.webkitSpeechRecognition || null; }
  catch (e) { return null; }
}
function vData() {
  if (VOICE.data) return VOICE.data;
  const saved = LS.get(VOICE_KEY, null);
  const base = vFresh();
  const src = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  const phrase = (v, d) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 40) : d);
  VOICE.data = { on: !!src.on, right: phrase(src.right, base.right), wrong: phrase(src.wrong, base.wrong) };
  return VOICE.data;
}
function vSave() {
  const d = vData();
  if (!vPhrase(d.right) || !vPhrase(d.wrong)) d.on = false;
  if (LS.set(VOICE_KEY, { on: !!d.on, right: d.right, wrong: d.wrong }) === false) toast("This phone could not save the voice phrases.");
}
function voiceOn() {
  const d = vData();
  return !!(d.on && vPhrase(d.right) && vPhrase(d.wrong) && speechCtor() && (S.role === "host" || S.role === "one"));
}
function voiceSetupLabel() { return (vData().on ? "On" : "Off") + " · set up"; }
const VOICE_PRIVACY = "Speech is turned into text by your browser, which may send the audio to Google or Apple to do that. Your phrases stay on this phone, and nothing is sent to the other phones.";
function voiceStatusText() {
  const d = vData();
  if (d.on && !speechCtor()) return "This browser cannot listen for speech. The ✓ and ✗ buttons still work.";
  if (VOICE.err === "service") return "This iPhone or iPad is not allowing speech recognition. Check Settings, Siri & Dictation, then try again. The ✓ and ✗ buttons still work.";
  if (VOICE.err === "denied") return "The microphone is not allowed. Allow it, then try again. The ✓ and ✗ buttons still work.";
  if (VOICE.err === "unsupported") return "This browser cannot listen for speech. The ✓ and ✗ buttons still work.";
  if (VOICE.err === "listen") return "Voice judging could not start. The ✓ and ✗ buttons still work.";
  if (!d.on) return "";
  if (!vPhrase(d.right) || !vPhrase(d.wrong)) return "Set both phrases to turn voice judging on. The ✓ and ✗ buttons still work.";
  if (voiceKey()) return `Listening for “${d.right}” or “${d.wrong}”. Cancel stays on screen for 2 seconds.`;
  return "Voice judging is on. It listens after a player buzzes in. The ✓ and ✗ buttons still work.";
}
function voiceBanner() {
  if (S.role !== "host" && S.role !== "one") return null;
  const d = vData();
  if (!d.on && VOICE.err !== "denied" && VOICE.err !== "service" && VOICE.err !== "unsupported" && VOICE.err !== "listen") return null;
  const text = voiceStatusText();
  return text ? h("div", { class: "voicenote", text }) : null;
}
/* One-phone games judge on the TV, so the note sits in its own row. The control bar is a single
   non-wrapping row and would squash this text into a clipped column. */
function renderVoiceBar() {
  const bar = $("#voicebar");
  if (!bar) return;
  const note = S.role === "one" ? voiceBanner() : null;
  bar.hidden = !note;
  bar.replaceChildren(...(note ? [note] : []));
}
function voiceKey() {                             // who is answering this clue; else nothing to judge
  if (!voiceOn()) return null;
  const p = S.play, c = p && p.cur, i = hotPlayer();
  if (!c || c.stage !== "clue" || p.round === "final" || p.round === "end" || i == null || c.judged[i]) return null;
  const buzzed = c.buzz && c.buzz.winner === i;
  const bonus = c.player === i;
  if (!buzzed && !bonus) return null;
  return c.id + "/" + i;
}
function vDrop() {
  if (!VOICE.pend) return;
  clearTimeout(VOICE.pend.timer);
  clearTimeout(VOICE.pend.tick);
  try { if (VOICE.pend.bar && VOICE.pend.bar.parentNode) VOICE.pend.bar.remove(); } catch (e) { /* fine */ }
  VOICE.pend = null;
}
function voiceStop() {
  const rec = VOICE.rec;
  VOICE.rec = null;
  if (!rec) return;
  try { rec.onend = null; rec.onresult = null; rec.onerror = null; } catch (e) { /* fine */ }
  try { rec.stop(); } catch (e) { try { rec.abort(); } catch (e2) { /* fine */ } }
}
function voiceHalt() { VOICE.sheet = false; VOICE.key = null; VOICE.restarts = 0; vDrop(); voiceStop(); }
function vTranscripts(result) {
  const out = [];
  if (!result) return out;
  const n = result.length || 0;
  for (let i = 0; i < n; i++) if (result[i] && result[i].transcript) out.push(result[i].transcript);
  return out;
}
function vMatch(transcript) {
  const heard = vNorm(transcript);
  if (heard.length < 2) return null;
  const d = vData();
  const opts = [["right", vNorm(d.right)], ["wrong", vNorm(d.wrong)]].filter((x) => x[1].length >= 2);
  const hits = opts.filter((x) => heard === x[1] || (" " + heard + " ").includes(" " + x[1] + " "));
  if (!hits.length) return null;
  hits.sort((a, b) => b[1].length - a[1].length);
  return hits[0][0];
}
function voiceOnError(ev) {
  const code = ev && ev.error;
  if (code === "service-not-allowed") VOICE.err = "service";
  else if (code === "not-allowed" || code === "audio-capture") VOICE.err = "denied";
  else if (code === "language-not-supported" || code === "network") VOICE.err = "listen";
  else return;                                    // no-speech, aborted: keep listening
  voiceStop();
  voiceRefreshNote();
}
function voiceRefreshNote() {
  document.querySelectorAll(".voicenote").forEach((el) => { el.textContent = voiceStatusText(); });
  const live = $("#voiceStatus");
  if (live) live.textContent = voiceStatusText() || "The ✓ and ✗ buttons always work.";
}
function vHeard(kind) {
  const key = VOICE.key, i = hotPlayer(), c = S.play && S.play.cur;
  if (!key || !c || key !== voiceKey() || i == null || VOICE.pend) return;
  const right = kind === "right";
  const phrase = right ? vData().right : vData().wrong;
  const btn = h("button", { type: "button", onclick: () => vDrop() }, "Cancel · 2");
  const bar = h("div", { id: "heard", class: right ? "ok" : "no", role: "status", "aria-live": "polite" },
    h("span", { text: `${right ? "✓" : "✗"} ${pname(i)}: “${phrase}”` }), btn, h("i"));
  const tick = setTimeout(() => { if (VOICE.pend && VOICE.pend.bar === bar) btn.textContent = "Cancel · 1"; }, 1000);
  const timer = setTimeout(() => {
    const still = voiceKey();
    vDrop();
    if (still === key) act({ type: "judge", player: i, right });
  }, V_WAIT);
  VOICE.pend = { bar, timer, tick };
  try { document.body.append(bar); } catch (e) { vDrop(); }
}
function voiceListen() {
  if (VOICE.rec || VOICE.sheet || !voiceKey()) return;
  const Ctor = speechCtor();
  if (!Ctor) { VOICE.err = "unsupported"; return; }
  let rec;
  try {
    rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = false;
    if ("lang" in rec) rec.lang = "en-US";
    if ("maxAlternatives" in rec) rec.maxAlternatives = 3;
    rec.onresult = (ev) => {
      try {
        VOICE.restarts = 0;
        if (VOICE.pend || !voiceKey()) return;
        const results = ev && ev.results;
        if (!results || !results.length) return;
        const last = results[results.length - 1];
        if (!last || last.isFinal === false) return;
        let kind = null;
        for (const text of vTranscripts(last)) { kind = vMatch(text); if (kind) break; }
        if (kind) vHeard(kind);
      } catch (e) { VOICE.err = "listen"; }
    };
    rec.onerror = (ev) => { try { voiceOnError(ev); } catch (e) { VOICE.err = "listen"; } };
    rec.onend = () => {
      if (VOICE.rec !== rec) return;
      VOICE.rec = null;
      if (!voiceKey() || VOICE.err === "denied" || VOICE.err === "service" || VOICE.err === "unsupported" || VOICE.err === "listen" || VOICE.sheet) return;
      if (VOICE.restarts >= 6) { VOICE.err = "listen"; voiceRefreshNote(); return; }
      VOICE.restarts += 1;
      try { voiceListen(); } catch (e) { VOICE.err = "listen"; }
    };
    VOICE.rec = rec;
    rec.start();
    if (VOICE.err === "unsupported" || VOICE.err === "denied" || VOICE.err === "service") VOICE.err = "";
  } catch (e) {
    VOICE.err = speechCtor() ? "listen" : "unsupported";
    VOICE.rec = null;
  }
}
function voiceArm() {
  if (VOICE.sheet) return;
  if (S.role !== "host" && S.role !== "one") { voiceStop(); VOICE.key = null; return; }
  if (vData().on && !speechCtor()) { VOICE.err = "unsupported"; voiceStop(); VOICE.key = null; return; }
  const key = voiceKey();
  if (key === VOICE.key) {
    if (key && !VOICE.rec && !VOICE.pend && VOICE.err !== "denied" && VOICE.err !== "service" && VOICE.err !== "unsupported" && VOICE.err !== "listen") voiceListen();
    return;
  }
  VOICE.key = key;
  if (VOICE.err === "listen") VOICE.err = "";   // a new answer is a new listen; a redraw of this one is not
  VOICE.restarts = 0;
  vDrop();
  if (!key) { voiceStop(); return; }
  voiceListen();
}
function vRecordInto(input, which) {
  const Ctor = speechCtor();
  if (!Ctor) { VOICE.err = "unsupported"; voiceRefreshNote(); return; }
  voiceStop();
  let rec;
  try {
    rec = new Ctor();
    rec.continuous = false;
    rec.interimResults = false;
    if ("lang" in rec) rec.lang = "en-US";
    rec.onresult = (ev) => {
      try {
        const results = ev && ev.results;
        const last = results && results.length ? results[results.length - 1] : null;
        const text = (vTranscripts(last)[0] || "").replace(/\s+/g, " ").trim().slice(0, 40);
        if (!text) return;
        input.value = text;
        vData()[which] = text;
        vSave();
        voiceRefreshNote();
      } catch (e) { /* the typed phrase stays */ }
    };
    rec.onerror = (ev) => { try { voiceOnError(ev); } catch (e) { VOICE.err = "listen"; voiceRefreshNote(); } };
    rec.onend = () => { if (VOICE.rec === rec) VOICE.rec = null; };
    rec.start();
    VOICE.rec = rec;
    VOICE.err = "";
    const live = $("#voiceStatus");
    if (live) live.textContent = "Say the phrase now.";
  } catch (e) {
    VOICE.err = "unsupported";
    VOICE.rec = null;
    voiceRefreshNote();
  }
}
function voiceSheet() {
  voiceStop();
  vDrop();
  VOICE.sheet = true;
  VOICE.key = null;
  const d = vData();
  const right = h("input", { type: "text", maxlength: 40, autocomplete: "off", "aria-label": "Phrase for a right answer", value: d.right });
  const wrong = h("input", { type: "text", maxlength: 40, autocomplete: "off", "aria-label": "Phrase for a wrong answer", value: d.wrong });
  const savePhrases = () => {
    d.right = right.value.trim().slice(0, 40) || vFresh().right;
    d.wrong = wrong.value.trim().slice(0, 40) || vFresh().wrong;
    right.value = d.right; wrong.value = d.wrong;
    vSave();
  };
  right.addEventListener("change", savePhrases);
  wrong.addEventListener("change", savePhrases);
  const toggle = h("button", { type: "button", class: "btn small", role: "switch", id: "voiceToggle",
    "aria-checked": d.on ? "true" : "false",
    onclick: () => {
      savePhrases();
      if (!d.on && !speechCtor()) { VOICE.err = "unsupported"; d.on = false; vSave(); voiceSheet(); return; }
      d.on = !d.on;
      if (d.on) VOICE.err = "";
      vSave();
      voiceSheet();
    } }, d.on ? "On" : "Off");
  const recBtn = (input, which) => speechCtor() ? h("button", { type: "button", class: "btn small", onclick: () => { savePhrases(); vRecordInto(input, which); } }, "Record") : null;
  $("#modal").replaceChildren(h("div", { class: "sheet voice" },
    h("h3", { text: "Answers by voice" }),
    h("p", { class: "muted", text: "Off to start. Set what you will say for a right answer and for a wrong one, or tap Record and say it. After a player buzzes in, this phone listens. You get 2 seconds to cancel before it marks the answer. " + VOICE_PRIVACY }),
    h("div", { class: "srow" }, h("span", { text: "Answers by voice" }), toggle),
    h("div", { class: "vp" }, h("b", { text: "Right answer" }), right, recBtn(right, "right")),
    h("div", { class: "vp" }, h("b", { text: "Wrong answer" }), wrong, recBtn(wrong, "wrong")),
    h("p", { class: "voicenote", id: "voiceStatus", text: voiceStatusText() || "The ✓ and ✗ buttons always work." }),
    h("button", { type: "button", class: "btn go", onclick: () => {
      savePhrases();
      VOICE.sheet = false;
      $("#modal").hidden = true;
      voiceStop();
      if (S.role === "host" || S.role === "one" || S.role === "tv") renderAll();
      else { voiceArm(); if (!S.role) renderSetup(); }
    } }, "Close")));
  $("#modal").hidden = false;
}

// ------------------------------------------------------------------------------------------------ linking (PeerJS)
function startPeerTV() {
  if (S.peer) return;
  clearTimeout(S.retryTimer); S.retryTimer = null;   // a previous wait must not also fire
  if (typeof Peer === "undefined") { S.tvStatus = "linking is not available (no internet?)"; renderCode(); return; }
  if (!S.code) { S.code = newCode(); LS.set("turks-quiz-show:code", S.code); }
  let tries = 0, fails = 0, openedAt = 0;
  const open = () => {
    clearTimeout(S.retryTimer); S.retryTimer = null;
    if (S.role !== "tv" && S.role !== "one") return;
    const peer = new Peer(PEER_PREFIX + S.code);
    S.peer = peer;
    S.tvStatus = "connecting ..."; renderCode();
    peer.on("open", () => {
      openedAt = Date.now(); tries = 0;
      clearTimeout(S.retryTimer); S.retryTimer = null;
      S.tvStatus = "ready"; renderCode();
    });
    peer.on("connection", (conn) => {
      const md = conn.metadata || {};
      conn.whatisRole = md.role === "player" ? "player" : "host";
      conn.whatisCid = typeof md.cid === "string" ? md.cid : null;
      conn.whatisFast = !!md.fast;                     // a player's second link, for buzzes only
      conn.lastSeen = Date.now();
      conn.on("open", () => {
        conn.lastSeen = Date.now();
        if (conn.whatisFast) {
          if (conn.whatisCid) for (const o of S.fast.filter((o) => o.whatisCid === conn.whatisCid)) dropConn(o);
          S.fast.push(conn);
          return;
        }
        if (conn.whatisCid) {                          // the same phone again (it rejoined): its old link goes
          for (const o of S.conns.filter((o) => o.whatisCid === conn.whatisCid)) dropConn(o);
          for (const o of S.fast.filter((o) => o.whatisCid === conn.whatisCid)) dropConn(o);
        }
        if (conn.whatisRole === "player") S.sawBuzzer = true;   // one-phone games hide the row until this
        S.conns.push(conn); sendFull(conn); renderAll(); broadcast();
      });
      conn.on("data", (msg) => {
        if (!msg) return;
        conn.lastSeen = Date.now();
        if (msg.t === "ping") {                        // the phone checks the link (and tells how fast it is)
          conn.pinging = true;
          if (Number.isFinite(msg.rtt)) conn.rtt = msg.rtt;
          if (conn.whatisCid) for (const f of S.fast) if (f.whatisCid === conn.whatisCid) f.lastSeen = Date.now();
          safeSend(conn, { t: "pong", t0: msg.t0, tv: Date.now() });
          return;
        }
        if (conn.whatisFast) {                         // a buzz on the fast link counts for that phone's main link
          const main = S.conns.find((o) => o.open && o.whatisCid && o.whatisCid === conn.whatisCid);
          if (main && msg.t === "buzz") { main.lastSeen = Date.now(); takeBuzz(main, conn, msg); }
          return;
        }
        if (msg.t === "hello") {                        // who this phone is (also how a phone with no metadata says it)
          const role = msg.role === "player" ? "player" : "host";
          if (role !== conn.whatisRole) { conn.whatisRole = role; sendFull(conn); }
          renderCode(); return;
        }
        if (conn.whatisRole === "player") {
          if (msg.t === "claim") {
            const i = Number(msg.player);
            const valid = Number.isInteger(i) && S.play && i >= 0 && i < S.play.scores.length;
            const taken = valid && S.settings.oneBuzzer &&
              S.conns.some((o) => o !== conn && o.open && o.whatisRole === "player" && o.whatisPlayer === i);
            conn.whatisPlayer = valid && !taken ? i : null;
            if (taken) conn.send({ t: "claimRefused", player: i });
            renderAll(); broadcast(); return;
          }
          const me = conn.whatisPlayer;
          if (me == null) return;
          if (msg.t === "buzz") takeBuzz(conn, conn, msg);
          else if (msg.t === "finalBet") apply({ type: "finalBet", player: me, bet: msg.bet });
          else if (msg.t === "finalAnswer") apply({ type: "finalAnswer", player: me, text: msg.text });
          return;
        }
        if (msg.t === "act" && msg.a && !["buzz", "finalBet", "finalAnswer"].includes(msg.a.type)) apply(msg.a);
      });
      conn.on("close", () => {
        if (conn.whatisFast) { S.fast = S.fast.filter((c) => c !== conn); return; }
        const had = S.conns.includes(conn);
        S.conns = S.conns.filter((c) => c !== conn);
        if (had) { renderAll(); broadcast(); }
      });
      conn.on("error", () => {});
    });
    // The link service is gone. Phones already linked stay linked (this only reconnects the introduction
    // socket). Try again after 2, 4, 8, 16, 32, then 60 s: asking every 1.5 s gets the address blocked.
    const serviceDown = () => {
      if (S.peer !== peer || S.retryTimer) return;
      if (S.role !== "tv" && S.role !== "one") return;
      if (openedAt && Date.now() - openedAt > 30000) fails = 0;   // it had worked for a while
      openedAt = 0;
      const wait = linkWait(fails++);
      S.tvStatus = `link service not answering, next try in ${Math.round(wait / 1000)} s`;
      renderCode();
      S.retryTimer = setTimeout(() => {
        S.retryTimer = null;
        if (S.peer !== peer || (S.role !== "tv" && S.role !== "one")) return;
        if (peer.destroyed) { S.peer = null; open(); return; }   // the wait already elapsed; build a new socket
        S.tvStatus = "connecting ..."; renderCode();
        try { peer.reconnect(); }
        catch (e) { serviceDown(); }
      }, wait);
    };
    S.tvServiceDown = serviceDown;
    peer.on("disconnected", serviceDown);
    peer.on("error", (err) => {
      if (S.peer !== peer) return;
      const type = err && err.type;
      if (type === "unavailable-id") {                 // the code is still held from before a reload: wait, then retry
        S.peer = null;                                 // before destroy, so its "disconnected" does not also retry
        try { peer.destroy(); } catch (e) { /* fine */ }
        // CODE_HOLD_MS sums to 65s. The old `tries < 12` wait lived inside `++tries < 6`, so the 30s step never ran.
        const wait = CODE_HOLD_MS[tries];
        tries += 1;
        if (wait != null) {
          S.tvStatus = `code still in use, next try in ${Math.round(wait / 1000)} s`; renderCode();
          clearTimeout(S.retryTimer);
          S.retryTimer = setTimeout(() => { S.retryTimer = null; open(); }, wait);
        } else { S.code = newCode(); LS.set("turks-quiz-show:code", S.code); tries = 0; open(); }
      } else if (type === "peer-unavailable" || type === "network") {
        // "network" is followed by "disconnected", which books the one backoff.
      } else if (TV_RECOVERABLE[type]) {
        serviceDown();                                 // socket-closed, server-error, ... on the 2–60s clock
      } else {
        S.tvStatus = `link problem (${type})`; renderCode();
      }
    });
  };
  open();
}
function stopPeer() {
  const peer = S.peer;
  S.peer = null; S.remote = null; S.lostNow = null; S.tvServiceDown = null;   // handlers on the way down must not schedule another try
  if (peer) { try { peer.destroy(); } catch (e) { /* fine */ } }
  clearTimeout(S.retryTimer);
  clearTimeout(wakeWatch);
  clearTimeout(settleTimer);
  settling = false; probeUntil = 0; settleTimer = 0;
  S.conns = []; S.fast = []; S.hostConn = null; S.fastConn = null; S.retryTimer = null;
  S.rtt = null; S.rtts = []; S.buzzPending = null; S.linkHint = ""; S.dialAt = 0; S.svcOpenedAt = 0;
}
function releaseTvPeer() {                 // pagehide: drop the TV id so a reload can claim the same 4 letters
  if (S.role !== "tv" && S.role !== "one") return;
  const peer = S.peer;
  S.peer = null; S.tvServiceDown = null;
  S.conns = []; S.fast = [];
  clearTimeout(S.retryTimer); S.retryTimer = null;
  if (peer) { try { peer.destroy(); } catch (e) { /* the code can be claimed again */ } }
}
function safeSend(conn, msg) { try { if (conn && conn.open) { conn.send(msg); return true; } } catch (e) { /* closed */ } return false; }
function dropConn(c) {                     // TV phone: a link that is gone (or replaced by the same phone's new one)
  S.conns = S.conns.filter((o) => o !== c);
  S.fast = S.fast.filter((o) => o !== c);
  try { c.close(); } catch (e) { /* fine */ }
}
function takeBuzz(main, via, msg) {        // a buzz, maybe sent twice (both links, or again until the TV phone confirms it)
  if (msg.id) {
    safeSend(via, { t: "buzzOk", id: msg.id });
    if (via !== main) safeSend(main, { t: "buzzOk", id: msg.id });
    if (main.lastBuzz === msg.id) return;
    main.lastBuzz = msg.id;
  }
  if (main.whatisPlayer != null) apply({ type: "buzz", player: main.whatisPlayer, at: msg.at });
}
function sendFull(conn) {
  if (!conn.open || !S.play) return;
  conn.send({ t: "full", game: S.game, players: S.players.slice(0, S.play.scores.length).map((p, i) => ({ name: p.name, icon: playerIcon(p, i) })),
              play: S.play, joined: buzzers(), counts: buzzerCounts(), rules: rules(), now: Date.now() });
}
const rules = () => ({ mode: S.settings.mode, oneBuzzer: !!S.settings.oneBuzzer, skin: S.settings.skin, timer: S.settings.timer,
                       finalTimer: S.settings.finalTimer, buzzOpen: S.settings.buzzOpen, buzzLock: S.settings.buzzLock,
                       lockout: !!S.settings.lockout });
function broadcast() {
  if (S.role !== "tv" && S.role !== "one") return;
  const msg = { t: "state", play: S.play, joined: buzzers(), counts: buzzerCounts(), rules: rules(), now: Date.now() };
  for (const c of S.conns) safeSend(c, msg);
}

/* The host's phone (role "host") or a player's buzzer phone (role "player") joins the TV phone by its code.
   again: this phone is rejoining by itself, so the game already on the screen stays. */
function startRemote(code, role, again) {
  code = String(code || "").trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) { toast("The code is the 4 letters shown at the top of the TV."); return; }
  LS.set("turks-quiz-show:hostcode", code);
  rememberSession(code, role);
  const retry = again ? S.retry : 0, known = again && S.remote ? S.remote.known : false;
  const hint = again ? S.linkHint : "";
  const svcFails = again ? S.svcFails : 0;       // a new join starts the service wait over; a retry does not
  if (!again) {
    S.role = role; S.play = null; S.game = null; S.joined = []; S.playerKey = null;
    if (role === "player") { S.myPlayer = LS.get("turks-quiz-show:myplayer", null); S.sent = {}; }
    keepAwake();                                 // buzzers and the host's phone stay on too
    view("host");
  }
  stopPeer();
  S.remote = { code, role, known }; S.retry = retry; S.svcFails = svcFails; S.svcWait = false; S.lastTV = Date.now(); S.linkHint = hint;
  const what = role === "player" ? "buzzer" : "host";
  if (typeof Peer === "undefined") {
    S.linkHint = LINK_HINT;
    S.hostStatus = "Linking is not available (no internet?).";
    S.playerKey = null; renderAll(); return;
  }
  S.hostStatus = again && known ? `Reconnecting to the TV phone (${code}) ...` : `Connecting to the TV phone (${code}) ...`;
  S.playerKey = null; renderAll();
  const peer = new Peer(remotePeerId());         // our own id: one request to the link service, not two
  S.peer = peer;
  S.dialAt = Date.now();
  let gen = 0;
  const arm = (why, wait) => {                   // say what failed, and when the next try is
    S.linkHint = LINK_HINT;
    S.hostStatus = `${why} Trying again in ${Math.round(wait / 1000)} s ...`;
    S.playerKey = null; renderAll();
  };
  const lost = (why, service) => {               // the link is gone: try again by itself, less often the longer it fails
    if (S.peer !== peer || !S.remote || peer.whatisLost) return;
    peer.whatisLost = true;                      // its other link closes too: one retry only
    try { peer.destroy(); } catch (e) { /* fine */ }
    S.hostConn = null; S.fastConn = null; S.rtt = null;
    S.svcWait = !!service;                    // a signaling backoff must not be shortened on wake
    // Finding the TV: 1s, 2s, 4s, 8s, then 10s, and 30s after 12 tries.
    // The link service itself: 2s, 4s, 8s, 16s, 32s, then 60s (it blocks an address that asks too often).
    const wait = service ? linkWait(S.svcFails++) : (S.retry < 12 ? Math.min(10000, 1000 * 2 ** Math.min(S.retry, 4)) : 30000);
    if (!service) S.retry += 1;
    arm(why, wait);
    clearTimeout(S.retryTimer);
    S.retryTimer = setTimeout(() => {
      S.retryTimer = null;
      if (S.remote && S.peer === peer && (S.role === "host" || S.role === "player")) startRemote(code, role, true);
    }, wait);
  };
  S.lostNow = lost;
  const dial = () => {                          // ask the broker for the TV phone (again, on the same peer, when it was not there yet)
    if (S.peer !== peer || peer.destroyed || peer.whatisLost || !peer.open) return;
    const mine = ++gen;                         // before close, so the old "close" does not book another try
    const prev = S.hostConn;
    if (prev) { try { prev.close(); } catch (e) { /* a half-open dial must not linger */ } }
    S.dialAt = Date.now();
    S.hostStatus = S.remote && S.remote.known ? `Reconnecting to the TV phone (${code}) ...` : `Connecting to the TV phone (${code}) ...`;
    S.playerKey = null; renderAll();
    const conn = peer.connect(PEER_PREFIX + code, { reliable: true, metadata: { role, cid: CID } });
    S.hostConn = conn;
    const stale = () => mine !== gen || S.peer !== peer || peer.whatisLost;
    conn.on("open", () => {
      if (stale()) return;
      S.hostStatus = `Connected to the TV phone (${code}) as the ${what}.`;
      S.retry = 0; S.linkHint = ""; S.lastTV = Date.now(); S.remote.known = true;
      conn.send({ t: "hello", role });
      if (role === "player" && S.myPlayer != null) conn.send({ t: "claim", player: S.myPlayer });
      conn.send({ t: "ping", t0: Date.now() });
      if (role === "player" && !peer.disconnected) {   // the fast link, for buzzes only (not while the link service is down)
        const fast = peer.connect(PEER_PREFIX + code, { reliable: false, metadata: { role, cid: CID, fast: true } });
        fast.on("open", () => { if (!stale()) S.fastConn = fast; });
        fast.on("data", (msg) => { if (msg && msg.t === "buzzOk" && msg.id === S.buzzPending) S.buzzPending = null; });
        fast.on("close", () => { if (S.fastConn === fast) S.fastConn = null; });
        fast.on("error", () => {});
      }
      S.playerKey = null; renderAll();
    });
    conn.on("data", (msg) => {
      if (stale() || !msg) return;
      S.lastTV = Date.now();
      if (msg.t === "pong") { gotPong(msg); return; }
      if (msg.t === "buzzOk") { if (msg.id === S.buzzPending) S.buzzPending = null; return; }
      if (msg.t === "full") { S.game = msg.game; S.hostPlayers = msg.players; }
      if (msg.play) { S.play = msg.play; if (!S.rtts.length) S.clockOffset = Date.now() - msg.now; buildIndex(); }
      if (msg.joined) S.joined = msg.joined;
      if (msg.counts) S.counts = msg.counts;
      if (msg.rules) { S.rules = msg.rules; applySkin(msg.rules.skin); }   // linked phones follow the TV phone's skin
      if (msg.t === "claimRefused") {
        S.myPlayer = null; LS.del("turks-quiz-show:myplayer"); S.playerKey = null;
        toast(`${pname(msg.player)} already has its buzzer (one phone each in this game).`, 4000);
      }
      if (role === "player" && S.myPlayer != null && S.play && S.myPlayer >= S.play.scores.length) S.myPlayer = null;
      renderAll();
    });
    conn.on("close", () => { if (!stale()) lost("Lost the TV phone."); });
    conn.on("error", () => { if (!stale()) lost("Lost the TV phone."); });
  };
  peer.on("open", () => {
    S.svcOpenedAt = Date.now();
    if (S.hostConn && S.hostConn.open) return;  // the broker socket came back; the TV link is still up
    dial();
  });
  peer.on("error", (err) => {
    if (S.peer !== peer || peer.whatisLost) return;
    // The fast link can miss while the main link is fine. That is not a dropped phone.
    const type = err && err.type;
    if (type === "peer-unavailable" && S.hostConn && S.hostConn.open) return;
    if (type === "network") return;              // "disconnected" follows, and that one retry is enough
    // The introduction socket failed. An open TV link does not need it. Otherwise this is the
    // 2–60s signaling backoff, not the faster schedule used when the TV phone itself is missing.
    if (type === "server-error" || type === "socket-closed" || type === "socket-error") {
      if (S.hostConn && S.hostConn.open) return;
      lost(`Link problem (${type}).`, true);
      return;
    }
    const wrongCode = type === "peer-unavailable" && S.remote && !S.remote.known;
    const why = wrongCode ? `No TV phone is showing the code ${code}. Check the code on the TV.`
      : type === "peer-unavailable" ? "The TV phone is not answering." : `Link problem (${type}).`;
    // A fresh peer hears "not registered" at once. Reusing one after that often never answers,
    // so this builds a new peer and tries again (1s, then 2s, 4s, 8s, then 10s, and 30s after 12 tries).
    lost(why);
  });
  peer.on("disconnected", () => {                // the link service is only needed to find the TV phone
    if (peer.destroyed || S.peer !== peer || peer.whatisLost) return;
    if (S.svcOpenedAt && Date.now() - S.svcOpenedAt > 30000) S.svcFails = 0;   // it had worked for a while
    S.svcOpenedAt = 0;
    if (S.hostConn && S.hostConn.open) return;  // already linked: leave that link up, and do not call the service
    lost("The link service is not answering.", true);
  });
}
const startHost = (code) => startRemote(code, "host");
function manualReconnect() {                  // keep this screen, and the 12s handshake of a game we already reached
  if (S.role !== "host" && S.role !== "player") return;
  const code = (S.remote && S.remote.code) || String(LS.get("turks-quiz-show:hostcode", "") || "");
  const role = (S.remote && S.remote.role) || S.role;
  S.retry = 0;
  startRemote(code, role, true);
}
function sendToTV(msg) {
  if (safeSend(S.hostConn, msg)) return true;
  toast("Not connected to the TV phone.");
  return false;
}
function sendBuzz() {              // a buzz with the time it was pressed, on both links, sent again until the TV phone confirms it
  // A host block is not shown here. The tap still goes out; the TV phone ignores it.
  if (!(S.hostConn && S.hostConn.open)) { toast("Not connected to the TV phone."); return false; }
  const id = Math.random().toString(36).slice(2, 10), msg = { t: "buzz", id, at: Date.now() - S.clockOffset };
  S.buzzPending = id;
  let tries = 0;
  const go = () => {
    if (S.buzzPending !== id || tries++ >= 8) return;
    safeSend(S.fastConn, msg);
    safeSend(S.hostConn, msg);
    setTimeout(go, 400);
  };
  go();
  return true;
}
function gotPong(msg) {            // the round trip, and the TV phone's clock (from the quickest of the last 10)
  const now = Date.now(), rtt = now - msg.t0;
  if (!(rtt >= 0)) return;
  S.rtts = S.rtts.concat([[rtt, (msg.t0 + now) / 2 - msg.tv]]).slice(-10);
  S.clockOffset = S.rtts.reduce((a, b) => (b[0] < a[0] ? b : a))[1];
  S.rtt = rtt;
  showSig();
}
const sigLine = () => (S.rtt != null && S.hostConn && S.hostConn.open ? ` · signal ${sigMs(S.rtt)}` : "");
function showSig() { document.querySelectorAll("#host .sig").forEach((el) => { el.textContent = sigLine(); }); }

function linkBroken(conn) {          // failed or closed only. "disconnected" often recovers; the pings are the backstop
  if (!conn) return false;
  const pc = conn.peerConnection;
  if (!pc) return false;
  const ice = pc.iceConnectionState, cs = pc.connectionState;
  return ice === "failed" || ice === "closed" || cs === "failed" || cs === "closed";
}
function linkNegotiating(conn) {    // the TV answered and the phones are still shaking hands
  if (!conn || !conn.peerConnection) return false;
  const ice = conn.peerConnection.iceConnectionState;
  return ice === "checking" || ice === "connected" || ice === "completed";
}
/* Back from a lock, another app, or a restored page. Ping a link that is still open. Dial the
   introduction service only when that link is gone, and never on top of a signaling backoff. */
function onPageWake(force) {
  if (S.role) keepAwake();
  const now = Date.now();
  // A force=true pageshow (page restored) must not be swallowed by the visibilitychange that just ran.
  if (now - wokeAt < 500 && !(force && !wokeForce)) return;
  wokeAt = now;
  wokeForce = !!force;
  const fromBg = hiddenAt > 0;
  const away = fromBg ? now - hiddenAt : 0;
  hiddenAt = 0;
  if (S.role === "host" || S.role === "player") checkRemoteLink(!!force, fromBg, away);
  else if (S.role === "tv" || S.role === "one") checkTVLink();
}
function wifiThen(fn, minWait) {
  const begun = Date.now();
  const step = () => {
    if (!settling) return;
    if (navigator.onLine === false && Date.now() - begun < 8000) {
      settleTimer = setTimeout(step, 150);
      return;
    }
    const wait = Math.max(minWait || 0, WAKE_SETTLE_MS - (Date.now() - begun));
    settleTimer = setTimeout(() => {
      if (!settling) return;
      settling = false;
      fn();
    }, wait);
  };
  clearTimeout(settleTimer);
  settling = true;
  step();
}
function rejoinAfterWake(fromBg) {
  if (settling) return;                        // this return is already waiting for Wi-Fi
  const go = () => {
    if (!S.remote || (S.role !== "host" && S.role !== "player")) return;
    startRemote(S.remote.code, S.remote.role, true);
  };
  if (!fromBg) { go(); return; }
  wifiThen(go, 0);                             // mobile Wi-Fi needs a moment, or for navigator.onLine
}
function pullRetryForward() {
  clearTimeout(S.retryTimer);
  wifiThen(() => {
    if (S.svcWait || !S.remote || (S.role !== "host" && S.role !== "player")) return;
    startRemote(S.remote.code, S.remote.role, true);
  }, 1000);
  S.retryTimer = settleTimer;                  // a second wake must not dial over this one try
}
function checkRemoteLink(force, fromBg, away) {
  if (!S.remote || (S.role !== "host" && S.role !== "player")) return;
  const peer = S.peer, conn = S.hostConn, now = Date.now();
  // A real unlock (hidden for a couple of seconds) may try the TV quickly again. At most once
  // every RETRY_RESET_GAP, and never by clearing a PeerJS signaling backoff (that gets us blocked).
  const reset = !!fromBg && away >= BG_RESET_MS && now - retryResetAt >= RETRY_RESET_GAP;
  if (reset) { retryResetAt = now; S.retry = 0; }
  // An open WebRTC link is pinged directly. Do not call peer.reconnect(): the introduction
  // service is not needed, and asking it on every unlock gets this network blocked.
  if (conn && conn.open && !linkBroken(conn)) {
    const sent = safeSend(conn, { t: "ping", t0: now, rtt: S.rtt });
    if (!sent) { rejoinAfterWake(!!fromBg); return; }
    probeUntil = now + PROBE_MS;
    const mark = S.lastTV;                     // no pong during the grace window: the open link was only pretending
    clearTimeout(wakeWatch);
    wakeWatch = setTimeout(() => {
      probeUntil = 0;
      if (!S.remote || S.lastTV !== mark) return;
      if (S.role !== "host" && S.role !== "player") return;
      rejoinAfterWake(!!fromBg);
    }, PROBE_MS);
    return;
  }
  if (reset && S.retryTimer && !S.svcWait) { pullRetryForward(); return; }
  if (S.retryTimer) return;                    // a wait is already booked, including a 2–60s signaling backoff
  // A handshake that started before this phone was hidden is stale: the sleep may have frozen it.
  // One that started while hidden (the backoff's own retry) is still young and must be left to finish,
  // or coming back would dial PeerJS again on top of that retry.
  const hiddenSince = fromBg ? now - away : 0;
  const interrupted = fromBg && (S.dialAt || 0) <= hiddenSince;
  const young = !force && !interrupted && peer && !peer.destroyed && !peer.whatisLost
      && !linkBroken(conn) && now - (S.dialAt || 0) < 8000;
  if (young) return;                           // a handshake that just started can finish
  rejoinAfterWake(!!fromBg);
}
function checkTVLink() {
  if (S.role !== "tv" && S.role !== "one") return;
  const peer = S.peer;
  // No peer, or PeerJS already destroyed it after arming a backoff (unavailable-id, or a
  // pre-open socket error). A wake must not cancel that timer or reconnect() a destroyed peer.
  // pagehide clears the timer, so a restored page still dials immediately.
  if (!peer || peer.destroyed) {
    if (!S.retryTimer) { S.peer = null; startPeerTV(); }
    return;
  }
  // A dropped introduction socket uses the 2–60s backoff. Never reconnect() in a tight loop on wake.
  if (peer.disconnected && S.tvServiceDown) S.tvServiceDown();
  let gone = false;
  const now = Date.now();
  for (const c of S.conns.concat(S.fast)) {
    if (linkBroken(c) || ((c.pinging || c.whatisFast) && now - (c.lastSeen || now) > DEAD_MS)) { dropConn(c); gone = true; }
  }
  if (gone) { renderAll(); broadcast(); } else renderCode();
}
// every PING_MS: the linked phones check the link; the TV phone drops phones it no longer hears from
setInterval(() => {
  const now = Date.now();
  if (S.role === "tv" || S.role === "one") {
    let gone = false;
    for (const c of S.conns.concat(S.fast))
      if (linkBroken(c) || ((c.pinging || c.whatisFast) && now - (c.lastSeen || now) > DEAD_MS)) { dropConn(c); gone = true; }
    if (gone) { renderAll(); broadcast(); } else renderCode();
  } else if ((S.role === "host" || S.role === "player") && S.remote) {
    // The signaling backoff cools off once the peer has stayed up, even if "disconnected" never fired.
    if (!S.svcWait && S.peer && S.peer.open && !S.peer.disconnected && S.svcOpenedAt && now - S.svcOpenedAt > 30000)
      S.svcFails = 0;
    if (S.hostConn && S.hostConn.open) {
      safeSend(S.hostConn, { t: "ping", t0: now, rtt: S.rtt });
      if (linkBroken(S.hostConn) && S.lostNow) S.lostNow("Lost the TV phone.");
      else if (!(probeUntil && now < probeUntil) && now - S.lastTV > LOST_MS && S.lostNow)
        S.lostNow("No answer from the TV phone.");   // held during a wake probe so the heartbeat cannot win the race
    } else if (!S.retryTimer && S.lostNow && S.dialAt && S.peer && !S.peer.destroyed && !S.peer.whatisLost) {
      // A missing TV usually answers at once. If that answer never comes, don't sit on "Connecting".
      const slow = S.remote.known || linkNegotiating(S.hostConn);
      if (now - S.dialAt > (slow ? 12000 : 4000)) {
        const code = S.remote.code;
        S.lostNow(S.remote.known ? "The TV phone is not answering." : `No TV phone is showing the code ${code}. Check the code on the TV.`);
      }
    }
    showSig();
  }
}, PING_MS);

// ------------------------------------------------------------------------------------------------ start and leave
function startGame(role, fresh) {
  S.sawBuzzer = false;                           // a new showing waits until a buzzer actually joins
  unlockMedia();                                 // first: still inside the tap
  if (fresh) {
    S.game = JSON.parse(JSON.stringify(S.parsed.game));
    LS.set("turks-quiz-show:game", S.game);
    S.play = { round: "first", scores: Array(S.settings.count).fill(0), used: [], bonus: chooseBonus(S.game),
               cur: null, final: null, lockedOut: [], picker: null, started: new Date().toLocaleString() };
    S.history = [];
  }
  if (!fresh && S.play && !S.settings.lockout) S.play.lockedOut = [];
  else if (S.play && !Array.isArray(S.play.lockedOut)) S.play.lockedOut = [];
  S.play.role = role;
  savePlay();
  buildIndex();
  S.role = role;
  S.ui.bonusPlayer = null;
  S.ui.scoreEdit = false;
  keepAwake();
  view("show");
  renderShow();
  startPeerTV();                                 // both modes: the host's phone and the players' buzzers join with its code
}
function leaveGame(finished) {          // finished: the game is over, so it is not offered as "Continue"
  clearBuzzRace();                               // don't award a buzz after this phone has left the game
  voiceHalt();                                   // a phrase still in its cancel window must not judge after we leave
  const hostEl = $("#host");
  if (hostEl) hostEl.classList.remove("turned", "cw");
  forgetSession();                               // an explicit leave must not auto-rejoin on the next load
  if (finished && S.role !== "host") LS.del("turks-quiz-show:play");
  stopPeer();
  try { if (S.wake) S.wake.release(); } catch (e) { /* fine */ }
  stopAwakeVideo();
  setMedia(null, null);
  S.role = null;
  applySkin(S.settings.skin);
  S.game = LS.get("turks-quiz-show:game", null);           // this phone's own saved game (the host's phone showed the TV's)
  S.play = LS.get("turks-quiz-show:play", null);
  if (S.play && !S.game) S.play = null;
  view("setup");
  renderSetup();
}

function setLockout(on) {
  S.settings.lockout = !!on;
  saveSettings();
  if (!S.settings.lockout && S.play && Array.isArray(S.play.lockedOut) && S.play.lockedOut.length) {
    S.play.lockedOut = [];
    savePlay();
  }
  if (S.role === "one" || S.role === "tv" || S.role === "host") renderAll();
  else renderSetup();
}

// ------------------------------------------------------------------------------------------------ setup screen
function renderSetup() {
  const el = $("#setup");
  const pr = S.parsed, ok = pr && pr.game && !pr.errors.length;
  const n = S.settings.count;
  const kids = [h("h1", { class: "logo" }, "Turk's ", h("span", { text: "Quiz Show" })),
    h("div", { class: "sub", text: "A family quiz show. The clue goes on the TV, and you answer with a question." }),
    h("div", { class: "row" }, h("span", { text: "Skin:" }),
      h("select", { onchange: (e) => { S.settings.skin = e.target.value; saveSettings(); applySkin(S.settings.skin); } },
        SKINS.map(([v, t]) => h("option", { value: v, selected: v === S.settings.skin, text: t }))))];

  // joining someone else's game (host's phone, buzzer, host view): nothing else on this screen is needed
  const urlCode = urlRoomCode();
  const codeIn = h("input", { class: "code", maxlength: 4, placeholder: "CODE", value: urlCode || LS.get("turks-quiz-show:hostcode", "") || "", autocapitalize: "characters", autocomplete: "off" });
  kids.push(h("details", { class: "card join", open: !!urlCode }, h("summary", {}, h("b", { text: "Joining a game shown on another phone? " }), h("span", { class: "muted", text: "(host's phone or buzzer)" })),
    h("div", { class: "row" }, h("span", { text: "Code from the top of the TV:" }), codeIn),
    urlCode ? h("div", { class: "muted", text: "This code came from the QR code. You'll join as a buzzer. Tap Host's phone instead if you are running the game." }) : null,
    h("div", { class: "row" }, h("button", { class: "btn go", onclick: () => startHost(codeIn.value) }, "Host's phone"),
      h("button", { class: urlCode ? "btn primary" : "btn go", onclick: () => startRemote(codeIn.value, "player") }, "Buzzer (player or team)")),
    h("div", { class: "muted", text: "Not linking? Host view: load the same game below (1. The game), then:" }),
    h("div", { class: "row" }, h("button", { class: "btn", disabled: !(pr && pr.game), onclick: () => { S.role = "hostview"; view("host"); renderHostView(); } }, "Host view (not linked)"))));

  // the game: a ready-made pick list, and the original upload
  const gameCard = h("div", { class: "card" }, h("h2", { text: "1. The game" }));
  if (CATALOG === null) gameCard.append(h("p", { class: "muted", text: "Loading ready-made games..." }));
  else if (CATALOG.length) {
    gameCard.append(h("p", { class: "pickhint", text: "Pick a ready-made game, or upload your own spreadsheet." }));
    gameCard.append(h("div", { class: "picks", role: "listbox", "aria-label": "Ready-made games" }, CATALOG.map((g) => {
      const on = S.book && S.book.builtin === g.file;
      return h("button", { type: "button", class: "pick" + (on ? " on" : ""), role: "option", "aria-selected": on ? "true" : "false",
        onclick: () => selectBuiltin(g) },
        h("span", { class: "pick-title", text: g.title }),
        g.audience ? h("span", { class: "aud " + (String(g.audience).toLowerCase() === "adults" ? "adults" : "kids"), text: g.audience }) : null);
    })));
  }
  if (S.catalogError) gameCard.append(h("p", { class: "warn", text: S.catalogError }));
  gameCard.append(h("div", { class: "or", text: "Or upload your own" }),
    h("div", { class: "row" }, h("button", { class: "btn", type: "button", onclick: () => $("#files").click() }, "Load spreadsheet..."),
      h("span", { class: "muted", text: "Excel, Numbers or CSV, plus any photos and videos (tap Select, then the files)." })));
  if (S.book) {
    const when = S.book.builtin ? "ready-made" : `loaded ${S.book.loaded || ""}`;
    gameCard.append(h("div", { class: "loadedline" }, h("b", { text: S.book.file }), h("span", { class: "muted", text: `  · ${when}` })));
    if (S.book.sheets && S.book.sheets.length > 1) {
      const sel = h("select", { onchange: (e) => { S.book.sheet = +e.target.value; LS.set("turks-quiz-show:book", S.book); parseCurrent(); renderSetup(); } },
        S.book.sheets.map((s, i) => h("option", { value: i, selected: i === S.book.sheet, text: s.name })));
      gameCard.append(h("div", { class: "row" }, h("span", { text: "Sheet:" }), sel));
    }
    if (pr && pr.game) {
      const g = pr.game, R1 = g.rounds.first, R2 = g.rounds.second;
      const desc = (R, name) => (R ? `${name}: ${R.cats.length} categories, ${R.cats.reduce((s, c) => s + c.clues.length, 0)} clues` : `${name}: none`);
      gameCard.append(h("div", { class: "muted", text: `${desc(R1, "First round")} · ${desc(R2, "second round")} · final: ${g.final ? "yes" : "none"} · photos / videos: ${S.media.length}` }));
    }
    if (pr && (pr.errors.length || pr.warnings.length)) {
      gameCard.append(h("ul", { class: "probs" }, pr.errors.map((e) => h("li", { class: "err", text: e })),
        pr.warnings.map((w) => h("li", { class: "warn", text: w }))));
    } else if (ok) gameCard.append(h("div", { class: "ok", text: "✓ Ready to play." }));
  } else if (CATALOG !== null) gameCard.append(h("p", { class: "muted", text: "No game selected yet." }));
  if (S.loadNote && S.loadNote.length) gameCard.append(h("div", { class: "muted", style: "margin-top:6px" }, S.loadNote.join(" ")));
  kids.push(gameCard);

  // players
  const setMode = (mode) => {
    const from = S.settings.mode === "teams" ? "Team" : "Player", to = mode === "teams" ? "Team" : "Player";
    S.players.forEach((pl, i) => { if (pl.name === `${from} ${i + 1}`) pl.name = `${to} ${i + 1}`; });
    S.settings.mode = mode; saveSettings(); savePlayers(); renderSetup();
  };
  const pc = h("div", { class: "card" }, h("h2", { text: "2. Players or teams" }),
    h("div", { class: "row" }, h("span", { text: "Playing as:" }),
      h("select", { onchange: (e) => setMode(e.target.value) },
        h("option", { value: "players", selected: !teams(), text: "players" }),
        h("option", { value: "teams", selected: teams(), text: "teams (several people each)" }))),
    h("div", { class: "row" }, h("span", { text: T("How many players:", "How many teams:") }), h("select", { onchange: (e) => { S.settings.count = +e.target.value; saveSettings(); renderSetup(); } },
      range(MAX_PLAYERS).map((k) => k + 1).map((k) => h("option", { value: k, selected: k === n, text: k })))));
  for (let i = 0; i < n; i++) {
    const pl = S.players[i];
    const icon = playerIcon(pl, i);
    const label = (TEAM_ICONS.find(([mark]) => mark === icon) || [, "icon"])[1];
    pc.append(h("div", { class: "prow" },
      h("button", { type: "button", class: "face iconface", style: `background:${COLORS[i]}`,
        title: `Choose an icon (${label})`,
        "aria-label": `Choose an icon for ${pl.name}. Current icon: ${label}.`,
        onclick: () => openIconPicker(i), text: icon }),
      h("input", { type: "text", value: pl.name, maxlength: 18, onchange: (e) => { pl.name = e.target.value.trim() || defaultName(i); savePlayers(); } })));
  }
  pc.append(h("div", { class: "muted", text: "Tap an icon to pick a picture. Each player or team starts with a different one. Names and icons are remembered on this phone." }));
  kids.push(pc);

  // settings
  const tsel = (val, opts, fn) => h("select", { onchange: (e) => fn(+e.target.value) },
    opts.map(([v, t]) => h("option", { value: v, selected: v === val, text: t })));
  const buzzCard = h("div", { class: "card" }, h("h2", { text: "Buzzers (players' phones)" }),
    h("div", { class: "row" }, h("span", { text: "Buzzers open:" }),
      h("select", { onchange: (e) => { S.settings.buzzOpen = e.target.value; saveSettings(); } },
        h("option", { value: "host", selected: S.settings.buzzOpen !== "auto", text: "when the host taps Open buzzers" }),
        h("option", { value: "auto", selected: S.settings.buzzOpen === "auto", text: "automatically when the clue appears" }))),
    h("div", { class: "row" }, h("span", { text: "Buzzing too early locks the player out for:" }),
      h("select", { onchange: (e) => { S.settings.buzzLock = +e.target.value; saveSettings(); } },
        [[0, "no lockout"], [250, "0.25 second"], [500, "0.5 second"], [1000, "1 second"]].map(([v, t]) =>
          h("option", { value: v, selected: v === S.settings.buzzLock, text: t })))),
    h("div", { class: "row" }, h("span", { text: "Buzzer phones per player / team:" }),
      h("select", { onchange: (e) => { S.settings.oneBuzzer = e.target.value === "one"; saveSettings(); } },
        h("option", { value: "any", selected: !S.settings.oneBuzzer, text: "any number" }),
        h("option", { value: "one", selected: !!S.settings.oneBuzzer, text: "one (the fairest for teams)" }))),
    h("div", { class: "row" }, h("span", { text: "Buzzer lockout:" }),
      h("button", { type: "button", class: "btn small lockset", role: "switch",
        "aria-checked": S.settings.lockout ? "true" : "false",
        "aria-label": "Buzzer lockout",
        onclick: () => setLockout(!S.settings.lockout) },
        S.settings.lockout ? "On" : "Off")),
    h("div", { class: "muted", text: S.settings.lockout
      ? "On: the host can block a buzzer. Only the host sees who is blocked. The TV and that player's phone look normal, and their buzz is ignored."
      : "Off: no one is blocked, and the block buttons stay hidden. Turn this on only when you need it." }),
    h("div", { class: "muted", text: "Optional: if no player joins with a phone, the game plays without buzzers." }),
    h("div", { class: "row" }, h("span", { text: "Answers by voice:" }),
      h("button", { type: "button", class: "btn small", id: "voiceSetup", onclick: voiceSheet }, voiceSetupLabel())),
    h("div", { class: "muted", text: "Off to start, and only on the phone that judges. Set a phrase for right and one for wrong (or tap Record and say it). After a player buzzes in, that phrase marks the answer, with 2 seconds to cancel. The ✓ and ✗ buttons still work." }));
  kids.push(h("div", { class: "card" }, h("h2", { text: "3. Timer" }),
    h("div", { class: "row" }, h("span", { text: "Clue timer:" }),
      tsel(S.settings.timer, [[0, "Off"], [10, "10 seconds"], [15, "15 seconds"], [20, "20 seconds"], [30, "30 seconds"], [45, "45 seconds"], [60, "60 seconds"]],
        (v) => { S.settings.timer = v; saveSettings(); }),
      h("span", { text: "Final:" }),
      tsel(S.settings.finalTimer, [[0, "Off"], [30, "30 seconds"], [45, "45 seconds"], [60, "60 seconds"], [90, "90 seconds"]],
        (v) => { S.settings.finalTimer = v; saveSettings(); })),
    h("div", { class: "muted", text: "With the timer off you can still start it from the buttons for a single clue." })));
  kids.push(buzzCard);

  // play: how, then Go (the last thing on the screen, so everything above can be set first)
  const playCard = h("div", { class: "card" }, h("h2", { text: "4. Play" }));
  const saved = S.play && S.game;
  const pm = S.settings.playMode === "tv" ? "tv" : "one";
  const radio = (v, title, note) => h("label", { class: "choice" },
    h("input", { type: "radio", name: "playmode", value: v, checked: pm === v,
      onchange: () => { S.settings.playMode = v; saveSettings(); } }), h("span", {}, h("b", { text: title }), h("br"), h("span", { class: "muted", text: note })));
  playCard.append(h("div", { text: "Play on:" }),
    radio("one", "One phone", "This phone is the board and the buttons (buzzers can still join)."),
    radio("tv", "TV phone, linked", "This phone shows the game; the host's phone runs it."));
  if (saved) {
    const p = S.play;
    playCard.append(h("div", { class: "muted", style: "margin-top:10px", text: `Game in progress (${ROUND_NAME[p.round]}, started ${p.started || ""}): ` +
      range(p.scores.length).map((i) => `${pname(i)} ${fmt(p.scores[i])}`).join(", ") }),
      h("button", { class: "btn go wide", onclick: () => startGame(S.settings.playMode === "tv" ? "tv" : "one", false) }, "Continue the game in progress"));
  }
  playCard.append(h("button", { class: "btn primary gobig", disabled: !ok, onclick: () => {
    if (saved && !confirm("Start a new game? The game in progress will be lost.")) return;
    startGame(S.settings.playMode === "tv" ? "tv" : "one", true);
  } }, saved ? "Go! (new game)" : "Go!"));
  if (!ok) playCard.append(h("div", { class: "muted", text: "Pick a ready-made game, or load a spreadsheet, first (1. The game)." }));
  kids.push(playCard);

  kids.push(helpCard());
  kids.push(h("div", { class: "ver" }, `Turk's Quiz Show · ${VERSION}`));
  el.replaceChildren(...kids, h("a", { class: "dash", href: "../" }, "All Turk's Puzzles"));
}

function helpCard() {
  const t = (rows) => h("table", {}, rows.map((r, i) => h("tr", {}, r.map((c) => h(i ? "td" : "th", { text: c })))));
  return h("div", { class: "card help" }, h("h2", { text: "How to play" }),
    h("details", {}, h("summary", { text: "The spreadsheet" }),
      h("p", { text: "One sheet holds the whole game. The first row has these headings (any order):" }),
      t([["Column", "What to put in it"],
         ["Comment", "Blank = use the row. Anything typed here = skip the row."],
         ["Round", "first, second or final"],
         ["Category", "The category (spelled the same for all its clues)"],
         ["Points", "For example 100-500 in the first round, 200-1000 in the second. Blank for the final."],
         ["Question", "What the players must say, like \"What is Paris?\" (the host sees it)"],
         ["Answer", "The clue shown on the TV"],
         ["Bonus", "Y = a bonus square. N = never a bonus. Blank: if no square of the round is Y, the game picks 1 at random in the first round and 2 in the second."],
         ["Note", "Yours. Turk's Quiz Show ignores it."],
         ["Media", "Optional: the file name of a photo or video shown with the clue (the final can have one too)."]]),
      h("p", { text: "Put the spreadsheet and its photos and videos in one folder (OneDrive, iCloud ...). Load game > Browse > that folder > Select > tap the spreadsheet and every photo / video > Open. Load only the spreadsheet again later and the photos already loaded are kept." }),
      h("p", { text: "Ready-made games are listed under 1. The game. To add another one later, drop a JSON file in games/ and add one line to games/index.json (see the quiz-show README)." }),
      h("p", {}, "A sample spreadsheet to copy, with pictures and a video: ", h("a", { href: "sample/quiz-show-sample.zip", text: "quiz-show-sample.zip" }),
        ". On the iPhone: tap it, Download, then open it in Files to unzip it.")),
    h("details", {}, h("summary", { text: "Playing" }),
      h("p", { text: "Tap a square: the clue fills the screen. The players answer out loud with a question. Tap ✓ or ✗ for a player: right adds the points, wrong takes them away, and others can still try. Show question shows it on the TV. Board goes back to the board, where Picks next marks the last player with a right answer: they pick the next square." }),
      h("p", { text: "Bonus square: tap who found it and type the bet (up to their score, or up to the round's top value if that is more). Right adds the bet, wrong takes it away." }),
      h("p", { text: "Final: players with more than 0 points write their bet on paper after seeing the category. After the question is shown, type each bet and tap ✓ or ✗." }),
      h("p", { text: "Home (during a game) asks before going back to this screen, and it keeps the saved game. ☰ (top right) has Undo, Change scores, Settings (skin, timers, buzzers - they can change during a game), Skip, Back to setup and All Turk's Puzzles. The game is saved as you play: closing the page does not lose it, and Back to setup > Continue picks it up again. Starting a new game asks before it replaces the saved one." })),
    h("details", {}, h("summary", { text: "On the TV" }),
      h("p", { text: "Turn the phone sideways, Rotation Lock off. Control Center > Screen Mirroring > your TV. Best opened from the Home Screen icon (Share > Add to Home Screen): no Safari bars. The Home Screen icon keeps its own saved game, players and icons, separate from Safari." }),
      h("p", { text: "Settings > Display & Brightness > Auto-Lock > Never while playing: if the phone locks, mirroring stops." }),
      h("p", { text: "Skin (top of this screen, or ☰ > Settings during a game): Original, Christmas (with falling snow), Easter (pastel colors and confetti), Beach (sun and sand), Football Field (turf and yard lines), or Baseball Field (outfield, clay, and chalk). The host's phone and the buzzers follow the TV phone's skin." }),
      h("p", { text: "Video sound: if a video plays without sound, tap \"Tap for sound\" on the TV phone." }),
      h("p", { text: "Sounds: video sound, the timer's beep (when the clue timer is on) and the buzz-in sound. On newer iPhones they play even with the phone on silent; on older ones the beeps need the silent switch off. While mirroring, the sound comes from the TV: check its volume." })),
    h("details", {}, h("summary", { text: "Two phones (linked)" }),
      h("p", { text: "TV phone: 4. Play > TV phone, linked > Go!. A 4-letter code shows at the top of the TV, next to a QR code. Tap the QR code (Enlarge) to make it big enough to scan from across the room. A phone that scans it opens this page with the code filled in and joins as a buzzer. Host's phone: open Turk's Quiz Show, tap “Joining a game shown on another phone?”, type the code, tap Host's phone. The host's phone shows the board, the question of each clue (privately), and all the buttons. Both phones need the internet (best: the same Wi-Fi). If the host's phone cannot find the TV, it keeps trying, and tells you to check the Wi-Fi and the code." }),
      h("p", { text: "If linking does not work: run the game on the TV phone as one phone, and on the host's phone load the same game and use Host view: tap the same square to see its question." })),
    h("details", {}, h("summary", { text: "Buzzers (players' phones)" }),
      h("p", { text: "Each player opens Turk's Quiz Show on their own phone, taps “Joining a game shown on another phone?”, types the code from the top of the TV, taps Buzzer (player or team), then taps their own name. Their phone becomes a big button with the clue on it, and shows the response once the TV does. The buzzer stays upright when the phone is turned sideways. A wrong answer turns that phone a deep red. On a TV-phone game, and on a one-phone game once a buzzer has joined, the score row lists each player: green “phone on” when their buzzer phone is connected, red “no phone” when it is not. A phone that drops stays “no phone”. A team with two phones shows “2 phones”. A one-phone game with no buzzers does not show that row." }),
      h("p", { text: "Answers by voice is off to start (Buzzers on this screen, or ☰ Menu during a game, on the phone that judges). Set two phrases, or tap Record and say each one. After a player buzzes in, saying the phrase marks the answer right or wrong. A bar counts down 2 seconds, and Cancel stops it. If this browser cannot listen, or the microphone is not allowed, a note says so and the ✓ and ✗ buttons still work." }),
      h("p", { text: "Teams: set Playing as to teams and name the teams (tap the icon to pick a picture). Each team member picks the team on their own phone. All of a team's phones are one buzzer: the first of them to buzz counts for the team, and they all show \"Your team is first!\". In the final, any team member can send the team's bet and answer; every phone of the team shows what was sent, and the latest one counts. The setting Buzzer phones per player / team can allow only one phone each, so a team with more phones has no edge." }),
      h("p", { text: "After the clue is read, the host taps Open buzzers (or, in the Buzzers setting, they open by themselves when the clue appears). The TV shows \"Buzz now!\", the buttons turn red, and the first to press wins: the TV phone waits a quarter of a second for presses still on the way, then beeps and shows who was first. Buzzing before they open locks that player out for a moment (a setting; it can be off). Buzzer lockout starts off. Turn it on under Buzzers when you need it. The host's phone (or the buttons on a one-phone game) then shows a compact Block row. Tap a name to block that buzzer, and tap it again to allow it. The TV and that player's phone look the same as always, and their buzz is ignored. Scores, whose turn it is, and the final are unchanged. A new game clears every block. Edit scores, on the host phone and on a one-phone game, corrects a score by 100 or to any whole number, including 0 or a negative." }),
      h("p", { text: "A buzzer phone that loses the TV phone (a lock, another app, a Wi-Fi hiccup) joins again by itself, as the same player. Coming back to the phone pings the link it already has, and only joins again if that link is dead. Reloading the page joins the same game again until you tap Leave. If the first try cannot find the TV, it keeps trying (the code may be wrong) and says to check the Wi-Fi and the code. Reconnect tries at once without leaving this screen. If the introduction service itself is not answering, the phone waits longer between tries (2 seconds, then 4, 8, 16, 32 and 60) so the service does not block this network. A phone that is already linked to the TV stays linked without it. The top of the TV shows each buzzer's signal (the round trip, for example \"Mike 40 ms\")." }),
      h("p", { text: "Screens stay on during the game: newer iPhones and iPads are asked to keep the screen on, and older ones play a tiny invisible silent video, which keeps most of them awake. If one still locks, set Settings > Display & Brightness > Auto-Lock to Never for game night." }),
      h("p", { text: "Tap ✓ or ✗ as usual. After a wrong answer the buzzers open again for the players who have not answered. Players without a phone still play: the host taps their name." }),
      h("p", { text: "Final: players with a buzzer type their bet on their phone after seeing the category, and their answer after seeing the clue - both secret. The TV shows only who is in. After Show question, the host sees each answer and bet and taps ✓ or ✗. Everyone should be on the home Wi-Fi. The first press wins, and the TV phone waits briefly so a slower link can still be first." })),
    h("details", {}, h("summary", { text: "Privacy" }),
      h("p", { text: "The spreadsheet, photos and videos are read on the phone and kept there. Nothing is uploaded. Answers by voice, if you turn it on, uses the microphone on the judging phone only. " + VOICE_PRIVACY + " When two phones link, the game goes directly from one phone to the other; a free introduction service (PeerJS) only passes the 4-letter code." })));
}

$("#files").addEventListener("change", (e) => { const f = e.target.files; loadFiles(f).finally(() => { e.target.value = ""; }); });
function openIconPicker(i) {
  const pl = S.players[i];
  if (!pl) return;
  const close = () => { $("#modal").hidden = true; };
  const current = playerIcon(pl, i);
  const grid = h("div", { class: "icon-grid", role: "listbox", "aria-label": "Icons" }, TEAM_ICONS.map(([mark, name]) =>
    h("button", { type: "button", class: "icon-pick" + (mark === current ? " on" : ""), role: "option",
      "aria-selected": mark === current ? "true" : "false", "aria-label": name, title: name,
      onclick: () => { pl.icon = mark; savePlayers(); close(); renderSetup(); } }, mark)));
  $("#modal").replaceChildren(h("div", { class: "sheet icons" },
    h("h3", { text: `Icon for ${pl.name}` }),
    h("p", { class: "muted", text: "Tap a picture. It shows on the TV, the host phone, and the buzzers." }),
    grid,
    h("button", { type: "button", class: "btn", onclick: close }, "Close")));
  $("#modal").hidden = false;
}

// ------------------------------------------------------------------------------------------------ home (back to setup) and All Turk's Puzzles
let leaveTo = null;
function gameInProgress() {
  if (!S.role) return false;
  if (S.role === "hostview") return true;
  return !!(S.play && S.play.round && S.play.round !== "end");
}
function askLeave(go, opts) {
  opts = opts || {};
  if (!gameInProgress()) { go(); return; }
  leaveTo = go;
  $("#leaveT").textContent = opts.title || "Leave this game?";
  $("#leaveP").textContent = opts.body || "You'll go back to the setup screen. Your saved game is kept, so you can continue it.";
  $("#bLeave").textContent = opts.leaveLabel || "Back to setup";
  $("#leave").hidden = false;
  if ($("#bStay").focus) $("#bStay").focus();
}
function closeLeave() { leaveTo = null; $("#leave").hidden = true; }
function goHome() {
  closeLeave();
  leaveGame(false);   // setup again; the saved game stays until a confirmed new game replaces it
}
$("#homeBtn").addEventListener("click", () => askLeave(goHome));
$("#bStay").addEventListener("click", closeLeave);
$("#bLeave").addEventListener("click", () => { const go = leaveTo; closeLeave(); if (go) go(); });
$("#leave").addEventListener("click", (e) => { if (e.target.id === "leave") closeLeave(); });
document.addEventListener("click", (e) => {
  const a = e.target.closest && e.target.closest("a.dash");
  if (!a || !gameInProgress()) return;
  e.preventDefault();
  const href = a.href;
  askLeave(() => { location.href = href; }, {
    title: "Leave this game?",
    body: "You'll go to all of Turk's Puzzles. Your saved game stays on this phone.",
    leaveLabel: "Leave",
  });
});
$("#qrclose").addEventListener("click", closeJoinQr);
$("#qrover").addEventListener("click", (e) => { if (e.target.id === "qrover") closeJoinQr(); });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!$("#leave").hidden) { e.preventDefault(); closeLeave(); return; }
  if ($("#qrover") && !$("#qrover").hidden) { e.preventDefault(); closeJoinQr(); }
});

// ------------------------------------------------------------------------------------------------ go
applySkin(S.settings.skin);
mediaSession();
parseCurrent();
preloadMedia();
if (S.play && !S.game) S.play = null;
view("setup");
renderSetup();
loadCatalog();
const urlCode = urlRoomCode();                   // a scanned QR code: ?code=ABCD
if (urlCode) LS.set("turks-quiz-show:hostcode", urlCode);
const held = savedSession();                     // a reloaded host or buzzer phone returns to its game
if (held && (!urlCode || held.code === urlCode)) startRemote(held.code, held.role);
else if (urlCode) startRemote(urlCode, "player");
if (window.__WHATIS_TEST__) window.__WHATIS_TEST__({
  S, parseSheet, chooseBonus, apply, startGame, renderShow, controlItems, buildIndex, gameInProgress, goHome,
  startRemote, startHost, startPeerTV, leaveGame, onPageWake, manualReconnect, safeSend, linkBroken, LS, CID,
  qrMatrix, joinUrl, urlRoomCode, sendBuzz, isLockedOut, sendFull, playerIcon, applySkin, openIconPicker, renderAll,
  view, pickPlayer, fitBuzz, vData, vMatch, voiceArm, voiceSheet, voiceStatusText, voiceSetupLabel,
});
