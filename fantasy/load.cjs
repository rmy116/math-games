// Loads the engine + every sport module into Node (used by updater.mjs and test/*.mjs)
const DK = require("./engine.js");
["nfl", "cfb", "nba", "nhl"].forEach((s) => require("./sports/" + s + ".js"));
module.exports = DK;
