# Turk's Quiz Show

A family quiz show for a phone mirrored to the TV. One phone runs the board. Optional phones join as the host's remote or as player buzzers, linked over PeerJS. Part of [Turk's Puzzles](https://rmy116.github.io/math-games/).

Open it at `quiz-show/` (https://rmy116.github.io/math-games/quiz-show/). It is a static page: no build step. SheetJS and PeerJS are in `vendor/`.

## Playing

On the setup screen, pick a ready-made game or upload your own spreadsheet (Excel, Numbers or CSV), plus any photos and videos. Then set the players and press Go. A game in progress is saved on the phone. Home asks before leaving it, and it does not erase that save. All Turk's Puzzles goes back to the dashboard.

On the TV, a QR code sits beside the room code. Tap it to enlarge it so a phone across the room can scan and join as a buzzer, with the code already filled in. The host can correct a score from Edit scores on the host phone (or the one-phone controls): plus or minus 100, or type an exact score, including 0 or a negative. Buzzer lockout starts off. Turn it on in setup when you need it. The host then blocks a buzzer from the host controls only; the TV and that player's phone do not show it, and a blocked buzz is ignored. A new game clears those blocks. Scores, turn order, and the final are left as they are.

`qr.png` is a QR code for https://rmy116.github.io/math-games/quiz-show/ (the page, without a room code).

## Adding a ready-made game

Each built-in game is one JSON file in `games/`, plus one line in `games/index.json`. The setup screen reads the manifest and lists whatever it finds.

1. Copy `games/family-game-1.json` to a new file, for example `games/my-game.json`.
2. Set `title` and `audience` (`Kids` or `Adults`).
3. Replace `game` with the same object the spreadsheet parser produces: `rounds.first` and `rounds.second` (each `{ "cats": [ { "name", "clues": [ ... ] } ] }`, 6 categories of 5 clues) and `final`. A clue has `category`, `question` (what the player says), `answer` (the clue on the TV), `points`, `bonus` (`""`, `"Y"` or `"N"`), `media` (usually `""`) and `id`.
4. Add one line to the `games` array in `games/index.json`:

```json
{ "file": "my-game.json", "title": "My Game", "audience": "Kids" }
```

The screen shows the `title` and `audience` stored in the JSON file. The manifest line is what makes the file show up.

Uploading a spreadsheet still works next to the list. The columns are Comment, Round, Category, Points, Question, Answer, Bonus, Note and Media. See the in-game help for what each column means.
