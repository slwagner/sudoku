/* Tidy: placing a digit takes it out of the notes nearby, and removing the digit gives those notes back. */
'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const { E, game, put, note, rub, has, empties, allowed, sees, board, TIDY, NO_TIDY } = require('../helpers.js');

/* On the fixed easy puzzle: two empty cells in one row (c1 and mate) that both still allow the same two digits dA and dB. */
function pair() {
  const g = game('easy'), free = empties(g);
  for (const c1 of free) for (const mate of free) {
    if (c1 === mate || (c1 / 9 | 0) !== (mate / 9 | 0)) continue;
    const both = allowed(g, c1).filter(d => allowed(g, mate).includes(d));
    if (both.length >= 2) return { g, c1, mate, dA: both[0], dB: both[1] };
  }
  throw new Error('fixture: no such pair of cells');
}
/* An empty cell m, with empty cells a (same row) and b (same column) that do not see each other, all three allowing digit d. */
function three() {
  const g = game('easy'), free = empties(g);
  for (const m of free) for (const a of free) for (const b of free) {
    if (!sees(m, a) || !sees(m, b) || a === b || sees(a, b)) continue;
    const d = allowed(g, m).find(x => allowed(g, a).includes(x) && allowed(g, b).includes(x));
    if (d) return { g, m, a, b, d };
  }
  throw new Error('fixture: no such three cells');
}

test('tidy on: placing a digit clears that note from a cell in the same row', () => {
  const { g, c1, mate, dA } = pair();
  note(g, mate, dA); put(g, c1, dA, TIDY);
  assert.equal(g.notes[mate], 0);
});
test('tidy on: the note is cleared in the same column and the same box too, and nowhere else', () => {
  const g = game('easy'), free = empties(g), c = free[0];
  for (const i of free) if (i !== c) g.notes[i] = 1 << 5;
  put(g, c, 5, TIDY);
  for (const i of free) if (i !== c) assert.equal(has(g.notes[i], 5), !sees(c, i), 'cell ' + i);
});
test('tidy on: other digits noted in those cells are left alone', () => {
  const { g, c1, mate, dA, dB } = pair();
  note(g, mate, dA); note(g, mate, dB); put(g, c1, dA, TIDY);
  assert.equal(g.notes[mate], 1 << dB);
});
test('tidy off: placing a digit leaves the notes nearby alone', () => {
  const { g, c1, mate, dA } = pair();
  note(g, mate, dA); put(g, c1, dA, NO_TIDY);
  assert.equal(g.values[c1], dA);
  assert.ok(has(g.notes[mate], dA));
});
test('one undo brings back the cell and the note that was tidied away', () => {
  const { g, c1, mate, dA } = pair();
  note(g, mate, dA); const before = board(g);
  put(g, c1, dA, TIDY); E.undo(g);
  assert.equal(board(g), before);
});
test('the game remembers per cell exactly what a digit tidied away', () => {
  const { g, c1, mate, dA, dB } = pair();
  note(g, mate, dA); note(g, c1, dB); put(g, c1, dA, TIDY);
  assert.deepEqual(g.tidied[c1], { d: dA, own: 1 << dB, cells: [mate] });
});

test('replacing a digit puts back the note the first digit took, and takes the new digit\'s note instead', () => {
  const { g, c1, mate, dA, dB } = pair();
  note(g, mate, dA); note(g, mate, dB);
  put(g, c1, dA); assert.equal(g.notes[mate], 1 << dB);
  put(g, c1, dB);
  assert.equal(g.values[c1], dB);
  assert.equal(g.notes[mate], 1 << dA);
});
test('erasing a digit puts back its neighbour\'s note', () => {
  const { g, c1, mate, dA } = pair();
  note(g, mate, dA); put(g, c1, dA); rub(g, c1);
  assert.ok(has(g.notes[mate], dA));
});
test('erasing a digit puts back the cell\'s own notes', () => {
  const { g, c1, dA, dB } = pair();
  note(g, c1, dA); note(g, c1, dB); put(g, c1, dA); rub(g, c1);
  assert.equal(g.notes[c1], 1 << dA | 1 << dB);
});
test('the cell\'s own notes survive a replace and come back on erase', () => {
  const { g, c1, dA, dB } = pair();
  note(g, c1, dA); note(g, c1, dB); put(g, c1, dA); put(g, c1, dB); rub(g, c1);
  assert.equal(g.notes[c1], 1 << dA | 1 << dB);
});
test('tapping the same digit to take it out also gives the notes back', () => {
  const { g, c1, mate, dA } = pair();
  note(g, mate, dA); put(g, c1, dA); put(g, c1, dA);
  assert.equal(g.values[c1], 0);
  assert.ok(has(g.notes[mate], dA));
});
test('swapping a digit for a note in Notes mode gives its neighbour\'s note back', () => {
  const { g, c1, mate, dA, dB } = pair();
  note(g, mate, dA); put(g, c1, dA); note(g, c1, dB);
  assert.ok(has(g.notes[mate], dA));
  assert.equal(g.notes[c1], 1 << dB);
});
test('exception: a note does not come back while another placed digit still rules it out', () => {
  const { g, m, a, b, d } = three();
  note(g, m, d);
  put(g, a, d);                       // takes the note from m
  put(g, b, d);                       // a second d that also sees m
  rub(g, a);
  assert.ok(!has(g.notes[m], d), 'b still holds the digit, so the note stays away');
});
test('exception: a note is not given back to a cell that has since been filled', () => {
  const { g, c1, mate, dA, dB } = pair();
  note(g, mate, dA); put(g, c1, dA); put(g, mate, dB); rub(g, c1);
  assert.equal(g.values[mate], dB);
  assert.equal(g.notes[mate], 0);
});
test('undo and redo step through place, replace and erase exactly', () => {
  const { g, c1, mate, dA, dB } = pair();
  note(g, mate, dA); note(g, mate, dB); note(g, c1, dA); note(g, c1, dB);
  const shots = [board(g)];
  put(g, c1, dA); shots.push(board(g));
  put(g, c1, dB); shots.push(board(g));
  rub(g, c1); shots.push(board(g));
  for (let k = 2; k >= 0; k--) { E.undo(g); assert.equal(board(g), shots[k], 'undo to step ' + k); }
  for (let k = 1; k <= 3; k++) { E.redo(g); assert.equal(board(g), shots[k], 'redo to step ' + k); }
});
test('undoing every move returns the board to exactly where it started', () => {
  const { g, c1, mate, dA, dB } = pair(), start = board(g);
  note(g, mate, dA); note(g, mate, dB); note(g, c1, dA); put(g, c1, dA); put(g, c1, dB); rub(g, c1); note(g, c1, dB);
  while (E.undo(g)) { /* all the way back */ }
  assert.equal(board(g), start);
  assert.ok(g.tidied.every(z => z === null));
});
test('after an undone placement is redone, erasing it still gives the notes back', () => {
  const { g, c1, mate, dA } = pair();
  note(g, mate, dA); put(g, c1, dA); E.undo(g); E.redo(g); rub(g, c1);
  assert.ok(has(g.notes[mate], dA));
});
test('after an erase is undone, erasing the digit again still gives the notes back', () => {
  const { g, c1, mate, dA } = pair();
  note(g, mate, dA); put(g, c1, dA); rub(g, c1); E.undo(g);
  assert.equal(g.values[c1], dA);
  assert.ok(!has(g.notes[mate], dA));
  rub(g, c1);
  assert.ok(has(g.notes[mate], dA));
});
test('swapping a digit for a note leaves only the tapped note, not the notes the cell had before the digit', () => {
  const { g, c1, dA, dB } = pair(), third = [1, 2, 3, 4, 5, 6, 7, 8, 9].find(d => d !== dA && d !== dB);
  note(g, c1, dA); note(g, c1, dB); put(g, c1, dA); note(g, c1, third);
  assert.equal(g.notes[c1], 1 << third);
});

test('two copies of a digit both rule out a note: it comes back only when the second copy is removed too', () => {
  const { g, m, a, b, d } = three(), start = board(g);
  note(g, m, d);
  const noted = board(g);
  put(g, a, d, TIDY); put(g, b, d, TIDY);
  rub(g, a);
  assert.equal(has(g.notes[m], d), false, 'still ruled out by the copy in the same column');
  rub(g, b);
  assert.equal(has(g.notes[m], d), true, 'both copies gone, so the note is back');
  assert.equal(board(g), noted);
  for (let k = 0; k < 4; k++) E.undo(g);
  assert.equal(board(g), noted, 'undo steps back through all four moves');
  E.undo(g);
  assert.equal(board(g), start);
});
