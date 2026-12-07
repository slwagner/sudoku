/* The play log (one line per digit placed, saying what kind of step it was) and the pace classification. */
'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const { E, SV, game, gameOn, made, put, note, rub, empties, allowed, sees } = require('../helpers.js');

/* Boards made from the solved easy puzzle by emptying a few cells, so that placing digit d in cell i is a known kind of step. */
const CASES = {
  box:    { out: [5, 79], i: 5, d: 9 },
  line:   { out: [39, 67, 75, 76], i: 76, d: 4 },
  cell:   { out: [5, 6, 14, 17, 19, 53], i: 14, d: 4 },
  deeper: { out: [18, 20, 26, 28, 29, 31, 40, 49, 55, 56], i: 56, d: 4 }
};
const on = name => { const c = CASES[name], sol = made('easy').solution, v = sol.slice(); for (const k of c.out) v[k] = 0; return Object.assign({ g: gameOn(v, sol) }, c); };
/* How many cells of a unit could still take the digit, judged by the board alone. */
const places = (g, cells, d) => cells.filter(j => !g.values[j] && allowed(g, j).includes(d)).length;
const row = i => E.UNITS[i / 9 | 0], col = i => E.UNITS[9 + i % 9], box = i => E.UNITS[18 + E.boxOf(i)];
const logged = name => { const c = on(name); put(c.g, c.i, c.d); return c.g.log[0]; };

test('the fixed boards are what they claim to be', () => {
  let c = on('box'); assert.equal(places(c.g, box(c.i), c.d), 1);
  c = on('line'); assert.ok(places(c.g, box(c.i), c.d) > 1 && (places(c.g, row(c.i), c.d) === 1 || places(c.g, col(c.i), c.d) === 1));
  for (const name of ['cell', 'deeper']) { c = on(name); for (const u of [box, row, col]) assert.ok(places(c.g, u(c.i), c.d) > 1, name); }
  assert.equal(allowed(on('cell').g, CASES.cell.i).length, 1);
  assert.ok(allowed(on('deeper').g, CASES.deeper.i).length > 1);
});
test('a digit with only one place in its box is logged as a box step (b)', () => { assert.equal(logged('box').k, 'b'); });
test('a digit with only one place in its row or column, but not its box, is logged as a line step (l)', () => { assert.equal(logged('line').k, 'l'); });
test('a cell with only one possible digit, where that digit has other places, is logged as a cell step (c)', () => { assert.equal(logged('cell').k, 'c'); });
test('a right digit that none of the simple steps gives is logged as needing more first (d)', () => { assert.equal(logged('deeper').k, 'd'); });
test('a digit the board itself rules out is logged as not possible (x)', () => {
  const g = game('easy'), a = empties(g)[0], no = [1, 2, 3, 4, 5, 6, 7, 8, 9].find(d => !allowed(g, a).includes(d));
  put(g, a, no);
  assert.equal(g.log[0].k, 'x');
  assert.equal(g.log[0].ok, 0);
});
test('a log line says when, where, which digit and whether it was right', () => {
  const g = game('easy'), a = empties(g)[0];
  g.elapsed = 42; put(g, a, g.solution[a]);
  const e = g.log[0];
  assert.deepEqual([e.t, e.i, e.d, e.ok], [42, a, g.solution[a], 1]);
});
test('a wrong digit is logged as wrong', () => {
  const g = game('easy'), a = empties(g)[0];
  put(g, a, g.solution[a] % 9 + 1);
  assert.equal(g.log[0].ok, 0);
});
test('the log counts how many cells a simple step could have solved at that moment', () => {
  assert.equal(logged('box').a, 2);          // two cells empty, both singles
  assert.equal(logged('deeper').a, 9);
});
test('the log names the hardest technique the board demanded just then', () => {
  assert.equal(SV.TECHS[logged('box').q], 'full house');
  const g = game('medium'); put(g, 49, g.solution[49]);
  assert.ok(Number.isInteger(g.log[0].q) && g.log[0].q >= 0 && g.log[0].q < SV.TECHS.length);
});
test('the log notes what was showing: nothing, the player\'s notes (n), or possible digits (p)', () => {
  const g = game('easy'), [a, b, c] = empties(g);
  put(g, a, g.solution[a]); note(g, b, 3); put(g, b, g.solution[b]); g.auto = true; put(g, c, g.solution[c]);
  assert.deepEqual(g.log.filter(e => e.d).map(e => e.s), ['', 'n', 'p']);
});
test('while a wrong digit sits on the board, later digits are logged without a kind of step', () => {
  const g = game('easy'), [a, b] = empties(g);
  put(g, a, g.solution[a] % 9 + 1); put(g, b, g.solution[b]);
  assert.ok(!('k' in g.log[1]) && !('a' in g.log[1]) && !('q' in g.log[1]));
  assert.equal(g.log[1].ok, 1);
});
test('undo, redo, erase, clear and a notes swap are each logged as an event with the time', () => {
  const g = game('easy'), a = empties(g)[0];
  g.elapsed = 9;
  put(g, a, g.solution[a]); E.undo(g); E.redo(g); note(g, a, 2); put(g, a, g.solution[a]); rub(g, a); note(g, a, 3); E.clear(g);
  assert.deepEqual(g.log.filter(e => e.e).map(e => e.e), ['u', 'r', 'n', 'x', 'c']);
  assert.ok(g.log.every(e => e.t === 9));
});
test('taking a digit out by tapping it again and writing a note are not logged', () => {
  const g = game('easy'), a = empties(g)[0];
  put(g, a, g.solution[a]); put(g, a, g.solution[a]); note(g, a, 2);
  assert.equal(g.log.length, 1);
});
test('the log stops growing at 800 lines', () => {
  const g = game('easy'), a = empties(g)[0];
  for (let k = 0; k < 500; k++) { put(g, a, 1); rub(g, a); }
  assert.equal(g.log.length, 800);
});

/* Pace: seconds from one correct digit to the next, by kind of step. */
const timedCase = name => { const c = on(name); c.g.lastPlace = 10; c.g.elapsed = 17; return c; };
for (const name of Object.keys(CASES)) {
  test('pace: a ' + name + ' step is timed as "' + name + '" with the seconds since the last right digit', () => {
    const c = timedCase(name);
    assert.deepEqual(put(c.g, c.i, c.d).pace, { kind: name, dt: 7 });
  });
}
test('pace: the first digit of a game is not timed, the second is', () => {
  const g = game('easy'), [a, b] = empties(g);
  assert.equal(put(g, a, g.solution[a]).pace, null);
  g.elapsed = 5;
  assert.equal(put(g, b, g.solution[b]).pace.dt, 5);
});
test('pace: a wrong digit is not timed', () => {
  const c = timedCase('box');
  assert.equal(put(c.g, c.i, c.d % 9 + 1).pace, null);
});
test('pace: a digit placed right after a nudge is not timed, the one after it is', () => {
  const g = game('easy'), [a, b, c] = empties(g);
  put(g, a, g.solution[a]); E.nudge(g);
  assert.equal(put(g, b, g.solution[b]).pace, null);
  assert.ok(put(g, c, g.solution[c]).pace);
});
test('pace: a cell is only timed once a game', () => {
  const g = game('easy'), [a, b] = empties(g);
  put(g, a, g.solution[a]); put(g, b, g.solution[b]); rub(g, b);
  assert.equal(put(g, b, g.solution[b]).pace, null);
});
test('pace: nothing is timed while a wrong digit is on the board, and the clock for the next step restarts once it is fixed', () => {
  const g = game('easy'), [a, b, c, d, e] = empties(g);
  put(g, a, g.solution[a]);
  put(g, b, g.solution[b] % 9 + 1);
  assert.equal(put(g, c, g.solution[c]).pace, null, 'a right digit elsewhere while the wrong one is there');
  assert.equal(put(g, b, g.solution[b]).pace, null, 'the fix itself');
  g.elapsed = 30;
  assert.equal(put(g, d, g.solution[d]).pace, null, 'the first right digit after the fix only restarts the clock');
  g.elapsed = 36;
  assert.equal(put(g, e, g.solution[e]).pace.dt, 6);
});
test('pace: a gap of more than five minutes is not timed', () => {
  const c = timedCase('box'); c.g.elapsed = 10 + 301;
  assert.equal(put(c.g, c.i, c.d).pace, null);
});

test('note taps between two digits are counted on the next digit, then the count starts again', () => {
  const g = game('easy'), free = empties(g), [a, b] = free;
  note(g, a, 1); note(g, a, 2); note(g, b, 3);
  put(g, a, g.solution[a]);
  put(g, b, g.solution[b]);
  const placed = g.log.filter(e => e.d);
  assert.equal(placed[0].np, 3);
  assert.equal(placed[1].np, undefined);
});
