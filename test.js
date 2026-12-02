// Acceptance checks for the Sudoku. Run: node test.js
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, 'pwa');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  (' + detail + ')' : '')); };

(async () => {
  const server = http.createServer((req, res) => {
    let f = decodeURIComponent(req.url.split('?')[0]); if (f.endsWith('/')) f += 'index.html';
    const p = path.join(root, f);
    if (!p.startsWith(root) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': types[path.extname(p)] || 'text/plain' }); res.end(fs.readFileSync(p));
  });
  await new Promise(r => server.listen(0, r));
  const base = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await ctx.newPage();
  const requests = [], errors = [];
  page.on('request', r => requests.push(r.url()));
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !(m.location().url || '').startsWith('https://api.github.com/')) errors.push(m.text()); });   // the refused-token checks make GitHub's stand-in answer 403 on purpose
  await page.goto(base);
  await page.waitForSelector('.cell');

  // 1. generator
  const gen = await page.evaluate(() => {
    const { generate, search, grade, LEVELS, TECHS } = window.__sudoku, out = {};
    for (const level of Object.keys(LEVELS)) {
      const o = out[level] = { n: 15, unique: 0, fits: 0, tiers: {}, clues: [], ms: [], hardest: {} };
      for (let k = 0; k < o.n; k++) {
        const t = performance.now(), g = generate(level); o.ms.push(Math.round(performance.now() - t));
        const s = search(g.puzzle, 2);
        if (s.count === 1 && s.solution.join('') === g.solution.join('')) o.unique++;
        if (g.fits) o.fits++;
        const gr = grade(g.puzzle); o.tiers[gr.tier] = (o.tiers[gr.tier] || 0) + 1;
        let top = ''; for (const tech of TECHS) if (gr.counts[tech]) top = tech;
        o.hardest[top] = (o.hardest[top] || 0) + 1;
        o.clues.push(g.puzzle.filter(Boolean).length);
      }
    }
    return out;
  });
  const wantTier = { easy: 1, medium: 3, hard: 3, harder: 4, hardest: 5, extreme: 6 };
  for (const [level, o] of Object.entries(gen)) {
    const cl = `${Math.min(...o.clues)}-${Math.max(...o.clues)} starting digits, slowest ${Math.max(...o.ms)}ms, hardest step ${JSON.stringify(o.hardest)}`;
    check(`${level}: 15 of 15 puzzles have exactly one solution`, o.unique === 15, cl);
    check(`${level}: all 15 need exactly the kind of step the level promises`, o.fits === 15 && o.tiers[wantTier[level]] === 15);
    check(`${level}: a puzzle is made in under 8 seconds`, Math.max(...o.ms) < 8000);
  }
  const m = gen.medium.hardest, h = gen.hard.hardest;
  check('medium never needs more than pointing; hard always needs claiming or a pair', Object.keys(m).join() === 'locked candidates pointing' && !h['locked candidates pointing']);

  // 2. play: notes, auto-clearing notes, conflict, erase, undo, save and reload, solve
  await page.reload(); await page.waitForSelector('.cell');
  const st = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__sudoku.state())));
  let s = await st();
  const empties = s.puzzle.map((v, i) => v ? -1 : i).filter(i => i >= 0);
  const cell = i => page.locator(`.cell[data-i="${i}"]`), key = d => page.locator(`.key[data-d="${d}"]`);
  /* Select a cell. Tapping a cell that is already selected would deselect it, and the digit taps after it would then
     do nothing. That was the cause of every intermittent failure this suite has had, so nothing taps a cell directly. */
  const pick = async i => { if (!Number.isInteger(i)) throw new Error('pick: no such cell ' + i); if ((await st()).sel !== i) await cell(i).click(); };
  page.setDefaultTimeout(10000);
  const a = empties[0], da = s.solution[a];
  const rowMate = empties.find(i => i !== a && (i / 9 | 0) === (a / 9 | 0));
  await page.click('#notesBtn'); await pick(rowMate); await key(da).click();
  s = await st(); check('notes mode writes a small note, not a digit', s.values[rowMate] === 0 && (s.notes[rowMate] >> da & 1) === 1);
  await page.click('#notesBtn'); await pick(a); await key(da).click();
  s = await st(); check('placing a digit clears that note from its row', s.values[a] === da && s.notes[rowMate] === 0);
  await page.click('#undoBtn'); s = await st(); check('undo brings back the cell and the cleared note', s.values[a] === 0 && (s.notes[rowMate] >> da & 1) === 1);
  /* A starting digit that shares a row, column or box with the cell. (A row can have no starting digits at all, which
     is what made this step time out once in about fifty runs when it only looked along the row.) */
  const givenInRow = s.puzzle.findIndex((v, i) => v && i !== a && ((i / 9 | 0) === (a / 9 | 0) || i % 9 === a % 9 || ((i / 27 | 0) === (a / 27 | 0) && ((i % 9) / 3 | 0) === ((a % 9) / 3 | 0))));
  await pick(a); await key(s.puzzle[givenInRow]).click();
  check('a digit that repeats in its row, column or box is marked red', await cell(a).evaluate(e => e.classList.contains('bad')) && await cell(givenInRow).evaluate(e => e.classList.contains('bad')));
  await page.click('#eraseBtn'); s = await st(); check('erase empties the cell', s.values[a] === 0);
  await pick(givenInRow); await key(9).click(); s = await st();
  check('a starting digit cannot be changed', s.values[givenInRow] === s.puzzle[givenInRow]);
  const other = empties.find(i => i !== a && i !== rowMate && s.solution[i] !== da);
  await pick(other); await key(s.solution[other]).click();
  await page.reload(); await page.waitForSelector('.cell'); s = await st();
  check('the game in progress is still there after closing and reopening', s.values[other] === s.solution[other] && (s.notes[rowMate] >> da & 1) === 1);
  { // redo, coming back to a game, and showing what's possible
    const s0 = await st(), y = empties.find(i => !s0.values[i] && i !== rowMate);
    await pick(y); await key(s0.solution[y]).click(); await page.click('#undoBtn');
    const u = await st(); await page.click('#redoBtn'); const r = await st();
    check('redo puts back what undo took away', u.values[y] === 0 && r.values[y] === s0.solution[y] && await page.isDisabled('#redoBtn'));
    await page.click('#undoBtn');
    await page.click('#menuBtn');
    const focusOk = await page.evaluate(() => !document.activeElement.classList.contains('level'));
    check('opening the menu does not light up a level button', focusOk);
    await page.click('.level[data-level="easy"]'); await page.waitForFunction(() => window.__sudoku.state().level === 'easy');
    await page.click('#menuBtn');
    const rows = await page.locator('.gameOpen').count();
    await page.locator('.gameOpen:not(.here)').first().click();
    const back = await st();
    check('starting a new puzzle keeps the old game, and it can be reopened as it was', rows === 2 && back.level === 'medium' && back.values.join('') === u.values.join('') && back.notes.join() === u.notes.join() && back.undo.length === u.undo.length);
    await page.click('#menuBtn'); const rows2 = await page.locator('.gameOpen').count(); await page.click('#closeBtn');
    check('an untouched puzzle is not kept in the list', rows2 === 1);
    const before = await st();
    const onMain = await page.isVisible('#top #autoToggle');
    await page.check('#autoToggle');
    const shownOn = await page.locator('.notes i.on').count(), mid = await st();
    await page.uncheck('#autoToggle');
    const shownOff = await page.locator('.notes i.on').count(), after = await st();
    check("showing what's possible fills every empty cell, turns off again, and is not an undo step; the checkbox is on the main screen", onMain && shownOn > 100 && shownOff === 1 && mid.undo.length === before.undo.length && after.undo.length === before.undo.length && after.notes.join() === before.notes.join());
  }
  { // tidy notes: a setting, on by default
    const s0 = await st(), free = empties.filter(i => !s0.values[i] && !s0.notes[i]);
    let c1 = -1, mate = -1;                                 // an empty cell that has another empty cell in its row or column
    for (const a of free) { const m = free.find(i => i !== a && ((i / 9 | 0) === (a / 9 | 0) || i % 9 === a % 9)); if (m !== undefined) { c1 = a; mate = m; break; } }
    const d1 = s0.solution[c1];
    await page.click('#menuBtn'); const onByDefault = await page.isChecked('#tidyToggle'); await page.uncheck('#tidyToggle'); await page.click('#closeBtn');
    await page.click('#notesBtn'); await pick(mate); await key(d1).click(); await page.click('#notesBtn');
    await pick(c1); await key(d1).click();
    const off = await st();
    check('with tidy switched off, placing a digit leaves my notes alone', onByDefault && off.values[c1] === d1 && (off.notes[mate] >> d1 & 1) === 1);
    await page.click('#undoBtn');
    await page.click('#menuBtn'); await page.check('#tidyToggle'); await page.click('#closeBtn');
    await pick(c1); await key(d1).click();
    const on = await st();
    check('with tidy switched on, the same move clears that note', on.values[c1] === d1 && on.notes[mate] === 0);
    await page.click('#undoBtn'); await page.click('#undoBtn');
  }
  { // a wrong digit that is replaced or erased gives back the notes it took
    const s0 = await st(), free = empties.filter(i => !s0.values[i] && !s0.notes[i]);
    const sees = (a, j) => a !== j && ((j / 9 | 0) === (a / 9 | 0) || j % 9 === a % 9 || ((j / 27 | 0) === (a / 27 | 0) && ((j % 9) / 3 | 0) === ((a % 9) / 3 | 0)));
    const open = a => [1, 2, 3, 4, 5, 6, 7, 8, 9].filter(d => !s0.values.some((v, j) => v === d && sees(a, j)));
    let c1 = -1, mate = -1, dA = 0, dB = 0;                      // two empty cells in one row that both still allow the same two digits
    for (const a of free) { for (const b2 of free) { if (a === b2 || (a / 9 | 0) !== (b2 / 9 | 0)) continue; const both = open(a).filter(d => open(b2).includes(d)); if (both.length >= 2) { c1 = a; mate = b2; dA = both[0]; dB = both[1]; break; } } if (c1 >= 0) break; }
    await page.click('#notesBtn');
    await pick(mate); await key(dA).click(); await key(dB).click();
    await pick(c1); await key(dA).click(); await key(dB).click();
    await page.click('#notesBtn');
    await pick(c1); await key(dA).click();
    const placed = await st();
    await key(dB).click(); const swapped = await st();
    check('replacing a digit puts back the note the first digit took from its neighbour', (placed.notes[mate] >> dA & 1) === 0 && (swapped.notes[mate] >> dA & 1) === 1 && (swapped.notes[mate] >> dB & 1) === 0 && swapped.values[c1] === dB);
    await page.click('#eraseBtn'); const erased = await st();
    check('erasing a digit puts back its neighbour\'s note and the cell\'s own notes', erased.values[c1] === 0 && (erased.notes[mate] >> dB & 1) === 1 && (erased.notes[mate] >> dA & 1) === 1 && (erased.notes[c1] >> dA & 1) === 1 && (erased.notes[c1] >> dB & 1) === 1);
    for (let k = 0; k < 3; k++) await page.click('#undoBtn');
    const undone = await st(); for (let k = 0; k < 3; k++) await page.click('#redoBtn'); const redone = await st();
    check('undo and redo still step through those moves exactly', undone.values[c1] === 0 && (undone.notes[mate] >> dA & 1) === 1 && redone.notes.join() === erased.notes.join() && redone.values.join('') === erased.values.join(''));
    for (let k = 0; k < 7; k++) await page.click('#undoBtn');
    const clean = await st();
    check('undoing all of it returns the board to where it was', clean.notes.join() === s0.notes.join() && clean.values.join('') === s0.values.join(''));
  }
  { // notes mode on a cell that holds a digit: the digit becomes a note
    const s0 = await st(), c = empties.find(i => !s0.values[i] && !s0.notes[i]);
    const sees = (a, j) => a !== j && ((j / 9 | 0) === (a / 9 | 0) || j % 9 === a % 9 || ((j / 27 | 0) === (a / 27 | 0) && ((j % 9) / 3 | 0) === ((a % 9) / 3 | 0)));
    const ok = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter(d => !s0.values.some((v, j) => v === d && sees(c, j))), d1 = ok[0], d2 = ok[1] || ok[0];
    await pick(c);
    await key(d1).click(); await page.click('#notesBtn'); await key(d2).click();
    const a1 = await st();
    check('with Notes on, tapping a digit on a filled cell swaps the digit for that note', a1.values[c] === 0 && a1.notes[c] === (1 << d2));
    await page.click('#undoBtn'); const a2 = await st();
    check('one Undo brings the digit back', a2.values[c] === d1 && a2.notes[c] === 0);
    const given = s0.puzzle.findIndex(v => v > 0); await pick(given); await key(d2).click(); const a3 = await st();
    check('a starting digit is still never changed, in Notes mode too', a3.values[given] === s0.puzzle[given]);
    await page.click('#notesBtn'); await page.click('#undoBtn');
    const a4 = await st(); if (a4.values.join('') !== s0.values.join('') || a4.notes.join() !== s0.notes.join()) console.log('NOTE: board not restored after notes-swap block');
  }
  { // a new game starts from the defaults; an old game keeps its own switches
    const idBefore = await page.evaluate(() => window.__sudoku.state().id);
    await page.click('#notesBtn'); await page.check('#autoToggle');
    await page.click('#menuBtn'); await page.check('#checkToggle');
    await page.click('.level[data-level="easy"]'); await page.waitForFunction(id => window.__sudoku.state().id !== id, idBefore);
    const fresh = await st();
    const freshOk = fresh.noteMode === false && fresh.auto === false && !(await page.isChecked('#autoToggle')) && (await page.getAttribute('#notesBtn', 'aria-pressed')) === 'false';
    await page.click('#menuBtn'); const checkOff = !(await page.isChecked('#checkToggle'));
    check('a new game starts with Notes off, Possible off and Mark wrong digits off', freshOk && checkOff);
    await page.evaluate(id => document.querySelector('.gameOpen[data-id="' + id + '"]').click(), idBefore);
    await page.waitForFunction(id => window.__sudoku.state().id === id, idBefore);
    const old = await st();
    check('going back to the earlier game brings back its own Notes and Possible switches', old.noteMode === true && old.auto === true && await page.isChecked('#autoToggle'));
    await page.click('#notesBtn'); await page.uncheck('#autoToggle');
  }
  { // the reviewer's data-loss cases
    await page.evaluate(() => { const s = window.__sudoku.state(); window.__keepId = s.id; });
    const n0 = await page.evaluate(() => window.__sudoku.games().filter(g => !g.done).length);
    await page.click('#menuBtn'); await page.click('.level[data-level="easy"]'); await page.waitForFunction(() => window.__sudoku.state().level === 'easy');
    await page.evaluate(() => { window.__sudoku.state().elapsed = 600; });       // ten minutes of looking, nothing entered
    await page.click('#menuBtn'); await page.click('.level[data-level="easy"]'); await page.waitForFunction(() => window.__sudoku.state().elapsed === 0);
    const n1 = await page.evaluate(() => window.__sudoku.games().filter(g => !g.done).length);
    check('a game with time on the clock is kept even if nothing was entered', n1 === n0 + 2);
    await page.click('#menuBtn');
    const del = page.locator('.gameDel').first(); await del.dblclick();
    const n2 = await page.evaluate(() => window.__sudoku.games().filter(g => !g.done).length);
    check('a fast double tap on Delete does not delete', n2 === n1);
    await page.waitForTimeout(800); await page.locator('.gameDel.armed').click();
    const n3 = await page.evaluate(() => window.__sudoku.games().filter(g => !g.done).length);
    check('a second, deliberate tap does delete', n3 === n1 - 1);
    const closeY = await page.evaluate(() => document.querySelector('#closeBtn').getBoundingClientRect().top);
    check('Close stays at the top of the menu', closeY >= 0 && closeY < 120);
    await page.evaluate(id => document.querySelector('.gameOpen[data-id="' + id + '"]').click(), await page.evaluate(() => window.__keepId));
    await page.waitForFunction(() => window.__sudoku.state().id === window.__keepId);
  }
  { // nudges: off the main screen, staged, and never write a digit
    const before = await st();
    const offMain = (await page.locator('#tools #hintBtn').count()) === 0 && !(await page.isVisible('#hintBtn'));
    await page.click('#menuBtn'); await page.click('#hintBtn');
    const texts = [await page.textContent('#nudgeText')];
    let marked1 = await page.locator('.cell.nu, .cell.np, .cell.nt').count(), taps = 0;
    while (await page.isVisible('#nudgeMore') && taps < 5) { await page.click('#nudgeMore'); texts.push(await page.textContent('#nudgeText')); taps++; }
    const after = await st(), targets = await page.locator('.cell.nt').count();
    check('help is not on the main screen: it is inside the menu', offMain);
    check('a nudge first says only what kind of step to look for, with nothing marked', marked1 === 0 && /^Look for /.test(texts[0]), texts[0]);
    check('asking for more marks cells on the grid, and never writes a digit or a note', targets >= 1 && taps >= 1 && after.values.join('') === before.values.join('') && after.notes.join() === before.notes.join(), texts[texts.length - 1]);
    check('with a nudge open, the grid and digit keys still fit on the screen', await page.evaluate(() => document.querySelector('#pad').getBoundingClientRect().bottom <= window.innerHeight));
    await page.click('#nudgeClose');
    // a wrong digit: the nudge says so instead of building on it
    const x = empties.find(i => !before.values[i] && i !== rowMate), wrongD = before.solution[x] % 9 + 1;
    await pick(x); await key(wrongD).click(); await page.click('#menuBtn'); await page.click('#hintBtn');
    check('with a wrong digit on the board, the nudge says a digit is wrong', /wrong/.test(await page.textContent('#nudgeText')));
    await pick(x); await page.click('#eraseBtn');
    check('making a move closes the nudge', !(await page.isVisible('#nudge')));
    await page.click('#menuBtn'); await page.click('#clearBtn'); const one = await st();
    check('Clear needs a second tap', one.values[other] === one.solution[other] && /Tap again/.test(await page.textContent('#clearBtn')));
    await page.waitForTimeout(800); await page.click('#clearBtn'); const two = await st();
    await page.click('#undoBtn'); const three = await st();
    check('Clear empties every digit and note he entered, keeps the clock, and one Undo brings it all back', two.values.join('') === two.puzzle.join('') && !two.notes.some(Boolean) && two.elapsed >= one.elapsed && three.values.join('') === one.values.join('') && three.notes.join() === one.notes.join());
    await page.click('#timerBtn'); await page.reload(); await page.waitForSelector('.cell');
    check('a paused game is still paused after reopening', await page.isVisible('#pauseCover'));
    await page.click('#resumeBtn');
  }
  await page.screenshot({ path: path.join(__dirname, 'shots', 'phone-light-midgame.png') });
  for (const i of empties) { if ((await st()).values[i] === s.solution[i]) continue; await pick(i); await key(s.solution[i]).click(); }
  check('filling in the last digit shows Solved', await page.isVisible('#result') && !(await page.isVisible('#pad')), await page.textContent('#resultLine'));
  await page.screenshot({ path: path.join(__dirname, 'shots', 'phone-light-solved.png') });
  {
    const h = JSON.parse(await page.evaluate(() => window.__sudoku.history()));
    const g = h.games.find(x => x.done && x.log.length > 20), places = g ? g.log.filter(e => e.d) : [];
    const kinds = new Set(places.map(e => e.k)), okShape = places.every(e => Number.isInteger(e.t) && e.i >= 0 && e.i < 81 && e.d >= 1 && e.d <= 9 && (e.ok === 0 || e.ok === 1));
    check('each game keeps a log of every digit placed: when, where, right or wrong, and what kind of step it was', !!g && okShape && kinds.size >= 2 && places.some(e => e.a > 0) && g.needs && g.needs.tier >= 1 && g.log.some(e => e.e === 'u') && g.log.some(e => e.e === 'h'), g ? places.length + ' digits, kinds ' + [...kinds].join('') : 'no game');
    await page.click('#againBtn'); await page.click('#exportBtn'); await page.waitForTimeout(300);
    const label = await page.textContent('#exportBtn'), boxShown = await page.isVisible('#exportBox');
    const boxText = boxShown ? await page.inputValue('#exportBox') : '';
    check('Copy my play history hands over the log as text (copied, or shown to copy by hand)', /^Copied \d+ game/.test(label) || (boxShown && JSON.parse(boxText).games.length > 0), label);
    await page.click('#closeBtn');
  }
  check('a solve after nudges says so', /with 2 nudges/.test(await page.textContent('#resultLine')));
  const pace = await page.evaluate(() => JSON.parse(localStorage.getItem('sudoku.pace.v1') || '{}'));
  check('pace is recorded per kind of step, on the device only', Object.values(pace).reduce((s, a) => s + a.length, 0) > 20, Object.entries(pace).map(([k, a]) => k + ' ' + a.length).join(', '));
  await page.click('#againBtn'); await page.screenshot({ path: path.join(__dirname, 'shots', 'phone-light-sheet.png') });
  await page.click('.level[data-level="hard"]'); await page.waitForFunction(() => window.__sudoku.state().level === 'hard' && !window.__sudoku.state().done);
  check('choosing Hard starts a new Hard puzzle', await page.textContent('#levelName') === 'Hard');
  const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  check('nothing runs off the side of an iPhone screen', !over);
  const fits = await page.evaluate(() => document.querySelector('#pad').getBoundingClientRect().bottom <= window.innerHeight);
  check('grid, tools and digits all fit on one iPhone screen without scrolling', fits);

  // 3. no ads, nothing from anywhere else
  const outside = requests.filter(u => !u.startsWith(base));
  check('no ads or trackers: the page loads nothing from any other site', outside.length === 0, [...new Set(requests.map(u => u.replace(base, '/')))].join(' '));

  // 3b. sending the play log: off unless a token is saved on this device
  {
    const calls = [];
    await ctx.route('https://api.github.com/**', async route => {
      const rq = route.request(); calls.push({ method: rq.method(), url: rq.url(), auth: rq.headers()['authorization'], body: rq.postData() });
      if (rq.method() === 'PUT') await route.fulfill({ status: 201, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ content: { sha: 'sha' + calls.length } }) });
      else await route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
    });
    await page.click('#menuBtn');
    const hiddenAtFirst = !(await page.isVisible('#syncBox'));
    for (let k = 0; k < 5; k++) await page.click('#ver');
    const shown = await page.isVisible('#syncBox');
    check('the sending panel is hidden until the version line is tapped five times, and nothing has been sent', hiddenAtFirst && shown && calls.length === 0);
    await page.fill('#syncToken', 'test-token-123'); await page.click('#syncSave');
    await page.waitForFunction(() => /Last checked/.test(document.querySelector('#syncNote').textContent), null, { timeout: 8000 }).catch(() => {});
    const puts = calls.filter(c => c.method === 'PUT'), games = puts.filter(c => /\/plays\/d[a-z0-9]+\/[a-z0-9]+\.json$/.test(c.url) && !/pace\.json$/.test(c.url));
    const one = games.length ? JSON.parse(Buffer.from(JSON.parse(games[0].body).content, 'base64').toString()) : null;
    check('with a token saved, each logged game is written to the private repository as its own file', games.length >= 1 && puts.every(c => c.auth === 'Bearer test-token-123' && c.url.includes('/repos/slwagner/claude-create-test/contents/plays/')) && !!one && Array.isArray(one.log) && one.puzzle.length === 81, puts.length + ' files; ' + (await page.textContent('#syncNote')));
    const before = calls.length; await page.click('#closeBtn'); await page.click('#menuBtn'); await page.waitForTimeout(700);
    check('a game that has not changed is not sent again', calls.length === before);
    await page.click('#closeBtn'); await page.click('#menuBtn'); await page.fill('#syncToken', 'test-token-123'); await page.click('#syncSave'); await page.waitForTimeout(900);
    check('saving the same token a second time does not upload everything again', calls.filter(c => c.method === 'PUT').length === puts.length, (calls.filter(c => c.method === 'PUT').length - puts.length) + ' extra uploads');
    await page.click('#syncOff'); const stored = await page.evaluate(() => localStorage.getItem('sudoku.sync.v1'));
    const n2 = calls.length; await page.click('#closeBtn'); await page.click('#menuBtn'); await page.waitForTimeout(500); await page.click('#closeBtn');
    check('turning it off forgets the token and stops sending', stored === null && calls.length === n2);
    const others = requests.filter(u => !u.startsWith(base) && !u.startsWith('https://api.github.com/'));
    check('even with sending on, the only other site contacted is api.github.com', others.length === 0);
    await ctx.unroute('https://api.github.com/**');
    for (const [seesRepo, want] of [[true, /Contents to "Read and write"/], [false, /Repository access/]]) {
      await ctx.route('https://api.github.com/**', route => route.request().method() === 'PUT'
        ? route.fulfill({ status: 403, headers: { 'access-control-allow-origin': '*' }, body: '{}' })
        : route.fulfill({ status: seesRepo ? 200 : 404, headers: { 'access-control-allow-origin': '*' }, body: '{}' }));
      await page.click('#menuBtn'); await page.fill('#syncToken', 'bad-token'); await page.click('#syncSave');
      await page.waitForFunction(() => /Could not send/.test(document.querySelector('#syncNote').textContent), null, { timeout: 8000 }).catch(() => {});
      const note = await page.textContent('#syncNote');
      check('a token that ' + (seesRepo ? 'can see the repository but not write' : 'cannot see the repository') + ' gets an error that names the setting to change', want.test(note), note);
      await page.click('#syncOff'); await page.click('#closeBtn'); await ctx.unroute('https://api.github.com/**');
    }
  }

  // 4. offline
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await ctx.setOffline(true); await new Promise(r => server.close(r)); server.closeAllConnections && server.closeAllConnections();
  await page.reload(); await page.waitForSelector('.cell', { timeout: 5000 }).catch(() => {});
  s = await st().catch(() => null);
  check('with the network off and the server gone, the game reopens where it was', !!s && s.level === 'hard' && (await page.locator('.cell').count()) === 81);
  await page.click('#menuBtn'); await page.click('.level[data-level="easy"]'); await page.waitForFunction(() => window.__sudoku.state().level === 'easy');
  check('with the network off, a new puzzle can be started', true);
  await page.emulateMedia({ colorScheme: 'dark' }); await cell(40).click();
  await page.screenshot({ path: path.join(__dirname, 'shots', 'phone-dark.png') });
  check('no script errors during the whole run', errors.length === 0, errors.join(' | '));
  await browser.close();
  const failed = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
