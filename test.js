/* Browser checks for the Sudoku: only what a real screen can show. The rules themselves are checked in tests/unit/.
   Run: node test.js          every flow
        node test.js a d      just those flows
   Five flows. Each one gets its own server and its own clean browser profile, and none depends on another.
   Where a flow needs a game in progress it is put in storage before the page opens, in the saved-game format,
   built on a fixed puzzle (tests/helpers.js), so the same cells are tapped on every run. */
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const H = require('./tests/helpers.js');
const root = path.join(__dirname, 'pwa'), shots = path.join(__dirname, 'shots');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const results = [];
let flowName = '';
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + flowName + ': ' + name + (detail ? '  (' + detail + ')' : '')); };

function serve() {
  const server = http.createServer((req, res) => {
    let f = decodeURIComponent(req.url.split('?')[0]); if (f.endsWith('/')) f += 'index.html';
    const p = path.join(root, f);
    if (!p.startsWith(root) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': types[path.extname(p)] || 'text/plain' }); res.end(fs.readFileSync(p));
  });
  return new Promise(r => server.listen(0, () => r(server)));
}
const stop = server => new Promise(r => { server.close(r); if (server.closeAllConnections) server.closeAllConnections(); });

/* ---------- fixed games to start from ---------- */
/* The fixed easy puzzle with every empty cell filled in correctly except `leave`, entered the way a player would. */
function nearlyDone(leave) {
  const g = H.game('easy');
  for (const i of H.empties(g)) if (!leave.includes(i)) H.put(g, i, g.solution[i]);
  g.sel = -1;
  return g;
}
/* A starting digit that shares a row, column or box with the cell. A row can have no starting digits at all, so all three are searched. */
const givenSeeing = (g, i) => { const k = g.puzzle.findIndex((v, j) => v && H.sees(i, j)); if (k < 0) throw new Error('no starting digit sees cell ' + i); return k; };
const sameRow = (a, b) => (a / 9 | 0) === (b / 9 | 0);

/* ---------- what every flow gets ---------- */
async function open(browser, o, body) {
  const server = await serve(), base = `http://localhost:${server.address().port}/`;
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const T = { ctx, base, server, requests: [], errors: [], serverUp: true };
  try {
    if (o.games) await ctx.addInitScript(([list, cur]) => {            // put the saved games there once, before the page first runs
      if (localStorage.getItem('test.seeded')) return;
      localStorage.setItem('test.seeded', '1'); localStorage.setItem('sudoku.games.v1', list); localStorage.setItem('sudoku.current.v1', JSON.stringify(cur));
    }, [JSON.stringify(o.games), o.games[0].id]);
    if (o.before) await o.before(T);
    const page = T.page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    page.on('request', r => T.requests.push(r.url()));
    page.on('pageerror', e => T.errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error' && !(m.location().url || '').startsWith('https://api.github.com/')) T.errors.push(m.text()); });   // the refused-token checks make GitHub's stand-in answer 403 on purpose
    T.st = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__sudoku.state())));
    T.cell = i => page.locator(`.cell[data-i="${i}"]`);
    T.key = d => page.locator(`.key[data-d="${d}"]`);
    /* Select a cell. Tapping a cell that is already selected would deselect it, and the digit taps after it would then
       do nothing. That was the cause of every intermittent failure these checks have had, so nothing taps a cell directly. */
    T.pick = async i => { if (!Number.isInteger(i) || i < 0 || i > 80) throw new Error('pick: no such cell ' + i); if ((await T.st()).sel !== i) await T.cell(i).click(); };
    T.tap = async (i, d) => { await T.pick(i); await T.key(d).click(); };
    T.has = (sel, cls) => page.locator(sel).evaluate((e, c) => e.classList.contains(c), cls);
    T.reopen = async () => { await page.reload(); await page.waitForSelector('.cell'); };
    T.gamesKept = () => page.evaluate(() => window.__sudoku.games().map(g => g.id));
    await page.goto(base); await page.waitForSelector('.cell');
    await body(T);
  } catch (e) { check('ran to the end', false, String(e && e.message || e).split('\n')[0]); }
  check('no script errors', T.errors.length === 0, T.errors.join(' | '));
  await ctx.close();
  if (T.serverUp) await stop(server);
}

const flows = {};

/* (a) One game played through by taps. */
flows.a = { name: 'play', run: browser => open(browser, { games: [H.game('easy')] }, async T => {
  const { page, st, cell, key, pick, tap } = T;
  let s = await st();
  const free = H.empties(s), a = free[0], da = s.solution[a];
  const mate = free.find(i => i !== a && H.sees(a, i)), given = givenSeeing(s, a);
  await page.click('#notesBtn'); await tap(mate, da); s = await st();
  check('Notes mode writes a small digit in the cell, not a digit', s.values[mate] === 0 && (await cell(mate).locator('.notes i.on').allTextContents()).join() === String(da) && (await page.textContent('#notesBtn')) === 'Notes on');
  await page.click('#notesBtn'); await tap(a, da); s = await st();
  check('a digit tapped in shows in its cell, and the same note nearby is tidied away', (await cell(a).textContent()) === String(da) && s.notes[mate] === 0 && (await cell(mate).locator('.notes').count()) === 0);
  await page.click('#undoBtn'); s = await st();
  check('Undo empties the cell again and brings the note back', s.values[a] === 0 && (await cell(a).textContent()) === '' && (await cell(mate).locator('.notes i.on').count()) === 1);
  const canRedo = !(await page.isDisabled('#redoBtn'));
  await page.click('#redoBtn'); const redone = await st(), greyed = await page.isDisabled('#redoBtn');
  await page.click('#undoBtn'); s = await st();
  check('Redo puts the digit back, and is greyed out when there is nothing to redo', canRedo && redone.values[a] === da && greyed && s.values[a] === 0);
  await tap(a, s.puzzle[given]);
  check('a digit that repeats in its row, column or box is marked red, and so is the one it repeats', await T.has(`.cell[data-i="${a}"]`, 'bad') && await T.has(`.cell[data-i="${given}"]`, 'bad'));
  await page.click('#eraseBtn'); s = await st();
  check('Erase empties the cell and the red goes', s.values[a] === 0 && !(await T.has(`.cell[data-i="${given}"]`, 'bad')));
  await tap(given, s.puzzle[given] % 9 + 1); s = await st();
  check('tapping a digit on a starting digit changes nothing', s.values[given] === s.puzzle[given] && (await cell(given).textContent()) === String(s.puzzle[given]));
  const other = free.find(i => i !== a && i !== mate);
  await tap(other, s.solution[other]);
  await T.reopen(); s = await st();
  check('after closing and reopening, the digit and the note are still there', s.values[other] === s.solution[other] && (await cell(other).textContent()) === String(s.solution[other]) && (await cell(mate).locator('.notes i.on').count()) === 1);
  await page.screenshot({ path: path.join(shots, 'phone-light-midgame.png') });
  check('before the last digit, the digit keys are showing and Solved is not', await page.isVisible('#pad') && !(await page.isVisible('#result')));
  for (const i of free) if (i !== other) await tap(i, s.solution[i]);
  check('filling in the last digit shows Solved and puts the digit keys away', await page.isVisible('#result') && !(await page.isVisible('#pad')) && /^Easy in \d+:\d\d, no nudges/.test(await page.textContent('#resultLine')), await page.textContent('#resultLine'));
  await page.screenshot({ path: path.join(shots, 'phone-light-solved.png') });
  const h = JSON.parse(await page.evaluate(() => window.__sudoku.history()));
  const g = h.games.find(x => x.done), places = g ? g.log.filter(e => e.d) : [], kinds = new Set(places.map(e => e.k));
  const okShape = places.every(e => Number.isInteger(e.t) && e.i >= 0 && e.i < 81 && e.d >= 1 && e.d <= 9 && (e.ok === 0 || e.ok === 1));
  check('the finished game carries its play log: every digit tapped, the undo and the erase', !!g && places.length >= free.length && okShape && kinds.size >= 2 && g.needs && g.needs.tier === 1 && g.log.some(e => e.e === 'u') && g.log.some(e => e.e === 'x'), g ? places.length + ' digits, kinds ' + [...kinds].join('') : 'no game');
  const pace = await page.evaluate(() => JSON.parse(localStorage.getItem('sudoku.pace.v1') || '{}'));
  check('pace is recorded per kind of step, on the device', Object.values(pace).reduce((n, x) => n + x.length, 0) > 20, Object.entries(pace).map(([k, x]) => k + ' ' + x.length).join(', '));
}) };

/* (b) The list of saved games. */
flows.b = { name: 'saved games', run: browser => {
  const g1 = H.game('easy'), g2 = H.game('medium'), [c1, c2] = H.empties(g1);
  H.put(g1, c1, g1.solution[c1]); H.note(g1, c2, 5); g1.sel = -1;
  H.put(g2, H.empties(g2)[0], 1); g2.sel = -1;
  return open(browser, { games: [g1, g2] }, async T => {
    const { page, st } = T;
    const count = () => page.locator('.gameOpen').count();
    await page.click('#menuBtn');
    check('both saved games are listed, the one on screen first', (await count()) === 2 && await T.has('.gameOpen >> nth=0', 'here') && (await page.locator('.gameOpen').first().getAttribute('data-id')) === g1.id);
    await page.click('#closeBtn');
    await page.click('#notesBtn'); await page.check('#autoToggle');                    // this game's own switches
    await page.click('#menuBtn'); await page.check('#checkToggle');
    const before = await st();
    await page.click('.level[data-level="hard"]'); await page.waitForFunction(id => window.__sudoku.state().id !== id && !window.__sudoku.state().done, g1.id);
    const fresh = await st();
    check('choosing Hard starts a new Hard puzzle', fresh.level === 'hard' && (await page.textContent('#levelName')) === 'Hard' && (await page.locator('.cell.given').count()) === fresh.puzzle.filter(Boolean).length);
    const switchesOff = fresh.noteMode === false && fresh.auto === false && !(await page.isChecked('#autoToggle')) && (await page.getAttribute('#notesBtn', 'aria-pressed')) === 'false';
    await page.click('#menuBtn');
    check('a new game starts with Notes off, Possible off and Mark wrong digits off', switchesOff && !(await page.isChecked('#checkToggle')));
    check('starting a new puzzle keeps the old games', (await count()) === 3 && (await T.gamesKept()).includes(g1.id));
    await page.click(`.gameOpen[data-id="${g1.id}"]`); await page.waitForFunction(id => window.__sudoku.state().id === id, g1.id);
    const back = await st();
    check('the old game reopens as it was, with its own Notes and Possible switches', back.values.join('') === before.values.join('') && back.notes.join() === before.notes.join() && back.undo.length === before.undo.length &&
      back.noteMode === true && back.auto === true && await page.isChecked('#autoToggle') && (await T.cell(c1).textContent()) === String(g1.solution[c1]));
    await page.click('#menuBtn');
    check('the Hard puzzle nobody touched is not kept in the list', (await count()) === 2 && !(await T.gamesKept()).includes(fresh.id));
    const del = page.locator(`.gameDel[data-id="${g2.id}"]`);
    await del.dblclick();
    check('a fast double tap on Delete does not delete; the button asks instead', (await T.gamesKept()).includes(g2.id) && (await page.textContent('.gameDel.armed')) === 'Sure?');
    await page.waitForTimeout(800); await page.locator('.gameDel.armed').click();
    check('a second, deliberate tap does delete, and only that game', (await T.gamesKept()).join() === g1.id && (await count()) === 1);
    check('the game on screen has no Delete button', (await page.locator('.gameDel').count()) === 0);
    await page.click('#closeBtn');
    await page.click('#timerBtn'); await T.reopen();
    check('after closing and reopening, the deleted game is still gone and a paused game is still paused', (await T.gamesKept()).join() === g1.id && await page.isVisible('#pauseCover'));
    await page.click('#resumeBtn');
    check('Resume uncovers the board', !(await page.isVisible('#pauseCover')));
  });
} };

/* (c) Menu settings and the nudge. Starts six cells from the end of the fixed easy puzzle. */
flows.c = { name: 'menu and nudge', run: browser => {
  const e = H.empties(H.game('easy')), c1 = e[0], mate = e.find(i => i !== c1 && sameRow(i, c1));
  const leave = [c1, mate].concat(e.filter(i => i !== c1 && i !== mate).slice(0, 4)), g0 = nearlyDone(leave);
  return open(browser, { games: [g0] }, async T => {
    const { page, st, tap } = T;
    const before = await st(), d1 = before.solution[c1];
    check('nothing that gives help is on the main screen', (await page.locator('.app #hintBtn').count()) === 0 && !(await page.isVisible('#hintBtn')) && !(await page.isVisible('#nudge')) &&
      !/nudge|hint|help/i.test(await page.locator('.app').innerText()));
    check('the Possible checkbox is on the main screen, switched off', await page.isVisible('#top #autoToggle') && !(await page.isChecked('#autoToggle')));
    await page.check('#autoToggle');
    const shownOn = await page.locator('.cell .notes').count(), mid = await st();
    await page.uncheck('#autoToggle');
    const shownOff = await page.locator('.cell .notes').count(), after = await st();
    check('Possible fills every empty cell with small digits, switches off again, and is not an undo step', shownOn === leave.length && shownOff === 0 && mid.undo.length === before.undo.length && after.undo.length === before.undo.length && after.notes.join() === before.notes.join());
    await page.click('#menuBtn');
    check('opening the menu does not light up a level button', await page.evaluate(() => !document.activeElement.classList.contains('level')));
    const closeY = await page.evaluate(() => document.querySelector('#closeBtn').getBoundingClientRect().top);
    check('Close stays at the top of the menu', closeY >= 0 && closeY < 120);
    check('the menu has the six levels, Nudge me, and the version', (await page.locator('.level b').allTextContents()).join() === 'Easy,Medium,Hard,Harder,Hardest,Extreme' &&
      await page.isVisible('#hintBtn') && /^Version 20\d\d-/.test(await page.textContent('#ver')), await page.textContent('#ver'));
    check('Tidy my notes is on by default, Mark wrong digits is off', await page.isChecked('#tidyToggle') && !(await page.isChecked('#checkToggle')));
    await page.screenshot({ path: path.join(shots, 'phone-light-sheet.png') });
    await page.uncheck('#tidyToggle'); await page.click('#closeBtn');
    await page.click('#notesBtn'); await tap(mate, d1); await page.click('#notesBtn'); await tap(c1, d1);
    let s = await st();
    check('with Tidy switched off in the menu, placing a digit leaves my note alone', s.values[c1] === d1 && (s.notes[mate] >> d1 & 1) === 1);
    await T.reopen(); await page.click('#menuBtn');
    check('the Tidy setting is remembered after closing and reopening', !(await page.isChecked('#tidyToggle')));
    await page.check('#tidyToggle'); await page.click('#closeBtn');
    await page.click('#undoBtn'); await tap(c1, d1); s = await st();
    check('switched back on, the same move clears the note', s.values[c1] === d1 && s.notes[mate] === 0);

    const board0 = await st();
    await page.click('#menuBtn'); await page.click('#hintBtn');
    const texts = [await page.textContent('#nudgeText')], marked1 = await page.locator('.cell.nu, .cell.np, .cell.nt').count();
    let taps = 0;
    while (await page.isVisible('#nudgeMore') && taps < 5) { await page.click('#nudgeMore'); texts.push(await page.textContent('#nudgeText')); taps++; }
    const board1 = await st(), targets = await page.locator('.cell.nt').count(), blockers = await page.locator('.cell.nb').count();
    check('Nudge me closes the menu and first says only what kind of step to look for, with nothing marked', !(await page.isVisible('#scrim')) && marked1 === 0 && /^(One digit|One cell|A row)/.test(texts[0]) && !/\d/.test(texts[0]), texts[0]);
    check('asking for more marks cells on the grid, and never writes a digit or a note', targets >= 1 && taps >= 1 && board1.values.join('') === board0.values.join('') && board1.notes.join() === board0.notes.join(), texts[texts.length - 1]);
    check('the last tap is Show why: it names the digit, and a single that has blockers outlines them', /^It is [1-9]/.test(texts[texts.length - 1]) && (blockers >= 1 || /only digit missing/.test(texts[texts.length - 1])) && !(await page.isVisible('#nudgeMore')), texts[texts.length - 1] + ' (' + blockers + ' outlined)');
    check('with a nudge open, the grid and digit keys still fit on the screen', await page.evaluate(() => document.querySelector('#pad').getBoundingClientRect().bottom <= window.innerHeight));
    await page.click('#nudgeClose');
    check('Close puts the nudge away and takes the marks off the grid', !(await page.isVisible('#nudge')) && (await page.locator('.cell.nu, .cell.np, .cell.nt').count()) === 0);
    const x = leave[2], wrong = board0.solution[x] % 9 + 1;
    await tap(x, wrong); await page.click('#menuBtn'); await page.click('#hintBtn');
    check('with a wrong digit on the board, the nudge says a digit is wrong', /^One digit on the board is wrong/.test(await page.textContent('#nudgeText')));
    await T.pick(x); await page.click('#eraseBtn');
    check('making a move closes the nudge', !(await page.isVisible('#nudge')));

    const one = await st();
    await page.click('#menuBtn'); await page.click('#clearBtn'); const armed = await st();
    check('Clear needs a second tap', armed.values.join('') === one.values.join('') && /Tap again/.test(await page.textContent('#clearBtn')));
    await page.waitForTimeout(800); await page.click('#clearBtn'); const two = await st();
    await page.click('#undoBtn'); const three = await st();
    check('Clear empties every digit and note he entered, keeps the clock, and one Undo brings it all back', !(await page.isVisible('#scrim')) && two.values.join('') === two.puzzle.join('') && !two.notes.some(Boolean) && two.elapsed >= one.elapsed &&
      three.values.join('') === one.values.join('') && three.notes.join() === one.notes.join());
    await page.click('#menuBtn'); await page.click('#exportBtn'); await page.waitForTimeout(300);
    const label = await page.textContent('#exportBtn'), boxShown = await page.isVisible('#exportBox');
    check('Copy my play history hands over the log as text (copied, or shown to copy by hand)', /^Copied \d+ game/.test(label) || (boxShown && JSON.parse(await page.inputValue('#exportBox')).games.length > 0), label);
    await page.click('#closeBtn');
    for (const i of leave) if (three.values[i] !== three.solution[i]) await tap(i, three.solution[i]);
    check('a solve after nudges says so', await page.isVisible('#result') && /with 2 nudges/.test(await page.textContent('#resultLine')), await page.textContent('#resultLine'));
  });
} };

/* (d) Sending the play log to GitHub. api.github.com is a stand-in here; nothing leaves this machine. */
flows.d = { name: 'sending', run: browser => {
  const g0 = nearlyDone(H.empties(H.game('easy')).slice(0, 30)), calls = [];
  const answer = (route, status, body) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body || {}) });
  const before = T => T.ctx.route('https://api.github.com/**', route => {
    const rq = route.request(); calls.push({ method: rq.method(), url: rq.url(), auth: rq.headers()['authorization'], body: rq.postData() });
    return rq.method() === 'PUT' ? answer(route, 201, { content: { sha: 'sha' + calls.length } }) : answer(route, 404);
  });
  return open(browser, { games: [g0], before }, async T => {
    const { page, ctx } = T;
    const puts = () => calls.filter(c => c.method === 'PUT');
    await page.click('#menuBtn');
    const hiddenAtFirst = !(await page.isVisible('#syncBox'));
    await page.waitForTimeout(400);
    check('sending is off by default: the panel is hidden and nothing has been sent, though a game with moves is waiting', hiddenAtFirst && calls.length === 0 && g0.log.length > 10);
    for (let k = 0; k < 5; k++) await page.click('#ver');
    check('tapping the version line five times shows the panel, which says sending is off', await page.isVisible('#syncBox') && /Sending is off/.test(await page.textContent('#syncNote')) && calls.length === 0);
    await page.fill('#syncToken', 'test-token-123'); await page.click('#syncSave');
    await page.waitForFunction(() => /Last checked/.test(document.querySelector('#syncNote').textContent), null, { timeout: 8000 }).catch(() => {});
    const first = puts(), games = first.filter(c => c.url.endsWith('/' + g0.id + '.json'));
    const one = games.length ? JSON.parse(Buffer.from(JSON.parse(games[0].body).content, 'base64').toString()) : null;
    check('with a token saved, the game is written to the private repository as its own file, with its log', games.length === 1 && first.length === 2 && first.every(c => c.auth === 'Bearer test-token-123' && /\/repos\/slwagner\/claude-create-test\/contents\/plays\/d[a-z0-9]+\//.test(c.url)) &&
      !!one && one.log.length === g0.log.length && one.puzzle === g0.puzzle.join(''), first.length + ' files; ' + (await page.textContent('#syncNote')));
    check('the token box is emptied once saved', (await page.inputValue('#syncToken')) === '');
    const n1 = calls.length; await page.click('#closeBtn'); await page.click('#menuBtn'); await page.waitForTimeout(700);
    check('a game that has not changed is not sent again', calls.length === n1);
    await page.click('#closeBtn'); await page.click('#menuBtn'); await page.fill('#syncToken', 'test-token-123'); await page.click('#syncSave'); await page.waitForTimeout(900);
    check('saving the same token a second time does not upload everything again', puts().length === first.length, (puts().length - first.length) + ' extra uploads');
    await page.click('#syncOff'); const stored = await page.evaluate(() => localStorage.getItem('sudoku.sync.v1'));
    const n2 = calls.length; await page.click('#closeBtn'); await page.click('#menuBtn'); await page.waitForTimeout(500); await page.click('#closeBtn');
    check('turning it off forgets the token and stops sending', stored === null && calls.length === n2);
    check('even with sending on, the only other site contacted is api.github.com', T.requests.filter(u => !u.startsWith(T.base) && !u.startsWith('https://api.github.com/')).length === 0 && T.requests.some(u => u.startsWith('https://api.github.com/')));
    await ctx.unroute('https://api.github.com/**');
    for (const [seesRepo, want] of [[true, /Contents to "Read and write"/], [false, /Repository access/]]) {
      await ctx.route('https://api.github.com/**', route => answer(route, route.request().method() === 'PUT' ? 403 : seesRepo ? 200 : 404));
      await page.click('#menuBtn'); await page.fill('#syncToken', 'bad-token'); await page.click('#syncSave');
      await page.waitForFunction(() => /Could not send/.test(document.querySelector('#syncNote').textContent), null, { timeout: 8000 }).catch(() => {});
      const note = await page.textContent('#syncNote');
      check('a token that ' + (seesRepo ? 'can see the repository but not write' : 'cannot see the repository') + ' gets an error that names the setting to change', want.test(note), note);
      await page.click('#syncOff'); await page.click('#closeBtn'); await ctx.unroute('https://api.github.com/**');
    }
  });
} };

/* (e) First open on an iPhone 13 with nothing saved: layout, no outside requests, and reopening with no connection. */
flows.e = { name: 'phone and offline', run: browser => open(browser, {}, async T => {
  const { page, st } = T;
  const fits = () => page.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth, pad: document.querySelector('#pad').getBoundingClientRect().bottom <= window.innerHeight,
    top: document.querySelector('#top').getBoundingClientRect().top >= 0 }));
  let s = await st(), f = await fits();
  check('with nothing saved, the first open shows a new Medium puzzle', s.level === 'medium' && (await page.locator('.cell').count()) === 81 && (await page.locator('.key').count()) === 9 && (await page.locator('.cell.given').count()) === s.puzzle.filter(Boolean).length);
  check('nothing runs off the side of an iPhone screen', !f.wide);
  check('grid, tools and digits all fit on one iPhone screen without scrolling', f.pad && f.top);
  check('Tips button is visible on the main screen', await page.isVisible('#tipsBtn'));
  const vp0 = page.viewportSize();
  for (const w of [390, 320]) {
    await page.setViewportSize({ width: w, height: 844 });
    await page.click('#tipsBtn');
    const t = await page.evaluate(() => ({ wide: document.documentElement.scrollWidth > window.innerWidth, sheetWide: document.querySelector('#tipsSheet').scrollWidth > document.querySelector('#tipsSheet').clientWidth, text: document.querySelector('#tipsSheet').textContent, open: !document.querySelector('#tipsScrim').hidden }));
    if (w === 390) check('Tips opens a panel that contains See one digit everywhere', t.open && t.text.includes('See one digit everywhere'));
    check('nothing runs off the side with the Tips panel open at ' + w + ' px', !t.wide && !t.sheetWide);
    if (w === 320) { await page.keyboard.press('Escape'); check('Escape closes the Tips panel', !(await page.isVisible('#tipsScrim'))); await page.click('#tipsBtn'); }
    await page.click('#tipsClose');
    check('Close closes the Tips panel at ' + w + ' px', !(await page.isVisible('#tipsScrim')));
  }
  await page.setViewportSize(vp0);
  await page.click('#menuBtn'); await page.click('.level[data-level="hard"]'); await page.waitForFunction(() => window.__sudoku.state().level === 'hard');
  f = await fits();
  check('the same holds after starting a Hard puzzle from the menu', !f.wide && f.pad && f.top && !(await page.isVisible('#scrim')));
  const e = (await st()).puzzle.findIndex(v => !v);
  await T.tap(e, 5);
  await page.waitForTimeout(300);
  check('no ads or trackers: the page loads nothing from any other site', T.requests.length > 0 && T.requests.every(u => u.startsWith(T.base)), [...new Set(T.requests.map(u => u.replace(T.base, '/')))].join(' '));
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  const was = await st();
  await T.ctx.setOffline(true); await stop(T.server); T.serverUp = false;
  await page.reload(); await page.waitForSelector('.cell', { timeout: 5000 }).catch(() => {});
  s = await st().catch(() => null);
  check('with the network off and the server gone, the game reopens where it was', !!s && s.id === was.id && s.values[e] === 5 && (await page.locator('.cell').count()) === 81 && (await T.cell(e).textContent()) === '5');
  await page.click('#menuBtn'); await page.click('.level[data-level="easy"]');
  const made = await page.waitForFunction(() => window.__sudoku.state().level === 'easy').then(() => true, () => false);
  check('with the network off, a new puzzle can be started', made);
  await page.emulateMedia({ colorScheme: 'dark' }); await T.pick(40);
  await page.screenshot({ path: path.join(shots, 'phone-dark.png') });
}) };

(async () => {
  const want = process.argv.slice(2), keys = Object.keys(flows).filter(k => !want.length || want.includes(k));
  const browser = await chromium.launch(), t0 = Date.now();
  for (const k of keys) { flowName = flows[k].name; const t = Date.now(); await flows[k].run(browser); console.log('     (' + flowName + ': ' + ((Date.now() - t) / 1000).toFixed(1) + 's)'); }
  await browser.close();
  const failed = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
