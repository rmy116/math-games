/* Team Generator page. Settings live in localStorage. The lineup itself is random. */
(function () {
  const KEY = "turks-team-generator";
  const DEFAULT_NAMES = ["Penny", "Kaia", "Bodhi", "Turk", "Nicole", "Krissy", "Kyle E", "Claire", "Kyle A", "Adam", "Janna", "Harper", "Major", "Sawyer", "Hunter", "Raymond"];

  const $ = (id) => document.getElementById(id);
  let state = load();
  let show = null;
  let timers = [];
  let audioCtx = null;
  let toastTimer = 0;

  function defaultState() {
    return {
      nextId: DEFAULT_NAMES.length + 1,
      nextGroup: 3,
      people: TeamAssign.clearAttendance(DEFAULT_NAMES.map((name, i) => ({ id: "p" + (i + 1), name: name, here: true, groupId: null }))),
      groups: [{ id: "g1", name: "Older" }, { id: "g2", name: "Younger" }],
      together: [],
      apart: [],
      pins: [],
      teamCount: 2,
      mute: false,
    };
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return defaultState();
      const data = JSON.parse(raw);
      if (!data || !Array.isArray(data.people) || !Array.isArray(data.groups)) return defaultState();
      data.people = TeamAssign.clearAttendance(data.people.filter((p) => p && p.id && p.name).map((p) => ({
        id: String(p.id),
        name: String(p.name).slice(0, 24),
        here: true,
        groupId: p.groupId ? String(p.groupId) : null,
      })));
      data.groups = data.groups.filter((g) => g && g.id).map((g) => ({ id: String(g.id), name: String(g.name || "Group").slice(0, 24) }));
      if (!data.groups.length) data.groups = defaultState().groups;
      const groupIds = {};
      data.groups.forEach((g) => { groupIds[g.id] = true; });
      data.people.forEach((p) => { if (!groupIds[p.groupId]) p.groupId = null; });
      data.together = cleanPairs(data.together, data.people);
      data.apart = cleanPairs(data.apart, data.people);
      data.pins = Array.isArray(data.pins) ? data.pins.filter((pin) => pin && data.people.some((p) => p.id === pin.id) && pin.team >= 1) : [];
      data.teamCount = Math.max(2, data.teamCount | 0 || 2);
      data.nextId = Math.max(data.nextId | 0, 1);
      data.nextGroup = Math.max(data.nextGroup | 0, 1);
      data.mute = !!data.mute;
      return data;
    } catch (e) {
      return defaultState();
    }
  }

  function cleanPairs(list, people) {
    if (!Array.isArray(list)) return [];
    const ids = {};
    people.forEach((p) => { ids[p.id] = true; });
    return list.filter((pair) => pair && ids[pair[0]] && ids[pair[1]] && pair[0] !== pair[1]);
  }

  function save() {
    localStorage.setItem(KEY, JSON.stringify(state));
  }

  function herePeople() {
    return state.people.filter((p) => p.here);
  }

  function clampTeams() {
    const n = herePeople().length;
    const max = Math.max(2, n);
    if (state.teamCount > n) state.teamCount = Math.max(2, n);
    if (state.teamCount < 2) state.teamCount = 2;
    if (n >= 2 && state.teamCount > n) state.teamCount = n;
    return max;
  }

  function personById(id) {
    return state.people.find((p) => p.id === id) || null;
  }

  function toast(text) {
    const el = $("toast");
    el.hidden = false;
    el.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2400);
  }

  function joinNames(names) {
    if (names.length <= 1) return names[0] || "";
    if (names.length === 2) return names[0] + " and " + names[1];
    return names.slice(0, -1).join(", ") + ", and " + names[names.length - 1];
  }

  function sizeSentence() {
    const n = herePeople().length;
    const k = state.teamCount;
    if (n < 2) return "Check at least 2 people who are here today.";
    const caps = TeamAssign.teamCapacities(n, k);
    const big = caps[0];
    const small = caps[caps.length - 1];
    const word = (count) => count + " " + (count === 1 ? "person" : "people");
    if (big === small) return "Each of the " + k + " teams has " + word(big) + ".";
    const extra = [];
    caps.forEach((cap, i) => { if (cap === big) extra.push("Team " + (i + 1)); });
    const who = joinNames(extra);
    const rest = k - extra.length;
    return who + " " + (extra.length === 1 ? "has" : "have") + " " + word(big) + ". " +
      (rest === 1 ? "The other team has " : "The other teams have ") + word(small) + ". " +
      who + " " + (extra.length === 1 ? "gets" : "get") + " an extra person.";
  }

  function renderGroups() {
    const box = $("groupBox");
    box.replaceChildren();
    state.groups.forEach((g) => {
      const line = document.createElement("div");
      line.className = "group-line";
      const input = document.createElement("input");
      input.type = "text";
      input.value = g.name;
      input.maxLength = 24;
      input.setAttribute("aria-label", "Group name");
      const commitGroup = () => {
        const issue = TeamAssign.groupNameIssue(state.groups, input.value, g.id);
        if (issue) {
          toast(issue);
          input.value = g.name;
          return;
        }
        g.name = TeamAssign.normalizeName(input.value).slice(0, 24);
        input.value = g.name;
        save();
        document.querySelectorAll('.chip[data-group="' + g.id + '"]').forEach((chip) => {
          chip.textContent = g.name;
        });
      };
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); input.blur(); } });
      input.addEventListener("change", commitGroup);
      const del = document.createElement("button");
      del.type = "button";
      del.className = "x";
      del.textContent = "×";
      del.setAttribute("aria-label", "Delete " + g.name);
      del.addEventListener("click", () => deleteGroup(g.id));
      line.append(input, del);
      box.append(line);
    });
    const add = document.createElement("form");
    add.className = "group-add";
    add.autocomplete = "off";
    const field = document.createElement("input");
    field.type = "text";
    field.maxLength = 24;
    field.placeholder = "New group";
    field.setAttribute("aria-label", "New group");
    const button = document.createElement("button");
    button.type = "submit";
    button.className = "btn";
    button.textContent = "Add group";
    add.append(field, button);
    add.addEventListener("submit", (e) => {
      e.preventDefault();
      const issue = TeamAssign.groupNameIssue(state.groups, field.value);
      if (issue) { toast(issue); return; }
      if (state.groups.length >= 8) { toast("Eight groups is the limit."); return; }
      state.groups.push({ id: "g" + state.nextGroup++, name: TeamAssign.normalizeName(field.value).slice(0, 24) });
      save();
      renderGroups();
      renderPeople();
    });
    box.append(add);
  }

  function deleteGroup(id) {
    const used = state.people.some((p) => p.groupId === id);
    if (used && !confirm("Remove this group? People in it will have no group.")) return;
    state.groups = state.groups.filter((g) => g.id !== id);
    state.people.forEach((p) => { if (p.groupId === id) p.groupId = null; });
    save();
    renderGroups();
    renderPeople();
  }

  function renderPeople() {
    const box = $("peopleBox");
    box.replaceChildren();
    if (!state.people.length) {
      const empty = document.createElement("p");
      empty.className = "help";
      empty.textContent = "The list is empty. Add a name above.";
      box.append(empty);
      return;
    }
    state.people.forEach((p) => {
      const row = document.createElement("div");
      row.className = "person";
      const label = document.createElement("label");
      label.className = "here";
      const check = document.createElement("input");
      check.type = "checkbox";
      check.checked = p.here;
      check.addEventListener("change", () => {
        p.here = check.checked;
        clampTeams();
        save();
        renderPlan();
        renderRules();
      });
      const name = document.createElement("span");
      name.className = "nm";
      name.textContent = p.name;
      label.append(check, name);

      const rename = document.createElement("button");
      rename.type = "button";
      rename.className = "rename";
      rename.textContent = "Rename";
      rename.addEventListener("click", () => startRename(row, p));

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "x";
      remove.textContent = "×";
      remove.setAttribute("aria-label", "Remove " + p.name);
      remove.addEventListener("click", () => removePerson(p.id));

      const chips = document.createElement("div");
      chips.className = "chips";
      state.groups.forEach((g) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "chip" + (p.groupId === g.id ? " on" : "");
        chip.dataset.group = g.id;
        chip.textContent = g.name.trim() || "Group";
        chip.addEventListener("click", () => {
          p.groupId = p.groupId === g.id ? null : g.id;
          save();
          renderPeople();
        });
        chips.append(chip);
      });
      row.append(label, rename, remove, chips);
      box.append(row);
    });
  }

  function startRename(row, person) {
    const box = document.createElement("div");
    box.className = "rename-box";
    const input = document.createElement("input");
    input.type = "text";
    input.value = person.name;
    input.maxLength = 24;
    input.setAttribute("aria-label", "New name");
    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "btn small";
    saveBtn.textContent = "Save";
    const commit = () => {
      const issue = TeamAssign.personNameIssue(state.people, input.value, person.id);
      if (issue) { toast(issue); input.value = person.name; return; }
      person.name = TeamAssign.normalizeName(input.value).slice(0, 24);
      save();
      renderPeople();
      renderRules();
    };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } });
    saveBtn.addEventListener("click", commit);
    box.append(input, saveBtn);
    const label = row.querySelector(".here");
    label.replaceWith(box);
    input.focus();
    input.select();
  }

  function removePerson(id) {
    state.people = state.people.filter((p) => p.id !== id);
    state.together = state.together.filter((pair) => pair[0] !== id && pair[1] !== id);
    state.apart = state.apart.filter((pair) => pair[0] !== id && pair[1] !== id);
    state.pins = state.pins.filter((pin) => pin.id !== id);
    clampTeams();
    save();
    renderPeople();
    renderPlan();
    renderRules();
  }

  function renderPlan() {
    clampTeams();
    const n = herePeople().length;
    const box = $("planBox");
    box.replaceChildren();
    const row = document.createElement("div");
    row.className = "plan";
    const label = document.createElement("label");
    label.htmlFor = "teamCount";
    label.textContent = "Teams";
    label.style.fontWeight = "900";
    const select = document.createElement("select");
    select.id = "teamCount";
    const max = Math.max(2, n);
    for (let k = 2; k <= Math.max(2, Math.min(max, Math.max(n, 2))); k++) {
      if (n >= 2 && k > n) break;
      const opt = document.createElement("option");
      opt.value = String(k);
      opt.textContent = String(k);
      opt.selected = k === state.teamCount;
      select.append(opt);
    }
    if (n < 2) select.disabled = true;
    select.addEventListener("change", () => {
      state.teamCount = +select.value;
      save();
      sentence.textContent = sizeSentence();
      renderRules();
    });
    row.append(label, select);
    const sentence = document.createElement("p");
    sentence.textContent = sizeSentence();
    box.append(row, sentence);
  }

  function renderRules() {
    const box = $("rulesBox");
    box.replaceChildren();
    box.append(ruleMaker("Stay apart", state.apart, "apart"));
    box.append(ruleList(state.apart, (pair) => personName(pair[0]) + " stays apart from " + personName(pair[1]), (i) => {
      state.apart.splice(i, 1); save(); renderRules();
    }));
    box.append(ruleMaker("Stay together", state.together, "together"));
    box.append(ruleList(state.together, (pair) => personName(pair[0]) + " stays with " + personName(pair[1]), (i) => {
      state.together.splice(i, 1); save(); renderRules();
    }));
    box.append(pinMaker());
    box.append(ruleList(state.pins, (pin) => {
      const stale = pin.team > state.teamCount;
      return personName(pin.id) + " is pinned to Team " + pin.team + (stale ? " — skipped, only " + state.teamCount + " teams" : "");
    }, (i) => {
      state.pins.splice(i, 1); save(); renderRules();
    }, (pin) => pin.team > state.teamCount));
  }

  function personName(id) {
    const p = personById(id);
    return p ? p.name : "Someone";
  }

  function peopleOptions() {
    return herePeople();
  }

  function fillPeople(select) {
    const blank = document.createElement("option");
    blank.value = "";
    blank.textContent = "Pick someone";
    select.append(blank);
    peopleOptions().forEach((p) => {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.name;
      select.append(opt);
    });
  }

  function ruleMaker(title, list, kind) {
    const wrap = document.createElement("div");
    const heading = document.createElement("h3");
    heading.textContent = title;
    heading.style.margin = "12px 0 0";
    const row = document.createElement("div");
    row.className = "pair";
    const a = document.createElement("select");
    const b = document.createElement("select");
    a.setAttribute("aria-label", title + ", first person");
    b.setAttribute("aria-label", title + ", second person");
    fillPeople(a);
    fillPeople(b);
    const add = document.createElement("button");
    add.type = "button";
    add.className = "btn";
    add.textContent = "Add";
    add.addEventListener("click", () => {
      if (!a.value || !b.value) { toast("Pick two people."); return; }
      if (a.value === b.value) { toast("Pick two different people."); return; }
      const key = [a.value, b.value].sort().join("|");
      if (list.some((pair) => [pair[0], pair[1]].sort().join("|") === key)) { toast("That rule is already there."); return; }
      const other = kind === "apart" ? state.together : state.apart;
      if (other.some((pair) => [pair[0], pair[1]].sort().join("|") === key)) {
        toast("Those two already have the opposite rule. The generator will say if both can't work.");
      }
      list.push([a.value, b.value]);
      save();
      renderRules();
    });
    row.append(a, b, add);
    wrap.append(heading, row);
    return wrap;
  }

  function pinMaker() {
    const wrap = document.createElement("div");
    const heading = document.createElement("h3");
    heading.textContent = "Pin to a team";
    heading.style.margin = "12px 0 0";
    const row = document.createElement("div");
    row.className = "pin-row";
    const person = document.createElement("select");
    person.setAttribute("aria-label", "Person to pin");
    fillPeople(person);
    const team = document.createElement("select");
    team.setAttribute("aria-label", "Team number");
    const n = herePeople().length;
    const max = n >= 2 ? Math.min(state.teamCount, n) : state.teamCount;
    for (let i = 1; i <= Math.max(2, max); i++) {
      if (n >= 2 && i > state.teamCount) break;
      const opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = "Team " + i;
      team.append(opt);
    }
    const add = document.createElement("button");
    add.type = "button";
    add.className = "btn";
    add.textContent = "Pin";
    add.addEventListener("click", () => {
      if (!person.value) { toast("Pick someone to pin."); return; }
      state.pins = state.pins.filter((pin) => pin.id !== person.value);
      state.pins.push({ id: person.value, team: +team.value });
      save();
      renderRules();
    });
    row.append(person, team, add);
    wrap.append(heading, row);
    return wrap;
  }

  function ruleList(items, label, onRemove, isStale) {
    const ul = document.createElement("ul");
    ul.className = "rulelist";
    items.forEach((item, i) => {
      const li = document.createElement("li");
      if (isStale && isStale(item)) li.className = "stale";
      const span = document.createElement("span");
      span.textContent = label(item);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "Remove";
      btn.addEventListener("click", () => onRemove(i));
      li.append(span, btn);
      ul.append(li);
    });
    return ul;
  }

  function groupName(id) {
    const g = state.groups.find((item) => item.id === id);
    return g ? g.name.trim() : null;
  }

  function lineupText(result, names) {
    const lines = [];
    if (!result.ok && result.message) lines.push(result.message, "");
    else if (result.note) lines.push(result.note, "");
    result.teams.forEach((team, i) => {
      lines.push("Team " + (i + 1) + " · " + names[i].name);
      team.forEach((p) => lines.push(p.name));
      lines.push("");
    });
    return lines.join("\n").trim() + "\n";
  }

  function pickNames(k) {
    return TeamAssign.pickTeamLooks(k);
  }

  function clearTimers() {
    timers.forEach(clearTimeout);
    timers = [];
    const old = document.querySelector(".confetti");
    if (old) old.remove();
  }

  function beep(freq, dur) {
    if (state.mute) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    const now = audioCtx.currentTime;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  function cheer() {
    [523, 659, 784, 1046].forEach((freq, i) => {
      timers.push(setTimeout(() => beep(freq, 0.16), i * 110));
    });
  }

  function confetti() {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const layer = document.createElement("div");
    layer.className = "confetti";
    const colors = ["#ef3340", "#1f4fbf", "#ffc83d", "#159a52", "#7a3ff2", "#f07316"];
    for (let i = 0; i < 70; i++) {
      const bit = document.createElement("i");
      bit.style.left = Math.random() * 100 + "%";
      bit.style.background = colors[i % colors.length];
      bit.style.animationDelay = Math.random() * 0.4 + "s";
      bit.style.transform = "rotate(" + Math.random() * 80 + "deg)";
      layer.append(bit);
    }
    document.body.append(layer);
    timers.push(setTimeout(() => layer.remove(), 2200));
  }

  function showResultsChrome(on) {
    $("setup").hidden = on;
    $("reveal").hidden = !on;
    $("homeBtn").hidden = !on;
    $("restartBtn").hidden = !on;
  }

  function doRestart() {
    clearTimers();
    const next = TeamAssign.restartSession(state);
    state = next.state;
    show = next.results;
    save();
    $("teams").replaceChildren();
    $("banner").hidden = true;
    showResultsChrome(false);
    renderPeople();
    renderPlan();
    renderRules();
  }

  function reveal(result) {
    clearTimers();
    show = { result: result, names: pickNames(result.teams.length) };
    showResultsChrome(true);
    const banner = $("banner");
    const text = result.ok ? result.note : result.message;
    banner.hidden = !text;
    banner.textContent = text || "";
    paintTeams(true);
  }

  function paintTeams(animate) {
    const root = $("teams");
    root.replaceChildren();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    show.result.teams.forEach((team, index) => {
      const card = document.createElement("article");
      card.className = "team-card";
      const head = document.createElement("div");
      head.className = "team-head";
      const look = show.names[index];
      head.style.background = look.color;
      const kicker = document.createElement("div");
      kicker.className = "team-kicker";
      kicker.textContent = "Team " + (index + 1);
      kicker.style.color = look.ink;
      const input = document.createElement("input");
      input.type = "text";
      input.value = look.name;
      input.maxLength = 32;
      input.style.color = look.ink;
      input.setAttribute("aria-label", "Team " + (index + 1) + " name");
      input.addEventListener("input", () => { look.name = input.value; });
      head.append(kicker, input);
      const ul = document.createElement("ul");
      ul.className = "members";
      team.forEach((p) => {
        const li = document.createElement("li");
        li.textContent = p.name;
        ul.append(li);
      });
      card.append(head, ul);
      root.append(card);
      if (!animate || reduce) card.classList.add("show");
      else {
        timers.push(setTimeout(() => {
          card.classList.add("show");
          beep(420 + index * 80, 0.18);
          if (index === show.result.teams.length - 1 && show.result.ok) {
            cheer();
            confetti();
          }
        }, 420 + index * 620));
      }
    });
  }

  function generate() {
    const here = herePeople();
    if (here.length < 2) { toast("Check at least 2 people who are here today."); return; }
    clampTeams();
    if (state.teamCount > here.length) state.teamCount = here.length;
    const pins = {};
    state.pins.forEach((pin) => {
      if (here.some((p) => p.id === pin.id)) pins[pin.id] = pin.team - 1;
    });
    const hereIds = {};
    here.forEach((p) => { hereIds[p.id] = true; });
    const pairs = (list) => list.filter((pair) => hereIds[pair[0]] && hereIds[pair[1]]);
    const result = TeamAssign.assignTeams({
      people: here.map((p) => ({ id: p.id, name: p.name, group: p.groupId ? groupName(p.groupId) : null })),
      teamCount: state.teamCount,
      together: pairs(state.together),
      apart: pairs(state.apart),
      pins: pins,
    });
    reveal(result);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(() => true, () => fallbackCopy(text));
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function fallbackCopy(text) {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.left = "-9999px";
    area.style.fontSize = "16px";
    document.body.append(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    area.remove();
    return ok;
  }

  function currentText() {
    if (!show) return "";
    return lineupText(show.result, show.names);
  }

  function syncMute() {
    const btn = $("muteBtn");
    btn.setAttribute("aria-pressed", state.mute ? "true" : "false");
    btn.textContent = state.mute ? "Muted" : "Sound on";
  }

  $("addForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("addName");
    const issue = TeamAssign.personNameIssue(state.people, input.value);
    if (issue) { toast(issue); return; }
    const name = TeamAssign.normalizeName(input.value).slice(0, 24);
    state.people.unshift({ id: "p" + state.nextId++, name: name.slice(0, 24), here: true, groupId: null });
    input.value = "";
    clampTeams();
    save();
    renderPeople();
    renderPlan();
    renderRules();
    toast(name + " is here.");
  });

  $("selectAll").addEventListener("click", () => {
    state.people.forEach((p) => { p.here = true; });
    save();
    renderPeople();
    renderPlan();
    renderRules();
  });
  $("clearAll").addEventListener("click", () => {
    state.people.forEach((p) => { p.here = false; });
    save();
    renderPeople();
    renderPlan();
    renderRules();
  });
  $("resetBtn").addEventListener("click", () => {
    if (!confirm("Put the original names back? Groups go back to Older and Younger, and the rules and pins on this phone are cleared.")) return;
    const mute = state.mute;
    state = defaultState();
    state.mute = mute;
    save();
    renderGroups();
    renderPeople();
    renderPlan();
    renderRules();
  });
  $("go").addEventListener("click", generate);
  $("reshuffle").addEventListener("click", generate);
  $("newNames").addEventListener("click", () => {
    if (!show) return;
    show.names = pickNames(show.result.teams.length);
    paintTeams(false);
  });
  $("copyBtn").addEventListener("click", () => {
    copyText(currentText()).then((ok) => toast(ok ? "Copied the teams." : "Couldn't copy from this browser."));
  });
  $("shareBtn").addEventListener("click", () => {
    const text = currentText();
    if (navigator.share) {
      navigator.share({ title: "Teams", text: text }).catch((err) => {
        if (err && err.name === "AbortError") return;
        copyText(text).then((ok) => toast(ok ? "Copied the teams." : "Couldn't share from this browser."));
      });
      return;
    }
    copyText(text).then((ok) => toast(ok ? "Copied the teams." : "Couldn't share from this browser."));
  });
  $("muteBtn").addEventListener("click", () => {
    state.mute = !state.mute;
    save();
    syncMute();
  });
  $("homeBtn").addEventListener("click", () => {
    if ($("reveal").hidden) return;
    if (!confirm("Leave this lineup and go back to the list? Your names and rules stay saved.")) return;
    clearTimers();
    showResultsChrome(false);
  });
  $("restartBtn").addEventListener("click", doRestart);
  $("restartAction").addEventListener("click", doRestart);
  $("dash").addEventListener("click", (e) => {
    if ($("reveal").hidden) return;
    if (!confirm("Leave this lineup and go back to all of Turk's Puzzles? Your names and rules stay saved.")) e.preventDefault();
  });

  syncMute();
  save();
  renderGroups();
  renderPeople();
  renderPlan();
  renderRules();
})();
