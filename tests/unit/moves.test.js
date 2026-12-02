/* The moves a player can make on a game, and their undo and redo. Fixed puzzle, no screen. */
'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const { E, game, put, note, rub, has, empties, allowed, board, TIDY } = require('../helpers.js');

/* On the fixed easy puzzle: a is the first empty cell, da its true digit, wrong a digit the board allows there but is not right. */
const setup = () => { const g = game('easy'), a = empties(g)[0], da = g.solution[a]; return { g, a, da, given: g.puzzle.findIndex(v => v > 0) }; };

test('placing a digit writes it in the selected cell', () => {
  const { g, a, da } = setup();
  assert.deepEqual(put(g, a, da), { kind: 'move', pace: null });
  assert.equal(g.values[a], da);
  assert.equal(g.undo.length, 1);
});
test('undo takes the digit out again and selects that cell', () => {
  const { g, a, da } = setup(), before = board(g);
  put(g, a, da); g.sel = -1;
  assert.equal(E.undo(g), true);
  assert.equal(board(g), before);
  assert.equal(g.sel, a);
  assert.equal(g.undo.length, 0);
});
test('redo puts back what undo took away, and then there is nothing left to redo', () => {
  const { g, a, da } = setup();
  put(g, a, da); const placed = board(g);
  E.undo(g); assert.equal(g.redo.length, 1);
  assert.equal(E.redo(g), true);
  assert.equal(board(g), placed);
  assert.equal(g.redo.length, 0);
  assert.equal(E.redo(g), false);
});
test('undo with nothing to undo does nothing', () => {
  const { g } = setup(), before = board(g);
  assert.equal(E.undo(g), false);
  assert.equal(board(g), before);
});
test('a new move after an undo empties the redo list', () => {
  const { g, a, da } = setup(), b = empties(g)[1];
  put(g, a, da); E.undo(g);
  put(g, b, g.solution[b]);
  assert.equal(g.redo.length, 0);
});
test('tapping the digit a cell already holds takes it out, as one undo step', () => {
  const { g, a, da } = setup();
  put(g, a, da); put(g, a, da);
  assert.equal(g.values[a], 0);
  assert.equal(g.undo.length, 2);
  E.undo(g); assert.equal(g.values[a], da);
});
test('replacing a digit is one undo step back to the first digit', () => {
  const { g, a, da } = setup(), other = da % 9 + 1;
  put(g, a, other); put(g, a, da);
  assert.equal(g.values[a], da);
  E.undo(g); assert.equal(g.values[a], other);
  E.undo(g); assert.equal(g.values[a], 0);
});
test('a digit key with no cell selected only highlights that digit; the same key again switches it off', () => {
  const { g } = setup(), before = board(g);
  g.sel = -1;
  assert.deepEqual(E.enter(g, 5, TIDY), { kind: 'focus' });
  assert.equal(g.focus, 5);
  E.enter(g, 5, TIDY); assert.equal(g.focus, 0);
  assert.equal(board(g), before);
  assert.equal(g.undo.length, 0);
});
test('a starting digit cannot be changed by a digit key', () => {
  const { g, given } = setup(), was = g.values[given];
  put(g, given, was % 9 + 1);
  assert.equal(g.values[given], was);
  assert.equal(g.undo.length, 0);
});
test('a starting digit cannot be changed in Notes mode either', () => {
  const { g, given } = setup(), was = g.values[given];
  note(g, given, was % 9 + 1);
  assert.equal(g.values[given], was);
  assert.equal(g.notes[given], 0);
});
test('a starting digit cannot be erased', () => {
  const { g, given } = setup(), was = g.values[given];
  assert.equal(rub(g, given), false);
  assert.equal(g.values[given], was);
});
test('undo never writes over a starting digit, even if the saved undo list says to', () => {
  const { g, given } = setup(), was = g.values[given];
  g.undo.push([{ i: given, v: 0, n: 0, x: 0, z: null }]);
  E.undo(g);
  assert.equal(g.values[given], was);
});
test('every starting digit is still there after a run of moves, an undo and a clear', () => {
  const { g, a, da } = setup(), b = empties(g)[1];
  put(g, a, da); note(g, b, 3); rub(g, a); E.undo(g); E.clear(g);
  g.puzzle.forEach((v, i) => { if (v) assert.equal(g.values[i], v); });
});

test('Notes mode writes a small note, not a digit', () => {
  const { g, a } = setup();
  assert.equal(note(g, a, 4).kind, 'move');
  assert.equal(g.values[a], 0);
  assert.ok(has(g.notes[a], 4));
});
test('a cell can hold several notes, and tapping a note again removes just that one', () => {
  const { g, a } = setup();
  note(g, a, 4); note(g, a, 7); note(g, a, 4);
  assert.equal(g.notes[a], 1 << 7);
});
test('undo and redo step through notes one at a time', () => {
  const { g, a } = setup();
  note(g, a, 4); note(g, a, 7);
  E.undo(g); assert.equal(g.notes[a], 1 << 4);
  E.undo(g); assert.equal(g.notes[a], 0);
  E.redo(g); E.redo(g); assert.equal(g.notes[a], 1 << 4 | 1 << 7);
});
test('placing a digit wipes the notes in its own cell', () => {
  const { g, a, da } = setup();
  note(g, a, 4); note(g, a, 7); put(g, a, da);
  assert.equal(g.notes[a], 0);
});
test('with Notes on, tapping a digit on a filled cell swaps the digit for that note', () => {
  const { g, a, da } = setup();
  put(g, a, da); note(g, a, 2);
  assert.equal(g.values[a], 0);
  assert.equal(g.notes[a], 1 << 2);
});
test('one undo brings the swapped digit back, and redo swaps it again', () => {
  const { g, a, da } = setup();
  put(g, a, da); note(g, a, 2);
  E.undo(g); assert.equal(g.values[a], da); assert.equal(g.notes[a], 0);
  E.redo(g); assert.equal(g.values[a], 0); assert.equal(g.notes[a], 1 << 2);
});

test('erase empties a cell that holds a digit', () => {
  const { g, a, da } = setup();
  put(g, a, da);
  assert.equal(rub(g, a), true);
  assert.equal(g.values[a], 0);
});
test('erase removes all the notes of an empty cell', () => {
  const { g, a } = setup();
  note(g, a, 4); note(g, a, 7);
  assert.equal(rub(g, a), true);
  assert.equal(g.notes[a], 0);
});
test('erase on a cell with nothing in it does nothing and is not an undo step', () => {
  const { g, a } = setup();
  assert.equal(rub(g, a), false);
  assert.equal(g.undo.length, 0);
});
test('erase with no cell selected does nothing', () => {
  const { g } = setup();
  g.sel = -1;
  assert.equal(E.erase(g), false);
});
test('undo brings back an erased digit, redo erases it again', () => {
  const { g, a, da } = setup();
  put(g, a, da); rub(g, a);
  E.undo(g); assert.equal(g.values[a], da);
  E.redo(g); assert.equal(g.values[a], 0);
});

test('what is written small in a cell is the player\'s own notes when "possible" is off', () => {
  const { g, a } = setup();
  note(g, a, 4);
  assert.equal(E.smallDigits(g, a, null), 1 << 4);
});
test('with "possible" on, every empty cell shows the digits the board still allows', () => {
  const { g, a } = setup();
  g.auto = true;
  const cand = E.candidatesNow(g);
  for (const i of empties(g)) assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].filter(d => has(E.smallDigits(g, i, cand), d)), allowed(g, i));
  assert.equal(E.smallDigits(g, g.puzzle.findIndex(v => v > 0), cand), 0);
});
test('with "possible" on, a note tap crosses a possible digit out, and the same tap brings it back', () => {
  const { g, a } = setup(), d = allowed(g, a)[0];
  g.auto = true;
  note(g, a, d);
  assert.ok(!has(E.smallDigits(g, a, E.candidatesNow(g)), d));
  assert.equal(g.notes[a], 0, 'own notes are not touched');
  note(g, a, d);
  assert.ok(has(E.smallDigits(g, a, E.candidatesNow(g)), d));
});
test('with "possible" on, a note tap on a digit the board already rules out is ignored', () => {
  const { g, a } = setup(), no = [1, 2, 3, 4, 5, 6, 7, 8, 9].find(d => !allowed(g, a).includes(d));
  g.auto = true;
  assert.equal(note(g, a, no), null);
  assert.equal(g.excl[a], 0);
  assert.equal(g.undo.length, 0);
});
test('with "possible" on, crossing out is an undo step and erase brings every crossed-out digit back', () => {
  const { g, a } = setup(), [d1, d2] = allowed(g, a);
  g.auto = true;
  note(g, a, d1); note(g, a, d2);
  E.undo(g); assert.equal(g.excl[a], 1 << d1);
  E.redo(g);
  assert.equal(rub(g, a), true);
  assert.equal(g.excl[a], 0);
});

test('clear empties every digit, note and crossing-out the player entered and keeps the starting digits', () => {
  const { g, a, da } = setup(), [b, c] = empties(g).slice(1);
  put(g, a, da); note(g, b, 4); g.auto = true; note(g, c, allowed(g, c)[0]); g.auto = false;
  g.elapsed = 55;
  assert.equal(E.clear(g), true);
  assert.equal(g.values.join(''), g.puzzle.join(''));
  assert.ok(!g.notes.some(Boolean) && !g.excl.some(Boolean));
  assert.equal(g.elapsed, 55, 'the clock is not reset');
  assert.equal(g.sel, -1);
});
test('clear is one undo step: a single undo brings everything back', () => {
  const { g, a, da } = setup(), b = empties(g)[1];
  put(g, a, da); note(g, b, 4); note(g, b, 6);
  const before = board(g), steps = g.undo.length;
  E.clear(g);
  assert.equal(g.undo.length, steps + 1);
  E.undo(g);
  assert.equal(board(g), before);
});
test('clear on a board with nothing entered does nothing', () => {
  const { g } = setup();
  assert.equal(E.clear(g), false);
  assert.equal(g.undo.length, 0);
});

test('a board with one cell still empty is not solved', () => {
  const { g, a } = setup();
  for (const i of empties(g)) if (i !== a) put(g, i, g.solution[i]);
  assert.equal(E.isSolved(g), false);
});
test('filling in the last right digit solves the game', () => {
  const { g } = setup();
  for (const i of empties(g)) put(g, i, g.solution[i]);
  assert.equal(E.isSolved(g), true);
});
test('a full board with one wrong digit is not solved', () => {
  const { g, a, da } = setup();
  for (const i of empties(g)) put(g, i, i === a ? da % 9 + 1 : g.solution[i]);
  assert.ok(g.values.every(Boolean));
  assert.equal(E.isSolved(g), false);
});
test('a finished game has nothing selected, no undo history, and ignores every further move', () => {
  const { g, a } = setup();
  for (const i of empties(g)) put(g, i, g.solution[i]);
  E.finish(g);
  assert.equal(g.done, true);
  assert.deepEqual([g.sel, g.undo.length, g.redo.length], [-1, 0, 0]);
  const before = board(g);
  assert.equal(put(g, a, 1), null);
  assert.equal(rub(g, a), false);
  assert.equal(E.undo(g), false);
  assert.equal(E.clear(g), false);
  assert.equal(E.nudge(g), false);
  assert.equal(board(g), before);
});
test('the undo list keeps the last 1000 steps', () => {
  const { g, a } = setup();
  for (let k = 0; k < 1005; k++) note(g, a, 4);
  assert.equal(g.undo.length, 1000);
});
