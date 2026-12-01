# Bips

A domino puzzle for two people on one phone. Drag every domino onto the board so each coloured region's rule holds. One page, nothing loaded from other sites; puzzles are made on the device and a game in progress is kept until it is finished.

- `game.html`: the game, a page fragment (no html, head or body tags).
- `test.js`, `profile.js`: Playwright checks at iPhone sizes. `NODE_PATH=/opt/node-tools/node_modules node test.js` from this folder.
