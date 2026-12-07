/* Saved games: what counts as a valid one, what is filled in when one is opened, and when a game counts as played. */
'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const { E, engine, game, made, put, note, empties, allowed, TIDY } = require('../helpers.js');

/* A game the way the earliest version saved it: only the fields that version had. */
const oldSave = () => { const m = made('medium'); return { level: 'medium', puzzle: m.puzzle, solution: m.solution, values: m.puzzle.slice(), notes: new Array(81).fill(0), undo: [], elapsed: 77, hints: 0, done: false, noteMode: false }; };
const bad = (name, change) => test('a saved game is refused when ' + name, () => { const g = oldSave(); change(g); assert.ok(!E.validSaved(g)); });

test('a game saved by the earliest version is accepted', () => { assert.ok(E.validSaved(oldSave())); });
test('a game written to storage and read back is accepted and unchanged', () => {
  const g = game('easy'), a = empties(g)[0];
  put(g, a, g.solution[a]); note(g, empties(g)[0], 3);
  const before = [g.values.join(''), g.notes.join(), g.undo.length];
  const back = JSON.parse(JSON.stringify(g));
  assert.ok(E.validSaved(back));
  E.normalize(back, { now: 1 });
  assert.deepEqual([back.values.join(''), back.notes.join(), back.undo.length], before);
  assert.equal(back.id, g.id);
});
test('nothing at all is not a saved game', () => { assert.ok(!E.validSaved(null)); assert.ok(!E.validSaved(undefined)); });
bad('its level is not one the game has', g => { g.level = 'impossible'; });
bad('the puzzle has 80 cells', g => { g.puzzle = g.puzzle.slice(1); });
bad('the solution is missing', g => { delete g.solution; });
bad('a cell holds 10', g => { g.values[3] = 10; });
bad('a cell holds a negative number', g => { g.values[3] = -1; });
bad('a cell holds something that is not a whole number', g => { g.values[3] = 1.5; });
bad('a cell holds text', g => { g.values[3] = '5'; });
bad('a notes entry is larger than nine notes can be', g => { g.notes[0] = 1023; });
bad('the notes are not a list', g => { g.notes = {}; });
bad('the undo list is missing', g => { delete g.undo; });
bad('an undo step is not a list', g => { g.undo = [{ i: 1 }]; });
bad('the redo list is present but not a list of steps', g => { g.redo = [1]; });
bad('the clock is not a number', g => { g.elapsed = '77'; });

test('opening an old save fills in everything newer versions added', () => {
  const g = E.normalize(oldSave(), { now: 5000, auto: false });
  assert.match(g.id, /^[a-z0-9]+$/);
  assert.equal(g.started, 5000); assert.equal(g.updated, 5000);
  assert.deepEqual(g.excl, new Array(81).fill(0));
  assert.deepEqual(g.tidied, new Array(81).fill(null));
  assert.deepEqual([g.hinted, g.redo, g.log, g.known, g.timed], [[], [], [], [], []]);
  assert.deepEqual([g.hints, g.sel, g.focus, g.nudge, g.lastPlace], [0, -1, 0, null, null]);
});
test('opening a save keeps its board, clock, id and undo list as they were', () => {
  const s = oldSave(); s.id = 'abc1'; s.started = 10; s.updated = 20; s.values[1] = s.solution[1]; s.notes[2] = 6; s.undo = [[{ i: 1, v: 0, n: 0 }]];
  const want = JSON.parse(JSON.stringify(s)), g = E.normalize(s, { now: 5000 });
  for (const k of Object.keys(want)) assert.deepEqual(g[k], want[k], k);
});
test('an old save without its own "possible" switch takes the old device-wide one', () => {
  assert.equal(E.normalize(oldSave(), { now: 1, auto: true }).auto, true);
  assert.equal(E.normalize(oldSave(), { now: 1, auto: false }).auto, false);
});
test('a save that has its own "possible" switch keeps it', () => {
  const s = oldSave(); s.auto = false;
  assert.equal(E.normalize(s, { now: 1, auto: true }).auto, false);
});
test('a save reopens with no cell selected and no nudge showing', () => {
  const s = oldSave(); s.sel = 12; s.focus = 4; s.nudge = { none: true, stage: 1 };
  const g = E.normalize(s, { now: 1 });
  assert.deepEqual([g.sel, g.focus, g.nudge], [-1, 0, null]);
});
test('a damaged crossing-out or tidy list is replaced by an empty one', () => {
  const s = oldSave(); s.excl = [1, 2]; s.tidied = 'x';
  const g = E.normalize(s, { now: 1 });
  assert.equal(g.excl.length, 81); assert.equal(g.tidied.length, 81);
});
test('two saves opened at the same moment get different ids', () => {
  const eng = engine(3);
  assert.notEqual(eng.normalize(oldSave(), { now: 1 }).id, eng.normalize(oldSave(), { now: 1 }).id);
});
test('an undo step saved by the earliest version (no crossing-out, no tidy record) still undoes', () => {
  const s = oldSave(), e = s.puzzle.findIndex(v => !v);
  s.values[e] = s.solution[e]; s.undo = [[{ i: e, v: 0, n: 0 }]];
  const g = E.normalize(s, { now: 1 });
  assert.equal(E.undo(g), true);
  assert.equal(g.values.join(''), g.puzzle.join(''));
  assert.equal(g.excl[e], 0); assert.equal(g.tidied[e], null);
});

test('a new game starts with Notes off, "possible" off, an empty board and the clock at zero', () => {
  const g = game('medium');
  assert.deepEqual([g.noteMode, g.auto, g.done, g.elapsed, g.hints], [false, false, false, 0, 0]);
  assert.equal(g.values.join(''), g.puzzle.join(''));
  assert.ok(!g.notes.some(Boolean));
});
test('a new game does not share its board with the puzzle it was made from', () => {
  const g = game('easy'), a = empties(g)[0];
  put(g, a, g.solution[a]);
  assert.equal(g.puzzle[a], 0);
});
test('a new game records what its puzzle needs: hardest tier, steps beyond singles, starting digits', () => {
  assert.deepEqual(game('easy').meta, { tier: 1, beyond: 0, steps: 43, givens: 38, stops: 0, run: 0, firstAt: 0, oneWayEarly: 0, oneWay: 1 });
  const m = game('medium').meta;
  assert.equal(m.tier, 3); assert.ok(m.beyond >= 1); assert.equal(m.givens, 26);
});
test('the saved game has exactly the fields the device format has', () => {
  assert.deepEqual(Object.keys(game('easy')).sort(), ['auto', 'done', 'elapsed', 'excl', 'focus', 'hinted', 'hints', 'id', 'known', 'lastHints', 'lastPlace', 'level', 'log', 'meta',
    'nudge', 'noteMode', 'notes', 'puzzle', 'redo', 'sel', 'solution', 'started', 'tidied', 'timed', 'undo', 'updated', 'values'].sort());
});
test('an undo step is saved as a list of cells with their digit, notes, crossings-out and tidy record', () => {
  const g = game('easy'), a = empties(g)[0];
  note(g, a, 4); put(g, a, g.solution[a]);
  assert.deepEqual(g.undo, [[{ i: a, v: 0, n: 0, x: 0, z: null }], [{ i: a, v: 0, n: 1 << 4, x: 0, z: null }]]);
});

test('an untouched puzzle does not count as played', () => { assert.equal(E.touched(game('easy')), false); });
test('19 seconds of looking does not count as played, 20 seconds does', () => {
  const g = game('easy');
  g.elapsed = 19; assert.equal(E.touched(g), false);
  g.elapsed = 20; assert.equal(E.touched(g), true);
});
test('a game with one digit entered counts as played', () => { const g = game('easy'); put(g, empties(g)[0], 5); assert.equal(E.touched(g), true); });
test('a game with one note counts as played', () => { const g = game('easy'); note(g, empties(g)[0], 5); assert.equal(E.touched(g), true); });
test('a game with one possible digit crossed out counts as played', () => {
  const g = game('easy'), a = empties(g)[0];
  g.auto = true; note(g, a, allowed(g, a)[0]); g.undo = [];
  assert.equal(E.touched(g), true);
});
test('a game whose only move was undone still counts as played', () => {
  const g = game('easy'); put(g, empties(g)[0], 5); E.undo(g);
  assert.equal(g.values.join(''), g.puzzle.join(''));
  assert.equal(E.touched(g), true);
});
test('a game where a nudge was used counts as played', () => { const g = game('easy'); E.nudge(g); assert.equal(E.touched(g), true); });

test('progress is the share of empty cells filled: 0 at the start, 100 when full', () => {
  const g = game('easy'), open = empties(g);
  assert.equal(E.progress(g), 0);
  put(g, open[0], g.solution[open[0]]);
  assert.equal(E.progress(g), Math.round(100 / open.length));
  for (const i of open) g.values[i] = g.solution[i];
  assert.equal(E.progress(g), 100);
});
