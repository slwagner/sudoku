/* Nudges: they point at the next step in stages and never write anything on the board. */
'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const { E, SV, game, put, note, rub, has, empties, allowed, board } = require('../helpers.js');

/* The fixed medium puzzle played forward by its singles until the next step is one that only rules digits out (pointing). */
function atPointing() {
  const g = game('medium');
  for (;;) { const st = SV.nextStep(g.values, E.candidatesNow(g)); if (!st.place) break; for (const p of st.place) put(g, p.cell, p.digit); }
  g.sel = -1;
  return g;
}
/* A digit that is not the right one for the cell but that the board does not rule out, on the first cells that have one. */
const wrongFor = (g, i) => allowed(g, i).find(d => d !== g.solution[i]);
const loose = g => empties(g).filter(i => wrongFor(g, i));

test('the first stage of a nudge names only the kind of step: no digit, no cell marked', () => {
  const g = game('easy');
  assert.equal(E.nudge(g), true);
  const v = E.nudgeView(g);
  assert.match(v.text, /^One digit has only one cell it can go in, in one of the boxes\./);
  assert.doesNotMatch(v.text, /\d/);
  assert.deepEqual([v.unit, v.pattern, v.target], [[], [], []]);
  assert.equal(v.more, 'Show where');
});
test('the words for every technique the solver knows exist and never contain a digit', () => {
  for (const t of SV.TECHS) { assert.ok(E.TECH_TEXT[t], t); assert.doesNotMatch(E.TECH_TEXT[t].join(' '), /\d/, t); }
});
test('a nudge never writes a digit or a note, at any stage', () => {
  const g = game('easy'), before = board(g);
  E.nudge(g); E.nudgeMore(g); E.nudgeMore(g); E.nudgeMore(g);
  assert.equal(board(g), before);
  assert.equal(g.undo.length, 0);
});
test('asking for more first marks the row, column or box to look in, still without naming a digit', () => {
  const g = game('easy');
  E.nudge(g); E.nudgeMore(g);
  const v = E.nudgeView(g);
  assert.equal(v.unit.length, 9);
  assert.deepEqual(v.target, []);
  assert.doesNotMatch(v.text, /\d/);
  assert.equal(v.more, 'Show more');
});
test('the last stage marks the one cell, never says which digit goes there, and offers nothing more', () => {
  const g = game('easy');
  E.nudge(g); E.nudgeMore(g); E.nudgeMore(g);
  const v = E.nudgeView(g), c = v.target[0];
  assert.equal(v.target.length, 1);
  assert.equal(g.values[c], 0);
  assert.ok(v.unit.includes(c));
  assert.match(v.text, /dashed cell/);
  assert.match(v.text, /Work out which/);
  assert.doesNotMatch(v.text, /\d/);
  assert.equal(v.more, '');
});
test('the cell a nudge points at really can be filled by the step it names', () => {
  const g = game('easy');
  E.nudge(g);
  const p = g.nudge.step.place[0];
  assert.equal(p.digit, g.solution[p.cell]);
});
test('each nudge is counted and written to the play log, and each further stage is logged too', () => {
  const g = game('easy');
  E.nudge(g); E.nudgeMore(g);
  assert.equal(g.hints, 1);
  assert.deepEqual(g.log.map(e => e.e), ['h', 'm']);
});
test('asking for a nudge deselects the cell', () => {
  const g = game('easy'); g.sel = empties(g)[0]; g.focus = 3;
  E.nudge(g);
  assert.deepEqual([g.sel, g.focus], [-1, 0]);
});
test('with no nudge open there is nothing to show and nothing more to ask for', () => {
  const g = game('easy');
  assert.equal(E.nudgeView(g), null);
  assert.equal(E.nudgeMore(g), false);
});
test('making a move closes the nudge: a digit, an erase, an undo', () => {
  const g = game('easy'), a = empties(g)[0];
  E.nudge(g); put(g, a, g.solution[a]); assert.equal(g.nudge, null);
  E.nudge(g); rub(g, a); assert.equal(g.nudge, null);
  E.nudge(g); E.undo(g); assert.equal(g.nudge, null);
});

test('a wrong digit on the board is reported instead of a next step', () => {
  const g = game('easy'), a = loose(g)[0];
  put(g, a, wrongFor(g, a));
  E.nudge(g);
  const v = E.nudgeView(g);
  assert.equal(v.text, 'One digit on the board is wrong.');
  assert.deepEqual(v.target, []);
  assert.equal(v.more, 'Show where');
});
test('asking where shows the wrong cell, and still not the right digit', () => {
  const g = game('easy'), a = loose(g)[0];
  put(g, a, wrongFor(g, a));
  E.nudge(g); E.nudgeMore(g);
  const v = E.nudgeView(g);
  assert.deepEqual(v.target, [a]);
  assert.doesNotMatch(v.text, /\d/);
  assert.equal(v.more, '');
});
test('several wrong digits are counted', () => {
  const g = game('easy'), [a, b] = loose(g);
  put(g, a, wrongFor(g, a)); put(g, b, wrongFor(g, b));
  E.nudge(g);
  assert.equal(E.nudgeView(g).text, '2 digits on the board are wrong.');
});
test('a wrong digit that breaks no rule on the board is still reported', () => {
  const g = game('easy'), a = loose(g)[0], d = wrongFor(g, a);
  put(g, a, d);
  assert.ok(!g.values.some((v, j) => v === d && j !== a && E.PEERS[a].includes(j)), 'no clash to see');
  E.nudge(g);
  assert.deepEqual(g.nudge.wrong, [a]);
});

test('a step that only rules digits out: the first stage still names just the technique', () => {
  const g = atPointing();
  E.nudge(g);
  const v = E.nudgeView(g);
  assert.match(v.text, /^Look for pointing\. /);
  assert.doesNotMatch(v.text, /\d/);
  assert.deepEqual([v.unit, v.pattern, v.target], [[], [], []]);
});
test('its last stage outlines the pattern, marks the cells that lose a digit, and says which digit they lose', () => {
  const g = atPointing(), before = board(g);
  E.nudge(g); E.nudgeMore(g); E.nudgeMore(g);
  const v = E.nudgeView(g);
  assert.deepEqual(v.pattern, [2, 20]);
  assert.deepEqual(v.target, [38, 47]);
  assert.equal(v.text, 'Pointing, in the outlined cells. So 4 cannot go in the dashed cells.');
  assert.equal(v.more, '');
  for (const c of v.target) assert.notEqual(g.solution[c], 4, 'the digit ruled out is never the true one');
  assert.equal(board(g), before);
});
test('once a ruling-out has been shown, the next nudge moves on to a different step', () => {
  const g = atPointing();
  E.nudge(g); E.nudgeMore(g); E.nudgeMore(g);
  const first = JSON.stringify(g.nudge.step);
  assert.deepEqual(g.known, [384, 474]);
  E.nudge(g);
  assert.notEqual(JSON.stringify(g.nudge.step), first);
});
test('a ruling-out that was only named, not shown, is offered again', () => {
  const g = atPointing();
  E.nudge(g);
  const first = JSON.stringify(g.nudge.step);
  E.nudge(g);
  assert.equal(JSON.stringify(g.nudge.step), first);
});
test('a single that only appears after earlier rulings-out says so', () => {
  const g = game('easy');
  E.nudge(g); g.nudge.later = true;
  assert.equal(E.nudgeView(g).text, 'One digit has only one cell it can go in, in one of the boxes. This only shows once you apply what was ruled out earlier.');
  E.nudgeMore(g); E.nudgeMore(g);
  assert.match(E.nudgeView(g).text, /The digit only becomes the last option once what was ruled out earlier is applied\.$/);
});
test('when the solver finds no step, the nudge says so', () => {
  const g = game('easy'); g.nudge = { none: true, stage: 1 };
  assert.equal(E.nudgeView(g).text, 'No next step found with the techniques this game knows.');
});

/* What the nudge takes from the player's own notes. c is an empty cell of the medium puzzle with at least three possible digits. */
function noted() {
  const g = game('medium'), c = empties(g).find(i => allowed(g, i).length >= 3), ok = allowed(g, c), t = g.solution[c];
  return { g, c, t, others: ok.filter(d => d !== t), plain: E.candidatesNow(g)[c] };
}
test('a single guessed note is ignored: the cell keeps every digit the board allows', () => {
  const { g, c, t, plain } = noted();
  note(g, c, t);
  assert.equal(E.candidatesNow(g)[c], plain);
});
test('notes of two or more digits that include the true one count as a real narrowing', () => {
  const { g, c, t, others, plain } = noted();
  note(g, c, t); note(g, c, others[0]);
  assert.equal(E.candidatesNow(g)[c], 1 << t | 1 << others[0]);
  assert.notEqual(E.candidatesNow(g)[c], plain);
});
test('notes that leave out the true digit are ignored', () => {
  const { g, c, others, plain } = noted();
  note(g, c, others[0]); note(g, c, others[1]);
  assert.equal(E.candidatesNow(g)[c], plain);
});
test('notes that include a digit the board already rules out are ignored', () => {
  const { g, c, t, others, plain } = noted(), no = [1, 2, 3, 4, 5, 6, 7, 8, 9].find(d => !allowed(g, c).includes(d));
  note(g, c, t); note(g, c, others[0]); note(g, c, no);
  assert.equal(E.candidatesNow(g)[c], plain);
});
test('with "possible" on, crossing out a wrong digit counts as a narrowing', () => {
  const { g, c, others, plain } = noted();
  g.auto = true; note(g, c, others[0]);
  assert.equal(E.candidatesNow(g)[c], plain & ~(1 << others[0]));
});
test('with "possible" on, crossing out the true digit is ignored', () => {
  const { g, c, t, plain } = noted();
  g.auto = true; note(g, c, t);
  assert.equal(E.candidatesNow(g)[c], plain);
});
test('with "possible" on, the player\'s own old notes play no part', () => {
  const { g, c, t, others, plain } = noted();
  note(g, c, t); note(g, c, others[0]); g.auto = true;
  assert.equal(E.candidatesNow(g)[c], plain);
});
test('a guessed note does not change which step the nudge points at', () => {
  const a = game('medium'), b = game('medium'), c = empties(b)[0];
  note(b, c, b.solution[c]); b.sel = -1;
  E.nudge(a); E.nudge(b);
  assert.deepEqual(b.nudge.step, a.nudge.step);
});

/* One real nudge for each of the four steps that place a digit, found by playing the fixed puzzles forward by their singles. */
function realNudges() {
  const found = {};
  for (const level of ['easy', 'medium', 'hard', 'harder', 'hardest', 'extreme']) {
    const g = game(level);
    for (let n = 0; n < 81; n++) {
      const st = SV.nextStep(g.values, E.candidatesNow(g));
      if (!st) break;
      if (st.place && !found[st.tech]) { const h = game(level); h.values = g.values.slice(); h.notes = g.notes.slice(); h.known = g.known.slice(); E.nudge(h); found[st.tech] = h; }
      if (st.place) for (const p of st.place) put(g, p.cell, p.digit);
      else { g.sel = -1; E.nudge(g); E.nudgeMore(g); E.nudgeMore(g); E.nudgeMore(g); g.nudge = null; }
    }
  }
  return found;
}
const KINDS = ['full house', 'hidden single (box)', 'hidden single (line)', 'naked single'];
test('real positions exist for all four steps that place a digit', () => {
  assert.deepEqual(Object.keys(realNudges()).filter(k => KINDS.includes(k)).sort(), [...KINDS].sort());
});
test('for each of the four placing steps, no stage says the digit to place', () => {
  const found = realNudges();
  for (const k of KINDS) {
    const g = found[k], d = g.nudge.step.place[0].digit;
    for (let s = 1; s <= 3; s++) {
      assert.doesNotMatch(E.nudgeView(g).text, new RegExp(d), k + ' stage ' + s);
      E.nudgeMore(g);
    }
  }
});
test('the last stage of each placing step ends by telling the player to work out the digit', () => {
  const found = realNudges();
  for (const k of KINDS) {
    const g = found[k];
    for (let s = 0; s < 3; s++) E.nudgeMore(g);
    const v = E.nudgeView(g);
    assert.equal(v.more, '', k);
    assert.equal(v.target.length, 1, k);
    assert.match(v.text, /Work out which/, k);
  }
});
test('the first stage of each placing step marks no cells', () => {
  const found = realNudges();
  for (const k of KINDS) {
    const v = E.nudgeView(found[k]);
    assert.deepEqual([v.unit, v.pattern, v.target], [[], [], []], k);
    assert.doesNotMatch(v.text, /^Look for/, k);
  }
});
