/* College football classic scoring — same offense values as NFL per dk_scoring_rules.md (## college-football); no DST in the rules file. */
(function (root) {
  "use strict";
  const DK = root.DKLive; const nfl = DK.sports.nfl;
  function scoreSummary(sum, game) {
    // reuse NFL arithmetic for offense; drop D/ST units (CFB classic has none in the rules file)
    const r = nfl.scoreSummary(sum, game); r.units = {}; r.bonuses = r.bonuses.filter((b) => /2pt|fumble-rec/.test(b.why)); return r;
  }
  DK.sports.cfb = {
    id: "cfb", regPeriods: 4, periodSec: 900, label: "College Football Classic", provider: "espn", espn: { sport: "football", league: "college-football", query: "groups=80&limit=300" },
    slots: ["QB", "RB", "RB", "WR", "WR", "WR", "FLEX", "S-FLEX"], hasUnit: false, trendAbsMin: 3, // slot layout is an assumption (not in rules file) — only used for position matching
    eligible: nfl.eligible, fraction: nfl.fraction, scoreSummary,
    knownGaps: ["Slot layout (QB, 2 RB, 3 WR, FLEX, S-FLEX) is an assumption; scoring uses only the offense values in the rules file.", "CFB overtime plays are included (ESPN box score totals include overtime).", "Only FBS (groups=80) games are loaded; set lineups.json games/dates if a bowl is listed elsewhere."],
  };
})(typeof window !== "undefined" ? window : globalThis);
