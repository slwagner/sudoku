/* Shared by the unit tests (tests/unit/) and the browser checks (test.js): fixed puzzles and a seeded random source,
   so no test ever depends on a random board. */
'use strict';
const makeSolver = require('../solver/solver.js'), makeEngine = require('../engine.js');

/* A small seeded generator (mulberry32): the same seed always gives the same numbers. */
const seeded = s => { let seed = s >>> 0; return () => { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const SV = makeSolver();
const engine = (seed = 1) => makeEngine(SV, seeded(seed));
const E = engine(1);

/* One fixed puzzle per level, each made once by the generator with seed 1 and written down here. */
const digits = s => s.split('').map(Number);
const PUZZLES = {
  easy:    ['830059416906080300401600009003002000700418093090070060000800030670021008380046050', '837259416926184375451637829543962781762418593198573264214895637675321948389746152'],
  medium:  ['700510090000070400900020600002060050500000860060001000100007000040300010678000300', '786514293321679485954823671432968157519732864867451932193287546245396718678145329'],
  hard:    ['700510090000079400900020600002060050500000860060001000100007000040300010078000300', '786514293321679485954823671432968157519732864867451932193287546245396718678145329'],
  harder:  ['060000200008207060900004380106050000000102000750000000200000900010008004000003001', '361895247548237169972614385126459873483172596759386412234761958615928734897543621'],
  hardest: ['104605000000000600008092000000000030805920000070300860000030010000700406002000007', '124675983957183642368492751641857239835926174279341865796234518583719426412568397'],
  extreme: ['000080001702001003040000000004002100309000407010300086400500000060008005000090000', '536284791792651843148937652654872139389165427217349586471523968963418275825796314']
};
const made = level => ({ puzzle: digits(PUZZLES[level][0]), solution: digits(PUZZLES[level][1]) });
/* A fresh game on the fixed puzzle of that level, with a fixed id and start time. */
const game = (level = 'easy', eng = E) => eng.newGame(level, made(level), { now: 1700000000000 });
/* A fresh game on any board: `values` are the starting digits, `solution` the answer. */
const gameOn = (values, solution, eng = E) => eng.newGame('easy', { puzzle: values.slice(), solution: solution.slice() }, { now: 1700000000000 });

const sees = (a, b) => a !== b && ((a / 9 | 0) === (b / 9 | 0) || a % 9 === b % 9 || E.boxOf(a) === E.boxOf(b));
const empties = g => g.values.map((v, i) => v ? -1 : i).filter(i => i >= 0);
/* The digits the board itself still allows in a cell. */
const allowed = (g, i) => [1, 2, 3, 4, 5, 6, 7, 8, 9].filter(d => !g.values.some((v, j) => v === d && sees(i, j)));
const has = (mask, d) => (mask >> d & 1) === 1;
/* The moves as a player makes them: select the cell, then tap. */
const TIDY = { tidy: true }, NO_TIDY = { tidy: false };
const put = (g, i, d, o = TIDY, eng = E) => { g.sel = i; g.noteMode = false; return eng.enter(g, d, o); };
const note = (g, i, d, o = TIDY, eng = E) => { g.sel = i; g.noteMode = true; const r = eng.enter(g, d, o); g.noteMode = false; return r; };
const rub = (g, i, eng = E) => { g.sel = i; return eng.erase(g); };
/* Just the board: what the player sees and what is saved about it. */
const board = g => JSON.stringify([g.values, g.notes, g.excl]);

module.exports = { SV, E, engine, seeded, PUZZLES, made, game, gameOn, sees, empties, allowed, has, put, note, rub, board, TIDY, NO_TIDY };
