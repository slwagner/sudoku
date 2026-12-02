/* The puzzle generator, on seeded puzzles: each level keeps its promise. Same seed, same puzzle, every run. */
'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const { SV, engine } = require('../helpers.js');

/* Five seeds per level. Harder is rare (about 1 try in 100), so its seeds are ones that get there in under half a second. */
const SEEDS = { easy: [1, 2, 3, 4, 5], medium: [1, 2, 3, 4, 5], hard: [1, 2, 3, 4, 5], harder: [1, 4, 5, 8, 10], hardest: [1, 2, 3, 4, 5], extreme: [1, 2, 3, 4, 5] };
const TIER = { easy: 1, medium: 3, hard: 3, harder: 4, hardest: 5, extreme: 6 };
const TECHS = SV.TECHS, POINTING = TECHS.indexOf('locked candidates pointing');
const cache = {};
const puzzles = level => cache[level] || (cache[level] = SEEDS[level].map(seed => engine(seed).generate(level)));
/* The hardest technique (as a place in the solver's order) the puzzle needs. */
const hardest = p => { const c = SV.grade(p).counts; let top = -1; TECHS.forEach((t, k) => { if (c[t]) top = k; }); return top; };

for (const level of Object.keys(SEEDS)) {
  test(level + ': every seeded puzzle has exactly one solution, and it is the one stored with it', { timeout: 8000 }, () => {
    for (const g of puzzles(level)) {
      const s = engine(1).search(g.puzzle, 2);
      assert.equal(s.count, 1);
      assert.equal(s.solution.join(''), g.solution.join(''));
    }
  });
  test(level + ': every seeded puzzle needs exactly the kind of step the level promises', { timeout: 8000 }, () => {
    for (const g of puzzles(level)) {
      assert.equal(g.fits, true);
      assert.equal(g.level, level);
      assert.equal(SV.grade(g.puzzle).tier, TIER[level]);
    }
  });
}
test('easy needs nothing beyond finding the one place for a digit in a box', () => {
  for (const g of puzzles('easy')) assert.ok(hardest(g.puzzle) <= 1, TECHS[hardest(g.puzzle)]);
});
test('medium never needs more than pointing, and always needs it', () => {
  for (const g of puzzles('medium')) assert.equal(hardest(g.puzzle), POINTING);
});
test('hard always needs claiming or a pair, never more', () => {
  for (const g of puzzles('hard')) { const h = hardest(g.puzzle); assert.ok(h > POINTING && h < 8, TECHS[h]); }
});
test('harder always needs a triple, a quad or an X-Wing, never more', () => {
  for (const g of puzzles('harder')) { const h = hardest(g.puzzle); assert.ok(h >= 8 && h < 13, TECHS[h]); }
});
test('no puzzle starts with more digits than its level allows (three over the aim for easy to harder)', () => {
  const most = { easy: 41, medium: 27, hard: 26, harder: 26 };
  for (const level of Object.keys(most)) for (const g of puzzles(level)) assert.ok(g.puzzle.filter(Boolean).length <= most[level], level);
});
test('the starting digits of a puzzle are digits of its solution', () => {
  for (const level of Object.keys(SEEDS)) for (const g of puzzles(level)) g.puzzle.forEach((v, i) => { if (v) assert.equal(v, g.solution[i]); });
});
test('the same seed makes the same puzzle again', () => {
  assert.equal(engine(2).generate('medium').puzzle.join(''), puzzles('medium')[1].puzzle.join(''));
});
test('different seeds make different puzzles', () => {
  assert.equal(new Set(puzzles('medium').map(g => g.puzzle.join(''))).size, 5);
});
test('the solution counter says 0 for a board that breaks the rules and 2 for an empty one (it stops at the limit)', () => {
  const E = engine(1), two = new Array(81).fill(0); two[0] = 5; two[1] = 5;
  assert.equal(E.search(two, 2).count, 0);
  assert.equal(E.search(new Array(81).fill(0), 2).count, 2);
});
test('solving with only the simplest steps gets stuck on a medium puzzle and finishes an easy one', () => {
  const E = engine(1), { made } = require('../helpers.js');
  assert.equal(E.solveWith(made('medium').puzzle, 4), null);
  assert.ok(E.solveWith(made('easy').puzzle, 2));
});
