# Crossword

A mid-size crossword (9x9 and 11x11 grids) that works offline and has no ads. One HTML file, nothing loaded from other sites. The puzzles are our own: the grids are filled by a script from a list of common English words, and every clue is written by hand.

- `game.html`: the game. `crossword.html` is the game with the puzzles built in, as one file.
- `puzzles/grids.json`: the grids. `puzzles/clues.js`: one clue per answer word.
- `build.js`: puts the puzzles into the game and wraps it into `pwa/` with a manifest and a service worker, so it can be added to a phone's home screen and opened with no connection. It stops if any word has no clue.
- `test.js`: Playwright checks (the puzzles are well formed, play, saving, help needs the menu, no outside requests, offline). `node build.js && node test.js`.
- `make/fill.js`: makes new grids. `make/collect.js` gathers its output into `puzzles/grids.json`. After that, write clues for the new words in `puzzles/clues.js` and build.

To add puzzles:

    npm i --no-save wordlist-english
    node make/fill.js <seed> <how many 9x9> <how many 11x11> make/skip.txt > new.jsonl
    node make/collect.js old.jsonl new.jsonl
    node build.js        # lists the words that still need a clue

A puzzle's id comes from its letters, so progress saved on a phone stays with its puzzle when more are added.
