/* Headless checks for the team assignment rules. Run: node team-generator/test.js */
const { assignTeams, teamCapacities, personNameIssue, groupNameIssue, pickTeamLooks, TEAM_LOOKS, clearAttendance, restartSession, effectiveTeamCount, teamMenu } = require("./assign.js");

let passed = 0;
let failed = 0;
function check(name, cond) {
  if (cond) passed += 1;
  else { failed += 1; console.error("FAIL", name); }
}

function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function ids(teams) {
  return teams.flat().map((p) => p.id);
}

function sameTeam(teams, a, b) {
  return teams.some((team) => team.some((p) => p.id === a) && team.some((p) => p.id === b));
}

function teamOf(teams, id) {
  return teams.findIndex((team) => team.some((p) => p.id === id));
}

const older = ["o1", "o2", "o3"].map((id, i) => ({ id: id, name: "Older " + (i + 1), group: "Older" }));
const younger = ["y1", "y2", "y3"].map((id, i) => ({ id: id, name: "Younger " + (i + 1), group: "Younger" }));
const six = older.concat(younger);

let groupOk = 0;
for (let i = 0; i < 200; i++) {
  const res = assignTeams({ people: six, teamCount: 3, rng: rng(1000 + i) });
  const good = res.ok && res.teams.length === 3 && res.teams.every((team) => {
    return team.length === 2 && team.filter((p) => p.group === "Older").length === 1 && team.filter((p) => p.group === "Younger").length === 1;
  });
  if (good) groupOk += 1;
}
check("6 kids, 3 teams, 1 Older and 1 Younger on every team over 200 runs (" + groupOk + "/200)", groupOk === 200);

const eight = ["Penny", "Kaia", "Bodhi", "Turk", "Nicole", "Krissy", "Claire", "Adam"].map((name) => ({ id: name, name: name, group: null }));
let apartOk = 0;
for (let i = 0; i < 100; i++) {
  const res = assignTeams({
    people: eight,
    teamCount: 2,
    apart: [["Penny", "Kaia"]],
    rng: rng(2000 + i),
  });
  if (res.ok && !sameTeam(res.teams, "Penny", "Kaia") && ids(res.teams).length === 8) apartOk += 1;
}
check("keep-apart never puts Penny and Kaia together (" + apartOk + "/100)", apartOk === 100);

let togetherOk = 0;
for (let i = 0; i < 100; i++) {
  const res = assignTeams({
    people: eight,
    teamCount: 3,
    together: [["Penny", "Kaia"]],
    rng: rng(3000 + i),
  });
  const sizes = res.teams.map((t) => t.length).sort((a, b) => a - b);
  if (res.ok && sameTeam(res.teams, "Penny", "Kaia") && sizes.join(",") === "2,3,3") togetherOk += 1;
}
check("keep-together always honors Penny and Kaia and stays balanced (" + togetherOk + "/100)", togetherOk === 100);

let pinOk = 0;
for (let i = 0; i < 80; i++) {
  const res = assignTeams({
    people: eight,
    teamCount: 3,
    pins: { Claire: 2, Adam: 0 },
    rng: rng(4000 + i),
  });
  if (res.ok && teamOf(res.teams, "Claire") === 2 && teamOf(res.teams, "Adam") === 0) pinOk += 1;
}
check("pins put Claire on team 3 and Adam on team 1 (" + pinOk + "/80)", pinOk === 80);

const five = eight.slice(0, 5);
const uneven = assignTeams({ people: five, teamCount: 2, rng: rng(5) });
const unevenSizes = uneven.teams.map((t) => t.length).sort((a, b) => a - b);
check("5 people and 2 teams are sized 2 and 3", uneven.ok && unevenSizes.join(",") === "2,3");
check("capacity helper matches that split", teamCapacities(5, 2).slice().sort((a, b) => a - b).join(",") === "2,3");

const sevenSizes = assignTeams({ people: eight.slice(0, 7), teamCount: 3, rng: rng(7) }).teams.map((t) => t.length).sort((a, b) => a - b);
check("7 people and 3 teams are sized 2, 2, and 3", sevenSizes.join(",") === "2,2,3");

const clash = assignTeams({
  people: eight.slice(0, 4),
  teamCount: 2,
  together: [["Penny", "Kaia"]],
  apart: [["Penny", "Kaia"]],
  rng: rng(9),
});
check("together plus apart is reported, not silently ignored", clash.ok === false && /stay together/i.test(clash.message) && /stay apart/i.test(clash.message));
check("the best-effort lineup still includes everyone", ids(clash.teams).sort().join(",") === ["Penny", "Kaia", "Bodhi", "Turk"].sort().join(","));

const big = assignTeams({
  people: [
    { id: "a", name: "Penny", group: null },
    { id: "b", name: "Kaia", group: null },
    { id: "c", name: "Bodhi", group: null },
    { id: "d", name: "Turk", group: null },
  ],
  teamCount: 2,
  together: [["a", "b"], ["b", "c"]],
  rng: rng(11),
});
const bigSizes = big.teams.map((t) => t.length).sort((a, b) => a - b);
check("a keep-together trio can make sizes uneven and says so", big.ok && bigSizes.join(",") === "1,3" && /aren't the same size/i.test(big.note) && sameTeam(big.teams, "a", "b") && sameTeam(big.teams, "b", "c"));

const spread = assignTeams({
  people: [
    { id: "a1", name: "A1", group: "Older" },
    { id: "a2", name: "A2", group: "Older" },
    { id: "a3", name: "A3", group: "Older" },
    { id: "a4", name: "A4", group: "Older" },
    { id: "b1", name: "B1", group: "Younger" },
    { id: "b2", name: "B2", group: "Younger" },
  ],
  teamCount: 3,
  rng: rng(12),
});
const olderCounts = spread.teams.map((t) => t.filter((p) => p.group === "Older").length).sort((a, b) => a - b);
const youngerCounts = spread.teams.map((t) => t.filter((p) => p.group === "Younger").length).sort((a, b) => a - b);
check("4 Older and 2 Younger across 3 teams stay as even as possible", spread.ok && olderCounts.join(",") === "1,1,2" && youngerCounts.join(",") === "0,1,1");

const roster = [{ id: "1", name: "Penny" }, { id: "2", name: "Kaia" }];
check("blank person names are refused", personNameIssue(roster, "   ") === "Type a name.");
check("duplicate person names are refused ignoring case and spaces", /already on the list/.test(personNameIssue(roster, " penny ")));
check("internal spaces collapse before the comparison", /already on the list/.test(personNameIssue([{ id: "1", name: "Kyle E" }], "Kyle  E")));
check("a spaced name is stored without the extra gap", require("./assign.js").normalizeName("  Kyle  E  ") === "Kyle E");
check("renaming someone to their own name is allowed", personNameIssue(roster, "Penny", "1") === "");
check("a different name is allowed", personNameIssue(roster, "Sam") === "");

const groups = [{ id: "g1", name: "Older" }, { id: "g2", name: "Younger" }];
check("blank group names are refused", groupNameIssue(groups, "  ") === "Type a group name.");
check("duplicate group names are refused ignoring case", /already used/.test(groupNameIssue(groups, "OLDER", "g2")));
check("group names collapse internal spaces too", /already used/.test(groupNameIssue([{ id: "g", name: "Big Kids" }], "Big   Kids", "other")));
check("a group can keep its own name", groupNameIssue(groups, "Older", "g1") === "");
check("a new group name is allowed", groupNameIssue(groups, "Cousins") === "");

const lookNames = TEAM_LOOKS.map((look) => look.name.toLowerCase());
const lookFamilies = TEAM_LOOKS.map((look) => look.family);
check("the color palette uses one entry per family", new Set(lookFamilies).size === lookFamilies.length);
check("the palette does not pair navy with blue, gold with yellow, or red with coral",
  !(lookNames.some((n) => n.includes("navy")) && lookNames.some((n) => n.includes("blue"))) &&
  !(lookNames.some((n) => n.includes("gold")) && lookNames.some((n) => n.includes("yellow"))) &&
  !(lookNames.some((n) => n.includes("red")) && lookNames.some((n) => n.includes("coral"))));
let colorOk = 0;
for (let i = 0; i < 40; i++) {
  const looks = pickTeamLooks(8, rng(7000 + i));
  const families = looks.map((look) => look.family);
  if (looks.length === 8 && new Set(families).size === 8) colorOk += 1;
}
check("eight teams in one result never share a color family (" + colorOk + "/40)", colorOk === 40);

const stale = assignTeams({
  people: eight.slice(0, 4),
  teamCount: 2,
  pins: { Penny: 5, Kaia: 0 },
  rng: rng(21),
});
check("a pin past the team count is skipped and the lineup still succeeds",
  stale.ok && teamOf(stale.teams, "Penny") >= 0 && teamOf(stale.teams, "Penny") < 2 && teamOf(stale.teams, "Kaia") === 0 && /pin was skipped/i.test(stale.note) && /Team 6/.test(stale.note));
check("the skipped pin is reported", stale.ignoredPins.some((pin) => pin.id === "Penny" && pin.team === 6));

function contrastWithWhite(hex) {
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const L = 0.2126 * lin(parseInt(hex.slice(1, 3), 16)) + 0.7152 * lin(parseInt(hex.slice(3, 5), 16)) + 0.0722 * lin(parseInt(hex.slice(5, 7), 16));
  return (1.05) / (L + 0.05);
}
const orange = TEAM_LOOKS.find((look) => look.family === "orange");
const gold = TEAM_LOOKS.find((look) => look.family === "bronze");
const lime = TEAM_LOOKS.find((look) => look.family === "lime");
check("lime and orange white text meets WCAG AA", orange.ink === "#fff" && lime.ink === "#fff" && contrastWithWhite(orange.color) >= 4.5 && contrastWithWhite(lime.color) >= 4.5);
check("orange and gold are not the same shade", ciede2000(orange.color, gold.color) >= 10);

const savedSession = {
  nextId: 4,
  nextGroup: 3,
  people: [
    { id: "1", name: "Penny", here: true, groupId: "g1" },
    { id: "2", name: "Kaia", here: true, groupId: null },
  ],
  groups: [{ id: "g1", name: "Older" }, { id: "g2", name: "Younger" }],
  together: [["1", "2"]],
  apart: [["2", "1"]],
  pins: [{ id: "1", team: 2 }],
  teamCount: 3,
  mute: true,
};
const loadedPeople = clearAttendance(savedSession.people);
check("loading clears every here-today check", loadedPeople.every((p) => p.here === false) && loadedPeople.map((p) => p.name).join(",") === "Penny,Kaia");
check("loading keeps group assignments on the roster", loadedPeople[0].groupId === "g1" && savedSession.people[0].here === true);
const restarted = restartSession(savedSession);
check("restart clears checks and results", restarted.results === null && restarted.state.people.every((p) => p.here === false));
check("a saved team count stays 4 when nobody is checked", effectiveTeamCount(4, 0) === 4);
const emptyMenu = teamMenu(4, 0);
check("the disabled teams menu shows the saved count", emptyMenu.disabled && emptyMenu.selected === 4 && emptyMenu.options.indexOf(4) !== -1 && emptyMenu.options[0] === 2);
check("checking 6 people still uses the saved 4 teams", effectiveTeamCount(4, 6) === 4);
const pinnedSix = ["Penny", "Kaia", "Bodhi", "Turk", "Claire", "Adam"].map((name) => ({ id: name, name: name, here: true, group: null }));
let kept = { people: clearAttendance(pinnedSix), teamCount: 4, pins: [{ id: "Claire", team: 4 }], groups: [{ id: "g1", name: "Older" }], together: [["Penny", "Kaia"]], apart: [], mute: false };
check("reload leaves the team count and the Team 4 pin in place", kept.teamCount === 4 && kept.pins[0].team === 4 && kept.people.every((p) => !p.here));
kept.people.forEach((p) => { p.here = true; });
const keptCount = effectiveTeamCount(kept.teamCount, kept.people.filter((p) => p.here).length);
const keptDraw = assignTeams({ people: kept.people, teamCount: keptCount, pins: { Claire: 3 }, rng: rng(44) });
check("after reload, 6 checked people show 4 teams and honor the pin", keptCount === 4 && keptDraw.ok && teamOf(keptDraw.teams, "Claire") === 3);
const keptRestart = restartSession(kept);
check("restart keeps 4 teams and the Team 4 pin", keptRestart.results === null && keptRestart.state.teamCount === 4 && keptRestart.state.pins[0].team === 4 && keptRestart.state.people.every((p) => !p.here));
keptRestart.state.people.forEach((p) => { p.here = true; });
const keptCount2 = effectiveTeamCount(keptRestart.state.teamCount, 6);
const keptDraw2 = assignTeams({ people: keptRestart.state.people, teamCount: keptCount2, pins: { Claire: 3 }, rng: rng(45) });
check("after restart, 6 checked people still show 4 teams and honor the pin", keptCount2 === 4 && keptDraw2.ok && teamOf(keptDraw2.teams, "Claire") === 3 && keptRestart.state.together.length === 1);

function ciede2000(hex1, hex2) {
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const toLab = (hex) => {
    const r = lin(parseInt(hex.slice(1, 3), 16));
    const g = lin(parseInt(hex.slice(3, 5), 16));
    const b = lin(parseInt(hex.slice(5, 7), 16));
    const x = r * 0.4124564 + g * 0.3575761 + b * 0.1804375;
    const y = r * 0.2126729 + g * 0.7151522 + b * 0.0721750;
    const z = r * 0.0193339 + g * 0.1191920 + b * 0.9503041;
    const d = 6 / 29;
    const f = (t) => t > d * d * d ? Math.cbrt(t) : t / (3 * d * d) + 4 / 29;
    const fx = f(x / 0.95047), fy = f(y / 1), fz = f(z / 1.08883);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  };
  const [L1, a1, b1] = toLab(hex1);
  const [L2, a2, b2] = toLab(hex2);
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2), Cbar = (C1 + C2) / 2;
  const C7 = Math.pow(Cbar, 7);
  const G = 0.5 * (1 - Math.sqrt(C7 / (C7 + Math.pow(25, 7))));
  const a1p = (1 + G) * a1, a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
  const hue = (a, b) => { if (!a && !b) return 0; let h = Math.atan2(b, a) * 180 / Math.PI; return h < 0 ? h + 360 : h; };
  const h1 = hue(a1p, b1), h2 = hue(a2p, b2);
  let dh = 0;
  if (C1p * C2p) { dh = h2 - h1; if (dh > 180) dh -= 360; else if (dh < -180) dh += 360; }
  const dL = L2 - L1, dC = C2p - C1p, dH = 2 * Math.sqrt(C1p * C2p) * Math.sin(dh * Math.PI / 360);
  const Lp = (L1 + L2) / 2, Cp = (C1p + C2p) / 2;
  let hb = h1 + h2;
  if (C1p * C2p) { hb = Math.abs(h1 - h2) > 180 ? (h1 + h2 + 360) / 2 : (h1 + h2) / 2; if (hb >= 360) hb -= 360; }
  const rad = Math.PI / 180;
  const T = 1 - 0.17 * Math.cos((hb - 30) * rad) + 0.24 * Math.cos(2 * hb * rad) + 0.32 * Math.cos((3 * hb + 6) * rad) - 0.20 * Math.cos((4 * hb - 63) * rad);
  const dth = 30 * Math.exp(-Math.pow((hb - 275) / 25, 2));
  const Cp7 = Math.pow(Cp, 7);
  const Rc = 2 * Math.sqrt(Cp7 / (Cp7 + Math.pow(25, 7)));
  const Sl = 1 + (0.015 * Math.pow(Lp - 50, 2)) / Math.sqrt(20 + Math.pow(Lp - 50, 2));
  const Sc = 1 + 0.045 * Cp, Sh = 1 + 0.015 * Cp * T, Rt = -Math.sin(2 * dth * rad) * Rc;
  return Math.sqrt(Math.pow(dL / Sl, 2) + Math.pow(dC / Sc, 2) + Math.pow(dH / Sh, 2) + Rt * (dC / Sc) * (dH / Sh));
}
let closest = 99;
let closestPair = "";
for (let i = 0; i < TEAM_LOOKS.length; i++) {
  for (let j = i + 1; j < TEAM_LOOKS.length; j++) {
    const d = ciede2000(TEAM_LOOKS[i].color, TEAM_LOOKS[j].color);
    if (d < closest) { closest = d; closestPair = TEAM_LOOKS[i].name + " / " + TEAM_LOOKS[j].name; }
  }
}
check("every pair of team colors is at least CIEDE2000 10 apart (" + closest.toFixed(1) + " " + closestPair + ")", closest >= 10);
const goldLook = TEAM_LOOKS.find((look) => look.family === "bronze");
check("deep amber gold contrasts with its text", contrastWithWhite(goldLook.color) >= 4.5 && goldLook.ink === "#fff");

check("restart keeps the roster, groups, rules, pins, team count, and mute",
  restarted.state.people.map((p) => p.name).join(",") === "Penny,Kaia" &&
  restarted.state.groups.map((g) => g.name).join(",") === "Older,Younger" &&
  restarted.state.together.length === 1 && restarted.state.apart.length === 1 &&
  restarted.state.pins[0].team === 2 && restarted.state.teamCount === 3 && restarted.state.mute === true);

check("indigo is gone and blue is not paired with it", !TEAM_LOOKS.some((look) => look.family === "indigo" || /indigo/i.test(look.name)));
check("no team color is nearly white", TEAM_LOOKS.every((look) => {
  const r = parseInt(look.color.slice(1, 3), 16);
  const g = parseInt(look.color.slice(3, 5), 16);
  const b = parseInt(look.color.slice(5, 7), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 < 210;
}));
const blue = TEAM_LOOKS.find((look) => look.family === "blue");
const lemon = TEAM_LOOKS.find((look) => look.family === "lemon");
check("Blue Sharks and Lemon Lemurs are different families", blue && lemon && blue.color !== lemon.color && blue.family !== lemon.family);

[17, 20, 30].forEach((n) => {
  const people = [];
  for (let i = 0; i < n; i++) people.push({ id: "p" + i, name: "Person " + i, group: null });
  let threw = false;
  let res = null;
  let looks = null;
  try {
    res = assignTeams({ people: people, teamCount: n, rng: rng(9000 + n) });
    looks = pickTeamLooks(n, rng(9100 + n));
    looks.forEach((look) => { if (!look.color || !look.name || !look.ink) throw new Error("missing look"); });
  } catch (e) {
    threw = true;
  }
  const placed = res && res.teams && res.teams.length === n && ids(res.teams).length === n && new Set(ids(res.teams)).size === n;
  const families = TEAM_LOOKS.length;
  const suffixOk = looks && looks.slice(families).every((look) => / 2$/.test(look.name)) && looks.slice(0, families).every((look) => !/ \d+$/.test(look.name));
  check(n + " teams place every person and every team has a look", !threw && placed && looks && looks.length === n && suffixOk);
});

console.log(passed + " passed, " + failed + " failed");
if (failed) process.exit(1);
