/* Random team assignment. No browser APIs, so the node tests can load it directly.
   Hard rules: keep-together blocks, keep-apart, pins, even group spread, and team
   sizes that differ by at most 1. A keep-together block bigger than a fair team
   may make the sizes uneven; that is allowed and explained. If a rule still
   cannot be kept, the result says which one and returns the closest full lineup. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TeamAssign = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function teamCapacities(n, k) {
    const base = Math.floor(n / k);
    const extra = n % k;
    const caps = [];
    for (let i = 0; i < k; i++) caps.push(base + (i < extra ? 1 : 0));
    return caps;
  }

  function shuffle(list, rng) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  }

  function pairKey(a, b) {
    return a < b ? a + "\0" + b : b + "\0" + a;
  }

  function nameList(items) {
    const names = items.map((p) => p.name);
    if (names.length === 0) return "Someone";
    if (names.length === 1) return names[0];
    if (names.length === 2) return names[0] + " and " + names[1];
    return names.slice(0, -1).join(", ") + ", and " + names[names.length - 1];
  }

  function emptyResult(message) {
    return { ok: false, teams: [], message: message, note: "", ignoredPins: [] };
  }

  function normalizeName(name) {
    return String(name == null ? "" : name).trim().replace(/\s+/g, " ");
  }

  function personNameIssue(people, name, exceptId) {
    const trimmed = normalizeName(name);
    if (!trimmed) return "Type a name.";
    const key = trimmed.toLowerCase();
    const taken = (people || []).some((p) => p && p.id !== exceptId && normalizeName(p.name).toLowerCase() === key);
    return taken ? trimmed + " is already on the list." : "";
  }

  function groupNameIssue(groups, name, exceptId) {
    const trimmed = normalizeName(name);
    if (!trimmed) return "Type a group name.";
    const key = trimmed.toLowerCase();
    const taken = (groups || []).some((g) => g && g.id !== exceptId && normalizeName(g.name).toLowerCase() === key);
    return taken ? "That group name is already used." : "";
  }

  /* One look per color family, so a lineup never pairs navy with blue, gold with yellow, or red with coral. */
  const TEAM_LOOKS = [
    { name: "Red Dragons", color: "#e11d48", ink: "#fff", family: "red" },
    { name: "Orange Tigers", color: "#c2410c", ink: "#fff", family: "orange" },
    { name: "Bronze Eagles", color: "#78350f", ink: "#fff", family: "bronze" },
    { name: "Lime Lizards", color: "#4d7c0f", ink: "#fff", family: "lime" },
    { name: "Green Geckos", color: "#15803d", ink: "#fff", family: "green" },
    { name: "Teal Turtles", color: "#0f766e", ink: "#fff", family: "teal" },
    { name: "Blue Sharks", color: "#1d4ed8", ink: "#fff", family: "blue" },
    { name: "Lemon Lemurs", color: "#eab308", ink: "#1a2350", family: "lemon" },
    { name: "Purple Unicorns", color: "#7c3aed", ink: "#fff", family: "purple" },
    { name: "Pink Dolphins", color: "#db2777", ink: "#fff", family: "pink" },
    { name: "Magenta Macaws", color: "#c026d3", ink: "#fff", family: "magenta" },
    { name: "Stone Bears", color: "#44403c", ink: "#fff", family: "stone" },
    { name: "Silver Foxes", color: "#475569", ink: "#fff", family: "silver" },
    { name: "Black Panthers", color: "#1c1917", ink: "#fff", family: "black" },
    { name: "Maroon Moose", color: "#9f1239", ink: "#fff", family: "maroon" },
    { name: "Tan Toads", color: "#d6b184", ink: "#1a2350", family: "tan" },
  ];

  function pickTeamLooks(count, rng) {
    const n = Math.max(0, count | 0);
    if (!n || !TEAM_LOOKS.length) return [];
    const order = shuffle(TEAM_LOOKS, rng || Math.random);
    const out = [];
    let lap = 0;
    while (out.length < n) {
      const suffix = lap === 0 ? "" : " " + (lap + 1);
      for (let i = 0; i < order.length && out.length < n; i++) {
        const item = order[i];
        out.push({ name: item.name + suffix, color: item.color, ink: item.ink, family: item.family });
      }
      lap += 1;
    }
    return out;
  }

  function effectiveTeamCount(savedCount, hereCount) {
    let k = savedCount | 0;
    if (k < 2) k = 2;
    if (hereCount >= 2 && k > hereCount) return hereCount;
    return k;
  }

  function teamMenu(savedCount, hereCount) {
    const saved = effectiveTeamCount(savedCount, 0);
    const limit = hereCount >= 2 ? hereCount : Math.max(2, saved);
    const options = [];
    for (let k = 2; k <= limit; k++) options.push(k);
    const selected = hereCount >= 2 ? effectiveTeamCount(savedCount, hereCount) : saved;
    return { options: options, selected: selected, disabled: hereCount < 2 };
  }

  function clearAttendance(people) {
    return (people || []).map((p) => {
      const next = {};
      Object.keys(p).forEach((key) => { next[key] = p[key]; });
      next.here = false;
      return next;
    });
  }

  function restartSession(state) {
    return {
      state: Object.assign({}, state, { people: clearAttendance(state.people) }),
      results: null,
    };
  }

  function assignTeams(opts) {
    const rng = opts.rng || Math.random;
    const people = (opts.people || []).map((p) => ({
      id: String(p.id),
      name: p.name == null ? "" : String(p.name),
      group: p.group == null || p.group === "" ? null : String(p.group),
    }));
    const n = people.length;
    const k = opts.teamCount | 0;
    if (n < 2) return emptyResult("Check at least 2 people who are here today.");
    if (k < 2) return emptyResult("Pick at least 2 teams.");
    if (k > n) return emptyResult("There are more teams than people. Pick fewer teams.");

    const byId = {};
    people.forEach((p) => { byId[p.id] = p; });
    const caps = teamCapacities(n, k);
    const maxCap = Math.max.apply(null, caps);

    function cleanPairs(pairs) {
      const out = [];
      const seen = {};
      (pairs || []).forEach((pair) => {
        if (!pair || pair.length < 2) return;
        const a = String(pair[0]);
        const b = String(pair[1]);
        if (a === b || !byId[a] || !byId[b]) return;
        const key = pairKey(a, b);
        if (seen[key]) return;
        seen[key] = true;
        out.push([a, b]);
      });
      return out;
    }

    const together = cleanPairs(opts.together);
    const apart = cleanPairs(opts.apart);
    const apartSet = {};
    apart.forEach((pair) => { apartSet[pairKey(pair[0], pair[1])] = true; });

    const pinOf = {};
    const rawPins = opts.pins || {};
    Object.keys(rawPins).forEach((id) => {
      if (!byId[String(id)]) return;
      const t = rawPins[id];
      if (t == null || t === "") return;
      pinOf[String(id)] = t | 0;
    });

    const parent = {};
    people.forEach((p) => { parent[p.id] = p.id; });
    function find(a) {
      while (parent[a] !== a) {
        parent[a] = parent[parent[a]];
        a = parent[a];
      }
      return a;
    }
    function unite(a, b) {
      a = find(a);
      b = find(b);
      if (a !== b) parent[b] = a;
    }
    together.forEach((pair) => unite(pair[0], pair[1]));

    const memberMap = {};
    people.forEach((p) => {
      const r = find(p.id);
      if (!memberMap[r]) memberMap[r] = [];
      memberMap[r].push(p);
    });

    const blocks = [];
    const pinConflicts = [];
    const stalePins = [];
    Object.keys(memberMap).forEach((rootId) => {
      const members = memberMap[rootId];
      const targets = [];
      members.forEach((m) => {
        if (!Object.prototype.hasOwnProperty.call(pinOf, m.id)) return;
        const team = pinOf[m.id];
        if (team < 0 || team >= k) {
          stalePins.push({ id: m.id, name: m.name, team: team + 1 });
          return;
        }
        targets.push({ person: m, team: team });
      });
      const uniq = [];
      targets.forEach((t) => { if (uniq.indexOf(t.team) < 0) uniq.push(t.team); });
      let pin = null;
      if (uniq.length > 1) pinConflicts.push({ members: members, targets: targets });
      else if (uniq.length === 1) pin = uniq[0];
      blocks.push({ members: members, pin: pin, size: members.length });
    });

    const internalApart = [];
    apart.forEach((pair) => {
      if (find(pair[0]) === find(pair[1])) internalApart.push(pair);
    });

    const groupTotals = {};
    people.forEach((p) => {
      if (!p.group) return;
      groupTotals[p.group] = (groupTotals[p.group] || 0) + 1;
    });
    const groupOverflow = [];
    blocks.forEach((block) => {
      const local = {};
      block.members.forEach((m) => {
        if (!m.group) return;
        local[m.group] = (local[m.group] || 0) + 1;
      });
      Object.keys(local).forEach((g) => {
        const ceil = Math.ceil(groupTotals[g] / k);
        if (local[g] > ceil) {
          groupOverflow.push({
            group: g,
            members: block.members.filter((m) => m.group === g),
          });
        }
      });
    });

    const pinOverflow = [];
    const load = [];
    const pinnedPeople = [];
    for (let t = 0; t < k; t++) { load.push(0); pinnedPeople.push([]); }
    blocks.forEach((block) => {
      if (block.pin == null) return;
      load[block.pin] += block.size;
      block.members.forEach((m) => pinnedPeople[block.pin].push(m));
    });
    for (let t = 0; t < k; t++) {
      if (load[t] <= caps[t]) continue;
      const here = blocks.filter((b) => b.pin === t);
      if (here.length === 1 && here[0].size > caps[t]) continue;
      pinOverflow.push({ team: t, cap: caps[t], people: pinnedPeople[t] });
    }

    const clique = findApartClique(people.map((p) => p.id), apartSet, k + 1);

    const issues = [];
    internalApart.forEach((pair) => {
      issues.push(byId[pair[0]].name + " and " + byId[pair[1]].name + " are supposed to stay together and also stay apart. Those two rules can't both work.");
    });
    pinConflicts.forEach((c) => {
      const bits = c.targets.map((t) => t.person.name + " is pinned to Team " + (t.team + 1));
      issues.push(bits.join(" and ") + ", but they have to be on the same team.");
    });
    const staleNote = stalePins.map((p) => p.name + " is pinned to Team " + p.team + ", but you're only making " + k + " teams, so that pin was skipped.").join(" ");
    pinOverflow.forEach((c) => {
      issues.push("Team " + (c.team + 1) + " only has room for " + c.cap + " " + (c.cap === 1 ? "person" : "people") + ", but " + nameList(c.people) + " " + (c.people.length === 1 ? "is" : "are") + " pinned to it.");
    });
    groupOverflow.forEach((c) => {
      issues.push("The " + c.group + " group can't be spread evenly, because " + nameList(c.members) + " " + (c.members.length === 1 ? "is" : "are") + " in that group and " + (c.members.length === 1 ? "has" : "have") + " to stay together.");
    });
    if (clique) {
      issues.push(nameList(clique.map((id) => byId[id])) + " all have to be on different teams, but there are only " + k + " teams.");
    }

    const oversized = blocks.filter((b) => b.size > maxCap);
    const sizeNote = oversized.length
      ? "Teams aren't the same size because " + nameList(oversized[0].members) + " have to stay together."
      : "";
    const note = [sizeNote, staleNote].filter(Boolean).join(" ");

    const ctx = {
      rng: rng,
      k: k,
      caps: caps,
      maxCap: maxCap,
      blocks: blocks,
      apartSet: apartSet,
      groupTotals: groupTotals,
      people: people,
      pinOf: pinOf,
    };

    if (!issues.length) {
      const solved = oversized.length
        ? attempt(ctx, { groups: true, balance: false, apart: true, pins: true, together: true })
        : attempt(ctx, { groups: true, balance: true, apart: true, pins: true, together: true });
      if (solved) return { ok: true, teams: solved, message: "", note: note, ignoredPins: stalePins };
    }

    const modes = [
      { groups: false, balance: !oversized.length, apart: true, pins: true, together: true },
      { groups: false, balance: false, apart: true, pins: true, together: true },
      { groups: true, balance: true, apart: false, pins: true, together: true },
      { groups: false, balance: true, apart: false, pins: true, together: true },
      { groups: false, balance: true, apart: true, pins: false, together: true },
      { groups: false, balance: false, apart: false, pins: false, together: true },
      { groups: false, balance: true, apart: false, pins: false, together: false },
    ];
    let teams = null;
    for (let i = 0; i < modes.length; i++) {
      teams = attempt(ctx, modes[i]);
      if (teams) break;
    }
    if (!teams) teams = deal(people, caps, rng);
    const message = (issues.length
      ? issues.join(" ")
      : "These rules can't all be kept at the same time. Here's the closest mix.") + (staleNote ? " " + staleNote : "");
    return { ok: false, teams: teams, message: message, note: "", ignoredPins: stalePins };
  }

  function findApartClique(ids, apartSet, need) {
    if (need <= 1) return ids.slice(0, need);
    if (ids.length < need) return null;
    let nodes = 0;
    function rec(start, chosen) {
      if (chosen.length === need) return chosen.slice();
      for (let i = start; i < ids.length; i++) {
        if (++nodes > 20000) return null;
        const id = ids[i];
        let ok = true;
        for (let c = 0; c < chosen.length; c++) {
          if (!apartSet[pairKey(chosen[c], id)]) { ok = false; break; }
        }
        if (!ok) continue;
        chosen.push(id);
        const found = rec(i + 1, chosen);
        if (found) return found;
        chosen.pop();
      }
      return null;
    }
    return rec(0, []);
  }

  function attempt(ctx, mode) {
    const tries = mode.together || mode.apart || mode.pins || mode.groups ? 40 : 1;
    for (let n = 0; n < tries; n++) {
      const order = orderBlocks(ctx, mode);
      const solved = search(ctx, order, mode);
      if (solved) return solved;
    }
    return null;
  }

  function orderBlocks(ctx, mode) {
    const blocks = mode.together ? ctx.blocks : ctx.people.map((p) => {
      let pin = null;
      if (Object.prototype.hasOwnProperty.call(ctx.pinOf, p.id)) {
        const t = ctx.pinOf[p.id];
        if (t >= 0 && t < ctx.k) pin = t;
      }
      return { members: [p], pin: pin, size: 1 };
    });
    const copy = shuffle(blocks.map((b) => ({
      members: b.members.slice(),
      pin: mode.pins ? b.pin : null,
      size: b.size,
    })), ctx.rng);
    copy.sort((a, b) => {
      const pa = a.pin == null ? 1 : 0;
      const pb = b.pin == null ? 1 : 0;
      if (pa !== pb) return pa - pb;
      return b.size - a.size;
    });
    return copy;
  }

  function search(ctx, blocks, mode) {
    const k = ctx.k;
    const teams = [];
    const size = [];
    const gcount = {};
    Object.keys(ctx.groupTotals).forEach((g) => { gcount[g] = []; });
    for (let t = 0; t < k; t++) {
      teams.push([]);
      size.push(0);
      Object.keys(gcount).forEach((g) => gcount[g].push(0));
    }
    let nodes = 0;

    function fits(block, t) {
      if (mode.pins && block.pin != null && block.pin !== t) return false;
      const room = ctx.caps[t] - size[t];
      if (mode.balance) {
        if (block.size > room) return false;
      } else if (block.size > room) {
        if (!(block.size > ctx.maxCap && size[t] === 0)) return false;
      }
      if (mode.apart) {
        for (let m = 0; m < block.members.length; m++) {
          for (let e = 0; e < teams[t].length; e++) {
            if (ctx.apartSet[pairKey(block.members[m].id, teams[t][e].id)]) return false;
          }
        }
      }
      if (mode.groups) {
        const add = {};
        block.members.forEach((m) => {
          if (!m.group) return;
          add[m.group] = (add[m.group] || 0) + 1;
        });
        const groups = Object.keys(add);
        for (let i = 0; i < groups.length; i++) {
          const g = groups[i];
          const ceil = Math.ceil(ctx.groupTotals[g] / k);
          if (gcount[g][t] + add[g] > ceil) return false;
        }
      }
      return true;
    }

    function groupsOk() {
      const names = Object.keys(ctx.groupTotals);
      for (let i = 0; i < names.length; i++) {
        const g = names[i];
        const total = ctx.groupTotals[g];
        const floor = Math.floor(total / k);
        let placed = 0;
        let need = 0;
        for (let t = 0; t < k; t++) {
          const c = gcount[g][t];
          if (c > Math.ceil(total / k)) return false;
          placed += c;
          if (c < floor) need += floor - c;
        }
        if (need > total - placed) return false;
      }
      return true;
    }

    function bt(i) {
      if (++nodes > 12000) return false;
      if (i === blocks.length) return !mode.groups || groupsOk();
      const block = blocks[i];
      const choices = [];
      for (let t = 0; t < k; t++) {
        if (!fits(block, t)) continue;
        let score = size[t];
        block.members.forEach((m) => {
          if (m.group && gcount[m.group]) score += gcount[m.group][t] * 8;
        });
        score += ctx.rng() * 0.75;
        choices.push({ t: t, score: score });
      }
      choices.sort((a, b) => a.score - b.score);
      for (let c = 0; c < choices.length; c++) {
        const t = choices[c].t;
        block.members.forEach((m) => {
          teams[t].push(m);
          if (m.group && gcount[m.group]) gcount[m.group][t] += 1;
        });
        size[t] += block.size;
        if ((!mode.groups || groupsOk()) && bt(i + 1)) return true;
        size[t] -= block.size;
        block.members.forEach((m) => {
          teams[t].pop();
          if (m.group && gcount[m.group]) gcount[m.group][t] -= 1;
        });
      }
      return false;
    }

    if (!bt(0)) return null;
    return teams.map((team) => shuffle(team, ctx.rng));
  }

  function deal(people, caps, rng) {
    const order = shuffle(people, rng);
    const teams = caps.map(() => []);
    let i = 0;
    for (let t = 0; t < caps.length; t++) {
      for (let c = 0; c < caps[t]; c++) teams[t].push(order[i++]);
    }
    return teams;
  }

  return {
    assignTeams: assignTeams,
    teamCapacities: teamCapacities,
    normalizeName: normalizeName,
    clearAttendance: clearAttendance,
    effectiveTeamCount: effectiveTeamCount,
    teamMenu: teamMenu,
    restartSession: restartSession,
    personNameIssue: personNameIssue,
    groupNameIssue: groupNameIssue,
    pickTeamLooks: pickTeamLooks,
    TEAM_LOOKS: TEAM_LOOKS,
  };
});
