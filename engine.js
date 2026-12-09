/* The rules of the game, with no screen attached.
   Plain ES2019, no imports, no DOM, no storage, no timers, no network. Everything lives under makeEngine().
   The page (game.html) draws, saves and keeps the clock, and calls these functions. tests/unit/ checks them in Node.

     SV  : the step solver from solver/solver.js (makeSolver())
     rng : a function returning a number in [0, 1), used for making puzzles and game ids. The page passes Math.random;
           tests pass a seeded one so every run sees the same boards.

   A game `g` is the saved-game object, exactly as it is stored on the device:
     level, puzzle, solution, values : the board (81 ints, 0 = empty)
     notes  : the player's small digits, one mask per cell (bit d set = digit d noted)
     excl   : with "possible" on, the digits the player has crossed out, one mask per cell
     tidied : per cell, what placing its digit took away ({ d, own, cells }) so removing the digit can put it back
     undo, redo : lists of steps; a step is a list of cell snapshots { i, v, n, x, z }
     log    : the play log (see logPlace)
     sel, focus, nudge, noteMode, auto, hints, done, elapsed, ... : see normalize() */
function makeEngine(SV, rng) {
  'use strict';
  rng = rng || Math.random;
  const TECHS = SV.TECHS;

  /* ---------- grid geometry ---------- */
  const UNITS = [], PEERS = [];
  const boxOf = i => ((i / 27 | 0) * 3 + ((i % 9) / 3 | 0));
  for (let r = 0; r < 9; r++) UNITS.push(Array.from({ length: 9 }, (_, c) => r * 9 + c));
  for (let c = 0; c < 9; c++) UNITS.push(Array.from({ length: 9 }, (_, r) => r * 9 + c));
  for (let b = 0; b < 9; b++) {
    const r0 = (b / 3 | 0) * 3, c0 = (b % 3) * 3, u = [];
    for (let k = 0; k < 9; k++) u.push((r0 + (k / 3 | 0)) * 9 + c0 + (k % 3));
    UNITS.push(u);
  }
  for (let i = 0; i < 81; i++) {
    const s = new Set();
    for (const u of [UNITS[i / 9 | 0], UNITS[9 + (i % 9)], UNITS[18 + boxOf(i)]]) for (const j of u) if (j !== i) s.add(j);
    PEERS.push([...s]);
  }
  const bits = m => { let n = 0; while (m) { m &= m - 1; n++; } return n; };
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = rng() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };

  /* ---------- solver: counts solutions up to a limit ---------- */
  function search(g, limit, random) {
    const cells = g.slice(), R = new Uint16Array(9), C = new Uint16Array(9), B = new Uint16Array(9);
    for (let i = 0; i < 81; i++) {
      const d = cells[i];
      if (d) {
        const bit = 1 << d, r = i / 9 | 0, c = i % 9, b = boxOf(i);
        if ((R[r] | C[c] | B[b]) & bit) return { count: 0, solution: null };
        R[r] |= bit; C[c] |= bit; B[b] |= bit;
      }
    }
    let count = 0, solution = null;
    (function go() {
      let best = -1, bm = 0, bn = 10;
      for (let i = 0; i < 81; i++) {
        if (cells[i]) continue;
        const m = ~(R[i / 9 | 0] | C[i % 9] | B[boxOf(i)]) & 0x3FE, n = bits(m);
        if (!n) return;
        if (n < bn) { best = i; bm = m; bn = n; if (n === 1) break; }
      }
      if (best < 0) { count++; if (!solution) solution = cells.slice(); return; }
      const r = best / 9 | 0, c = best % 9, b = boxOf(best), ds = [];
      for (let d = 1; d <= 9; d++) if (bm >> d & 1) ds.push(d);
      if (random) shuffle(ds);
      for (const d of ds) {
        const bit = 1 << d;
        cells[best] = d; R[r] |= bit; C[c] |= bit; B[b] |= bit;
        go();
        cells[best] = 0; R[r] &= ~bit; C[c] &= ~bit; B[b] &= ~bit;
        if (count >= limit) return;
      }
    })();
    return { count, solution };
  }

  /* Solves using only the first n techniques in solver order. Returns how often each was used, or null if stuck. */
  function solveWith(puzzle, n) {
    const v = puzzle.slice(), cand = SV.initCandidates(v), counts = {};
    let left = 0;
    for (let i = 0; i < 81; i++) if (!v[i]) left++;
    while (left) {
      let st = null;
      for (let k = 0; k < n && !st; k++) st = SV.findStep(TECHS[k], v, cand);
      if (!st) return null;
      SV.applyStep(v, cand, st);
      counts[st.tech] = (counts[st.tech] || 0) + 1;
      if (st.place) left -= st.place.length;
    }
    return counts;
  }
  const used = (c, lo, hi) => { let s = 0; for (let k = lo; k < hi; k++) s += c[TECHS[k]] || 0; return s; };

  /* ---------- levels and puzzle generator ----------
     Every puzzle has exactly one solution. A level is defined by the hardest kind of step a puzzle needs.
     Easy, Medium and Hard are set to match what a large sample of newspaper puzzles at those levels needed.
     allow = how many techniques (in solver order) the puzzle may rely on: 2 box singles, 4 all singles,
     5 + pointing, 8 + claiming and pairs, 13 + triples, quads, X-Wing. tier = grade the finished puzzle must have. */
  const LEVELS = {
    easy:    { name: 'Easy',    note: 'one place in a box',  allow: 2,  clues: 38, ok: () => true },
    /* Medium was made gentler on 7 Dec 2026 from the owner's own play history: exactly one place where something has to be
       ruled out before a digit can go in, that place takes at most two ruling-out steps, and in the first half of the
       solve there are at most three moments where only a single cell on the whole board can be filled. About a third of
       the puzzles the old rule accepted pass, and so do about a third of a large sample of newspaper Mediums. */
    medium:  { name: 'Medium',  note: 'needs pointing',      allow: 5,  clues: 24, ok: c => { const n = c[TECHS[4]] || 0; return n >= 1 && n <= 5; },
               shape: s => s.stops === 1 && s.run <= 2 && s.oneWayEarly <= 3 },
    hard:    { name: 'Hard',    note: 'pairs or claiming',         allow: 8,  clues: 23, ok: c => used(c, 5, 8) >= 1 && used(c, 4, 8) >= 4 },
    harder:  { name: 'Harder',  note: 'triples, X-Wing',     allow: 13, clues: 23, ok: c => used(c, 8, 13) >= 1 },
    hardest: { name: 'Hardest', note: 'wings, swordfish',    tier: 5, work: 5 },
    extreme: { name: 'Extreme', note: 'chains',              tier: 6, work: 6 }
  };
  /* One try at a puzzle of this level. Returns { puzzle, solution, level, fits }. */
  /* How many cells a simple step (a single) could fill right now. */
  function openSingles(cand) {
    const only = (ui, j, b) => SV.UNITS[ui].every(c => c === j || !(cand[c] & b));
    let open = 0;
    for (let j = 0; j < 81; j++) {
      const m = cand[j];
      if (!m) continue;
      if (!(m & (m - 1))) { open++; continue; }
      for (let x = 1; x <= 9; x++) if ((m >> x & 1) && (only(18 + boxOf(j), j, 1 << x) || only(j / 9 | 0, j, 1 << x) || only(9 + (j % 9), j, 1 << x))) { open++; break; }
    }
    return open;
  }
  /* The shape of a puzzle's solving path, walked the way the solver does it (easiest step first):
     stops       how many times something must be ruled out before any digit can go in
     run         the longest such stretch of ruling-out steps
     firstAt     how many cells are still empty at the first stop
     oneWayEarly in the first half of the digits, how often only one cell on the board can be filled
     oneWay      the same over the whole solve */
  function shape(puzzle) {
    const v = puzzle.slice(), cand = SV.initCandidates(v), opens = [];
    let left = 0, stops = 0, run = 0, chain = 0, firstAt = 0, guard = 0;
    for (let i = 0; i < 81; i++) if (!v[i]) left++;
    while (left && guard++ < 500) {
      const st = SV.nextStep(v, cand);
      if (!st) break;
      if (st.place) { opens.push(openSingles(cand)); left -= st.place.length; chain = 0; }
      else { if (!chain) { stops++; if (stops === 1) firstAt = left; } chain++; if (chain > run) run = chain; }
      SV.applyStep(v, cand, st);
    }
    const half = opens.length >> 1;
    let oneWayEarly = 0, oneWay = 0;
    opens.forEach((a, k) => { if (a <= 1) { oneWay++; if (k < half) oneWayEarly++; } });
    return { stops, run, firstAt, oneWayEarly, oneWay, solved: left === 0 };
  }
  function attempt(level) {
    const L = LEVELS[level];
    const seed = new Array(81).fill(0);
    shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]).forEach((d, i) => { seed[i] = d; });
    const solution = search(seed, 1, true).solution, puzzle = solution.slice();
    const target = L.clues ? L.clues + (L.clues < 30 ? (rng() * 5 | 0) - 2 : 0) : 0;
    let clues = 81;
    for (const i of shuffle(Array.from({ length: 81 }, (_, k) => k))) {
      if (clues <= target) break;
      const keep = puzzle[i];
      puzzle[i] = 0;
      const ok = L.allow ? !!solveWith(puzzle, L.allow) : search(puzzle, 2).count === 1;
      if (ok) clues--; else puzzle[i] = keep;
    }
    let fits;
    if (L.allow) fits = L.ok(solveWith(puzzle, L.allow)) && clues <= L.clues + 3 && (!L.shape || L.shape(shape(puzzle)));
    else { const g = SV.grade(puzzle); fits = g.tier === L.tier && used(g.counts, 4, TECHS.length) >= L.work; }
    return { puzzle, solution, level, fits };
  }
  function generate(level) {
    let g = null;
    for (let n = 0; n < 5000; n++) { g = attempt(level); if (g.fits) break; }
    return g;
  }

  /* ---------- saved games ---------- */
  function validSaved(g) {
    const arr = (a, hi) => Array.isArray(a) && a.length === 81 && a.every(x => Number.isInteger(x) && x >= 0 && x <= hi);
    return g && LEVELS[g.level] && arr(g.puzzle, 9) && arr(g.solution, 9) && arr(g.values, 9) && arr(g.notes, 1022) &&
      Array.isArray(g.undo) && g.undo.every(Array.isArray) && (g.redo === undefined || (Array.isArray(g.redo) && g.redo.every(Array.isArray))) && typeof g.elapsed === 'number';
  }
  const newId = now => now.toString(36) + rng().toString(36).slice(2, 6);
  /* Fills in whatever a saved game is missing. o.now = the time in ms; o.auto = the old device-wide "possible" switch. */
  function normalize(g, o) {
    o = o || {};
    const now = o.now || 0;
    g.id = g.id || newId(now); g.started = g.started || now; g.updated = g.updated || g.started;
    g.hinted = Array.isArray(g.hinted) ? g.hinted : []; g.redo = Array.isArray(g.redo) ? g.redo : [];
    g.excl = Array.isArray(g.excl) && g.excl.length === 81 ? g.excl : new Array(81).fill(0);
    g.log = Array.isArray(g.log) ? g.log : [];
    g.tidied = Array.isArray(g.tidied) && g.tidied.length === 81 ? g.tidied : new Array(81).fill(null);
    g.known = Array.isArray(g.known) ? g.known : []; g.timed = Array.isArray(g.timed) ? g.timed : [];
    if (typeof g.auto !== 'boolean') g.auto = !!o.auto;   /* games saved before this was per game take the old device-wide switch */
    g.hints = g.hints | 0; g.sel = -1; g.focus = 0; g.nudge = null; g.lastPlace = null;
    return g;
  }
  /* A fresh game on a made puzzle ({ puzzle, solution }). Notes and "possible" start switched off. */
  function newGame(level, made, o) {
    const g = normalize({
      level, puzzle: made.puzzle, solution: made.solution, values: made.puzzle.slice(), notes: new Array(81).fill(0),
      undo: [], elapsed: 0, hints: 0, done: false, noteMode: false, auto: false, lastHints: 0
    }, o);
    /* What this puzzle needs, measured by the solver: hardest tier, and how many steps beyond the simple ones. */
    const gr = SV.grade(g.puzzle); let beyond = 0;
    TECHS.forEach((tech, k) => { if (k >= 4) beyond += gr.counts[tech] || 0; });
    const sh = shape(g.puzzle);
    g.meta = { tier: gr.tier, beyond, steps: gr.steps, givens: g.puzzle.filter(Boolean).length, stops: sh.stops, run: sh.run, firstAt: sh.firstAt, oneWayEarly: sh.oneWayEarly, oneWay: sh.oneWay };
    return g;
  }
  const hasEntries = g => g.values.some((v, i) => v !== g.puzzle[i]) || g.notes.some(Boolean) || g.excl.some(Boolean);
  /* A game counts as played once anything was entered, a nudge was used, or 20 seconds went by on it. */
  const touched = g => g.elapsed >= 20 || g.undo.length > 0 || g.redo.length > 0 || g.hints > 0 || hasEntries(g);
  const progress = g => { let open = 0, got = 0; for (let i = 0; i < 81; i++) if (!g.puzzle[i]) { open++; if (g.values[i]) got++; } return open ? Math.round(100 * got / open) : 100; };
  const isSolved = g => g.values.every((v, i) => v === g.solution[i]);
  /* Marks a solved game as finished: nothing selected, no undo history kept. */
  function finish(g) { g.done = true; g.sel = -1; g.focus = 0; g.undo = []; g.redo = []; g.nudge = null; }

  const editable = (g, i) => !g.puzzle[i] && !g.hinted.includes(i);
  const snap = (g, i) => ({ i, v: g.values[i], n: g.notes[i], x: g.excl[i], z: g.tidied[i] || null });
  /* Placing a digit wipes the cell's own notes and, with tidy on, takes that digit out of notes nearby. g.tidied[cell]
     remembers exactly what was taken ({ d, own, cells }) so that removing or replacing the digit puts it all back. */
  function untidy(g, i, changes, seen, emptied) {
    const rec = g.tidied[i];
    if (!rec) return 0;
    for (const p of rec.cells) {
      if (g.values[p] || (g.notes[p] >> rec.d & 1)) continue;
      const blocker = PEERS[p].find(q => q !== i && g.values[q] === rec.d);
      if (blocker !== undefined) {
        /* Still ruled out by another copy of the digit. If the player placed that copy too, it takes over the note,
           so the note comes back when that one is removed. (A new record object, so undo snapshots stay intact.) */
        const br = g.tidied[blocker];
        if (br && br.d === rec.d && !br.cells.includes(p)) {
          if (!seen.has(blocker)) { seen.add(blocker); changes.push(snap(g, blocker)); }
          g.tidied[blocker] = { d: br.d, own: br.own, cells: br.cells.concat(p) };
        }
        continue;
      }
      if (!seen.has(p)) { seen.add(p); changes.push(snap(g, p)); }
      g.notes[p] |= 1 << rec.d;
    }
    g.tidied[i] = null;
    if (emptied && !g.notes[i]) g.notes[i] = rec.own;
    return rec.own;
  }
  /* Every change the player makes goes on the undo list; a new change clears the redo list. */
  function remember(g, changes) { g.undo.push(changes); if (g.undo.length > 1000) g.undo.shift(); g.redo = []; }
  /* What is written small in a cell: the player's own notes, or everything still possible when that setting is on. */
  const smallDigits = (g, i, cand) => g.values[i] ? 0 : g.auto ? (cand[i] & ~g.excl[i]) : g.notes[i];

  /* ---------- pace: which kind of step a correct digit was, and how long it took ----------
     Returns { kind, dt } (kind: box, line, cell or deeper; dt in seconds since the last correct digit), or null when
     the placement should not be timed. Left out: a cell already timed this game, the first digit of a game, anything
     right after a nudge, and stretches with a wrong digit on the board. Call it before the digit is written. */
  function paceSample(g, i, d) {
    const timed = g.timed || (g.timed = []), first = g.lastPlace == null, nudged = g.hints !== (g.lastHints | 0);
    const dt = g.elapsed - (g.lastPlace || 0), repeat = timed.includes(i);
    if (g.values.some((v, k) => v && v !== g.solution[k])) { g.lastPlace = null; return null; }
    g.lastPlace = g.elapsed; g.lastHints = g.hints;
    if (repeat) return null;
    timed.push(i);
    if (first || nudged || dt < 0 || dt > 300) return null;
    const cand = SV.initCandidates(g.values), bit = 1 << d;
    const only = ui => SV.UNITS[ui].every(j => j === i || !(cand[j] & bit));
    const kind = only(18 + boxOf(i)) ? 'box' : (only(i / 9 | 0) || only(9 + (i % 9))) ? 'line' : cand[i] === bit ? 'cell' : 'deeper';
    return { kind, dt };
  }

  /* ---------- play log: what happened in each game, kept with the game ----------
     One line per digit placed: t seconds on the clock, i cell, d digit, ok right or wrong,
     s what was showing (p = possible digits, n = own notes), k the kind of step it was
     (b one place in a box, l one place in a line, c one digit for a cell, d needed more first, x not possible by the board),
     a how many cells a simple step could have solved at that moment, q the hardest technique the board demanded just then.
     Other events (e): u undo, r redo, x erase, h nudge, m nudge detail, c clear, n a digit swapped for a note.
     Call logPlace before the digit is written. */
  function logPlace(g, i, d) {
    const log = g.log || (g.log = []);
    if (log.length >= 800) return;
    const e = { t: g.elapsed, i, d, ok: d === g.solution[i] ? 1 : 0, s: g.auto ? 'p' : g.notes.some(Boolean) ? 'n' : '' };
    /* np: note taps since the last digit, so time spent writing notes can be told apart from time spent looking. */
    if (g.noteTaps) { e.np = g.noteTaps; g.noteTaps = 0; }
    if (!g.values.some((v, k) => v && v !== g.solution[k])) {
      const cand = SV.initCandidates(g.values), bit = 1 << d;
      const only = (ui, j, b) => SV.UNITS[ui].every(c => c === j || !(cand[c] & b));
      const single = (j, b) => only(18 + boxOf(j), j, b) || only(j / 9 | 0, j, b) || only(9 + (j % 9), j, b);
      e.k = !(cand[i] & bit) ? 'x' : only(18 + boxOf(i), i, bit) ? 'b' : (only(i / 9 | 0, i, bit) || only(9 + (i % 9), i, bit)) ? 'l' : cand[i] === bit ? 'c' : 'd';
      let open = 0;
      for (let j = 0; j < 81; j++) {
        const m = cand[j];
        if (!m) continue;
        if (!(m & (m - 1))) { open++; continue; }
        for (let x = 1; x <= 9; x++) if ((m >> x & 1) && single(j, 1 << x)) { open++; break; }
      }
      e.a = open;
      const st = SV.nextStep(g.values, cand);
      e.q = st ? TECHS.indexOf(st.tech) : -1;
    }
    log.push(e);
  }
  function logEvent(g, code) { const log = g.log || (g.log = []); if (log.length < 800) log.push({ t: g.elapsed, e: code }); }

  /* ---------- nudges: point at the next step, never write a digit ---------- */
  const TECH_TEXT = {
    /* The four steps that place a digit: [name, first stage, unit shown, last stage]. A step with no unit has no middle stage. */
    'full house': ['a last empty cell', 'A row, column or box has only one empty cell left.', 'It is in the shaded row, column or box. Only one cell is empty there.', 'The dashed cell is the last empty one in the shaded row, column or box. Work out which digit is missing.'],
    'hidden single (box)': ['one place in a box', 'One digit has only one cell it can go in, in one of the boxes.', 'It is in the shaded box. One digit has only one cell left there.', 'One digit can only go in the dashed cell. Every other empty cell in this box already has that digit in its row or column. Work out which digit.'],
    'hidden single (line)': ['one place in a line', 'One digit has only one cell it can go in, in one row or column.', 'It is in the shaded row or column. One digit has only one cell left there.', 'One digit can only go in the dashed cell. Every other empty cell on this line already has that digit in its box or crossing line. Work out which digit.'],
    'naked single': ['one possible digit', 'One cell can only hold a single digit.', '', 'Only one digit fits the dashed cell. The other eight are already in its row, column or box. Work out which is missing.'],
    'locked candidates pointing': ['pointing', 'Inside one box, a digit can only sit in one row or column. So it cannot be anywhere else in that line.'],
    'locked candidates claiming': ['claiming', 'In one row or column, a digit can only sit inside one box. So it cannot be anywhere else in that box.'],
    'naked pair': ['a pair', 'Two cells in one row, column or box can only hold the same two digits. Those digits cannot go anywhere else there.'],
    'hidden pair': ['a hidden pair', 'In one row, column or box, two digits can only go in the same two cells. Nothing else can go in those cells.'],
    'naked triple': ['a triple', 'Three cells in one row, column or box share only three digits between them.'],
    'hidden triple': ['a hidden triple', 'In one row, column or box, three digits can only go in the same three cells.'],
    'naked quad': ['a quad', 'Four cells in one row, column or box share only four digits between them.'],
    'hidden quad': ['a hidden quad', 'In one row, column or box, four digits can only go in the same four cells.'],
    'x-wing': ['an X-Wing', 'One digit has exactly two places in each of two rows (or columns), and they line up.'],
    'swordfish': ['a swordfish', 'One digit is limited to the same three columns across three rows (or the other way round).'],
    'skyscraper': ['a skyscraper', 'One digit has two places in each of two lines, and one end of each lines up.'],
    '2-string kite': ['a two-string kite', 'One digit has two places in a row and two in a column, joined through a box.'],
    'xy-wing': ['an XY-Wing', 'Three cells with two digits each, linked through one pivot cell.'],
    'xyz-wing': ['an XYZ-Wing', 'A pivot cell with three digits and two cells that each share two of them.'],
    'w-wing': ['a W-Wing', 'Two cells with the same two digits, connected by a digit that has only two places in a row, column or box.'],
    'unique rectangle type 1': ['a unique rectangle', 'Four cells in a rectangle across two boxes would leave two solutions unless one of them breaks the pattern.'],
    'simple colouring': ['colouring', 'Follow one digit through the lines where it has only two places, alternating on and off.'],
    'x-chain': ['a chain on one digit', 'A chain of either-or links for one digit. Its two ends cannot both be off.'],
    'xy-chain': ['a chain of two-digit cells', 'A chain through cells with two digits each. Its two ends rule out a digit they both see.']
  };
  function candidatesNow(g) {
    const cand = SV.initCandidates(g.values);
    /* The player's notes count only when they are a real narrowing: at least two digits, all still possible, the true one among them. */
    for (let i = 0; i < 81; i++) {
      const n = g.auto ? (g.excl[i] ? cand[i] & ~g.excl[i] : 0) : g.notes[i];
      if (!g.values[i] && n && !(n & ~cand[i]) && bits(n) >= 2 && (n >> g.solution[i] & 1)) cand[i] = n;
    }
    for (const k of g.known) if ((k % 10) !== g.solution[k / 10 | 0]) cand[k / 10 | 0] &= ~(1 << (k % 10));
    return cand;
  }
  /* Works out the next nudge and puts it on the game at its first stage. Counts as a nudge used. */
  function nudge(g) {
    if (g.done) return false;
    const wrong = [];
    for (let i = 0; i < 81; i++) if (g.values[i] && g.values[i] !== g.solution[i]) wrong.push(i);
    if (wrong.length) g.nudge = { wrong, stage: 1 };
    else {
      const step = SV.nextStep(g.values, candidatesNow(g));
      g.nudge = step ? { step, stage: 1 } : { none: true, stage: 1 };
      if (step && step.place) {
        /* Is this single visible from the digits on the board alone, or only after earlier eliminations? */
        const plain = SV.initCandidates(g.values), c = step.place[0].cell, bit = 1 << step.place[0].digit;
        const seen = step.units.length ? SV.UNITS[step.units[0]].every(j => j === c || !(plain[j] & bit)) : plain[c] === bit;
        g.nudge.later = !seen;
      }
    }
    g.hints++; g.sel = -1; g.focus = 0; logEvent(g, 'h');
    return true;
  }
  /* The "Show why" stage of a step that places a digit: names the digit and shows what rules out the other cells. */
  function why_(g, st, n, out) {
    const c = st.place[0].cell, d = st.place[0].digit, V = g.values;
    out.target = [c];
    /* One placed copy of digit e that sees cell x: row first, then column, then box. */
    const seeing = (x, e) => {
      const r = x / 9 | 0, k = x % 9, b = boxOf(x), at = f => { for (let j = 0; j < 81; j++) if (V[j] === e && j !== x && f(j)) return j; return -1; };
      let j = at(q => (q / 9 | 0) === r); if (j < 0) j = at(q => q % 9 === k); if (j < 0) j = at(q => boxOf(q) === b);
      return j;
    };
    const add = j => { if (j >= 0 && !out.blockers.includes(j)) out.blockers.push(j); };
    if (st.tech === 'full house') out.text = 'It is ' + d + ', the only digit missing from the shaded row, column or box.';
    else if (st.tech === 'naked single') {
      let missing = false;
      for (let e = 1; e <= 9; e++) if (e !== d) { const j = seeing(c, e); if (j < 0) missing = true; add(j); }
      out.text = 'It is ' + d + '. The outlined digits are ' + (missing ? 'already in its row, column or box, together with what was ruled out earlier.' : 'the other eight, already in its row, column or box.');
    } else {
      let missing = false;
      for (const j of SV.UNITS[st.units[0]]) if (j !== c && !V[j]) { out.crossed.push(j); const b = seeing(j, d); if (b < 0) missing = true; add(b); }
      const where = st.units[0] < 18 ? 'row or column' : 'box';
      out.text = 'It is ' + d + '. The outlined ' + d + 's rule out ' + (missing || n.later ? 'the other empty cells, together with what was ruled out earlier.' : 'every other empty cell in the ' + where + '.');
    }
  }
  /* What a nudge shows at its current stage: { text, more, unit, pattern, target } */
  function nudgeView(g) {
    const n = g.nudge, out = { text: '', more: '', unit: [], pattern: [], target: [], blockers: [], crossed: [] };
    if (!n) return null;
    if (n.none) { out.text = 'No next step found with the techniques this game knows.'; return out; }
    if (n.wrong) {
      out.text = n.wrong.length === 1 ? 'One digit on the board is wrong.' : n.wrong.length + ' digits on the board are wrong.';
      if (n.stage > 1) out.target = n.wrong; else out.more = 'Show where';
      return out;
    }
    const st = n.step, tx = TECH_TEXT[st.tech], last = st.units.length ? 3 : 2;
    const LATER = 'This only shows once you apply what was ruled out earlier.';
    if (st.place) out.text = tx[1] + (n.later ? ' ' + LATER : '');
    else out.text = 'Look for ' + tx[0] + '. ' + tx[1];
    if (st.place && n.stage === 2 && st.units.length) out.text = tx[2] + (n.later ? ' ' + LATER : '');
    if (n.stage >= 2 && st.units.length) for (const u of st.units) for (const c of SV.UNITS[u]) out.unit.push(c);
    const why = st.place && n.stage > last;
    if (why) { why_(g, st, n, out); return out; }
    if (n.stage >= last) {
      if (st.place) { out.target = st.place.map(p => p.cell); out.text = tx[3] + (n.later ? ' The digit only becomes the last option once what was ruled out earlier is applied.' : ''); out.more = 'Show why'; }
      else {
        out.pattern = st.cells; out.target = st.eliminate.map(e => e.cell);
        const ds = [...new Set(st.eliminate.map(e => e.digit))].sort();
        const list = ds.length > 1 ? ds.slice(0, -1).join(', ') + ' and ' + ds[ds.length - 1] : '' + ds[0];
        const name = tx[0].charAt(0).toUpperCase() + tx[0].slice(1), cells = out.target.length === 1 ? 'cell' : 'cells';
        if (st.tech.startsWith('hidden')) out.text = name + ' of ' + st.digits.join(', ') + ' in the dashed ' + cells + '. Nothing else can go there, so ' + list + ' cannot.';
        else out.text = name + ', in the outlined cells. So ' + list + ' cannot go in the dashed ' + cells + '.';
      }
    } else out.more = n.stage === 1 && st.units.length ? 'Show where' : 'Show more';
    return out;
  }
  /* The next stage of the nudge on the game. Once the cells are shown, what the step rules out is remembered. */
  function nudgeMore(g) {
    const n = g.nudge;
    if (!n) return false;
    if (n.step && n.step.place && n.stage > (n.step.units.length ? 3 : 2)) return false;
    const why = n.step && n.step.place && n.stage >= (n.step.units.length ? 3 : 2);
    n.stage++; logEvent(g, why ? 'w' : 'm');
    if (n.step && !n.step.place && n.stage >= (n.step.units.length ? 3 : 2)) for (const e of n.step.eliminate) g.known.push(e.cell * 10 + e.digit);
    return true;
  }

  /* ---------- moves ----------
     Each acts on the selected cell (g.sel) and returns a falsy value when nothing changed that needs saving. */
  /* A digit key. o.tidy = the "tidy my notes" setting. Returns null (nothing to do), { kind: 'focus' } (no cell to write
     in, so the digit is only highlighted) or { kind: 'move', pace } where pace is a paceSample() or null. */
  function enter(g, d, o) {
    if (g.done) return null;
    const i = g.sel;
    let pace = null;
    if (i < 0 || !editable(g, i)) { g.focus = g.focus === d ? 0 : d; g.sel = -1; return { kind: 'focus' }; }
    g.focus = 0; g.nudge = null;
    if (g.noteMode) {
      if (g.values[i]) {
        /* Notes mode on a cell that holds a digit: the digit comes out and the tapped digit becomes the cell's note.
           The notes the old digit took from its row, column and box come back. One undo step. */
        const changes = [snap(g, i)];
        logEvent(g, 'n');
        g.values[i] = 0; untidy(g, i, changes, new Set([i]), false);
        if (!g.auto) g.notes[i] = 1 << d;
        remember(g, changes);
      } else if (g.auto) {
        if (!(SV.initCandidates(g.values)[i] >> d & 1)) return null;
        remember(g, [snap(g, i)]); g.excl[i] ^= 1 << d;
      } else { remember(g, [snap(g, i)]); g.notes[i] ^= 1 << d; }
      g.noteTaps = (g.noteTaps | 0) + 1;
    } else {
      const changes = [snap(g, i)], seen = new Set([i]);
      if (g.values[i] === d) { g.values[i] = 0; untidy(g, i, changes, seen, true); }
      else {
        logPlace(g, i, d);
        if (d === g.solution[i]) pace = paceSample(g, i, d);
        const own = g.values[i] ? untidy(g, i, changes, seen, false) : g.notes[i];   // replacing a digit first puts back what the old one took
        g.values[i] = d; g.notes[i] = 0;
        const rec = { d, own: own || 0, cells: [] };
        /* Tidy: take this digit out of the player's notes in the same row, column and box. A setting, on by default. */
        if (o && o.tidy) for (const p of PEERS[i]) if (g.notes[p] & (1 << d)) { if (!seen.has(p)) { seen.add(p); changes.push(snap(g, p)); } g.notes[p] &= ~(1 << d); rec.cells.push(p); }
        g.tidied[i] = rec;
      }
      remember(g, changes);
    }
    return { kind: 'move', pace };
  }
  function erase(g) {
    if (g.done) return false;
    const i = g.sel;
    const small = g.auto ? g.excl[i] : g.notes[i];
    if (i < 0 || !editable(g, i) || (!g.values[i] && !small)) return false;
    const changes = [snap(g, i)];
    logEvent(g, 'x');
    g.nudge = null;
    if (g.values[i]) { g.values[i] = 0; untidy(g, i, changes, new Set([i]), true); }   // the digit goes, and the notes it took come back
    else if (g.auto) g.excl[i] = 0; else g.notes[i] = 0;
    remember(g, changes);
    return true;
  }
  function step(g, from, to) {
    if (g.done || !from.length) return false;
    const changes = from.pop(), now = changes.map(c => snap(g, c.i));
    logEvent(g, from === g.undo ? 'u' : 'r');
    for (const c of changes) if (editable(g, c.i)) { g.values[c.i] = c.v; g.notes[c.i] = c.n; g.excl[c.i] = c.x | 0; g.tidied[c.i] = c.z || null; }
    to.push(now);
    g.sel = changes[0].i; g.focus = 0; g.nudge = null;
    return true;
  }
  const undo = g => step(g, g.undo, g.redo), redo = g => step(g, g.redo, g.undo);
  /* Clears everything the player entered. It is one undo step, so Undo brings it all back. */
  function clear(g) {
    if (g.done) return false;
    const changes = [];
    for (let i = 0; i < 81; i++) if (editable(g, i) && (g.values[i] || g.notes[i] || g.excl[i])) { changes.push(snap(g, i)); g.tidied[i] = null; g.values[i] = 0; g.notes[i] = 0; g.excl[i] = 0; }
    if (!changes.length) return false;
    remember(g, changes); logEvent(g, 'c');
    g.sel = -1; g.focus = 0; g.nudge = null;
    return true;
  }

  return { UNITS, PEERS, boxOf, bits, TECHS, LEVELS, TECH_TEXT,
    search, solveWith, attempt, generate, shape, openSingles,
    validSaved, normalize, newGame, touched, progress, hasEntries, isSolved, finish,
    editable, untidy, smallDigits, candidatesNow,
    enter, erase, undo, redo, clear,
    nudge, nudgeView, nudgeMore, logPlace, logEvent, paceSample };
}
if (typeof module !== 'undefined') module.exports = makeEngine;
