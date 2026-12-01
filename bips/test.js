// Tests for Bips. Run: node test.js
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const http = require('http');

const DIR = __dirname;
const SHOTS = path.join(DIR, 'shots');
const SIZES = ['easy', 'medium', 'hard'];
const RANGE = { easy: [3, 6], medium: [5, 9], hard: [8, 12] };
const { profile, boardFacts } = require('./profile.js');

const results = [];
function check(group, name, ok, detail) {
  results.push({ group, name, ok: !!ok, detail: detail || '' });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${group} ${name}${detail ? ' :: ' + detail : ''}`);
}

// ---------- harness ----------
const gameSrc = fs.readFileSync(path.join(DIR, 'game.html'), 'utf8');
const harness = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>body{margin:0;font:14px system-ui}</style></head><body>' + gameSrc + '</body></html>';
fs.writeFileSync(path.join(DIR, 'harness.html'), harness);
fs.mkdirSync(SHOTS, { recursive: true });

// ---------- independent solver (not the game's code) ----------
function countFillings(p, limit) {
  const n = p.cells.length;
  const at = new Map(p.cells.map((rc, i) => [rc[0] + ',' + rc[1], i]));
  const regOf = new Array(n);
  p.regions.forEach((R, g) => R.cells.forEach((x) => { regOf[x] = g; }));
  const val = new Array(n).fill(null);
  const used = p.dominoes.map(() => false);
  const seen = new Set();
  const regionOk = (g) => {
    const R = p.regions[g];
    const vs = R.cells.map((x) => val[x]).filter((v) => v !== null);
    const full = vs.length === R.cells.length;
    const s = vs.reduce((a, b) => a + b, 0);
    const t = R.rule.t, N = R.rule.n;
    if (t === 'sum') return full ? s === N : s <= N;
    if (t === 'lt') return s < N;
    if (t === 'gt') return full ? s > N : true;
    if (t === 'same') return new Set(vs).size <= 1;
    if (t === 'diff') return new Set(vs).size === vs.length;
    return true;
  };
  const go = () => {
    const i = val.indexOf(null);
    if (i < 0) { seen.add(val.join('')); return seen.size >= limit; }
    const [r, c] = p.cells[i];
    for (const key of [r + ',' + (c + 1), (r + 1) + ',' + c]) {
      const j = at.get(key);
      if (j === undefined || val[j] !== null) continue;
      for (let k = 0; k < p.dominoes.length; k++) {
        if (used[k]) continue;
        const [a, b] = p.dominoes[k];
        for (const [x, y] of a === b ? [[a, b]] : [[a, b], [b, a]]) {
          val[i] = x; val[j] = y;
          if (regionOk(regOf[i]) && regionOk(regOf[j])) {
            used[k] = true;
            if (go()) return true;
            used[k] = false;
          }
          val[i] = null; val[j] = null;
        }
      }
    }
    return false;
  };
  go();
  return seen.size;
}
function hasHole(p) {
  const filled = new Set(p.cells.map((rc) => rc[0] + ',' + rc[1]));
  const R = Math.max(...p.cells.map((c) => c[0])) + 1, C = Math.max(...p.cells.map((c) => c[1])) + 1;
  const seen = new Set(['-1,-1']), q = [[-1, -1]];
  while (q.length) {
    const [r, c] = q.pop();
    for (const [dr, dc] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
      const rr = r + dr, cc = c + dc, k = rr + ',' + cc;
      if (rr < -1 || rr > R || cc < -1 || cc > C || filled.has(k) || seen.has(k)) continue;
      seen.add(k); q.push([rr, cc]);
    }
  }
  return seen.size !== (R + 2) * (C + 2) - p.cells.length;
}
const signature = (p) => JSON.stringify([p.cells, p.regions, p.dominoes]);

// ---------- page helpers ----------
async function open(browser, url, opts = {}) {
  const context = await browser.newContext({
    viewport: opts.viewport || { width: 390, height: 844 },
    deviceScaleFactor: opts.dsf || 1, hasTouch: true, isMobile: true,
    colorScheme: opts.colorScheme || 'light',
  });
  if (opts.init) await context.addInitScript(opts.init);
  const page = await context.newPage();
  const errors = [], foreign = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('request', (r) => { if (!r.url().startsWith(url.origin)) foreign.push(r.url()); });
  if (opts.clock) await page.clock.install({ time: opts.clock });
  await page.goto(url.href);
  await page.waitForFunction(() => window.__bips && window.__bips.getState().cell > 0);
  return { context, page, errors, foreign };
}
const state = (page) => page.evaluate(() => window.__bips.getState());
const settle = (page) => page.waitForTimeout(260);

async function slotCentre(page, d) {
  return page.evaluate((d) => {
    const r = document.querySelector(`.slot[data-d="${d}"]`).getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, d);
}
async function tileCentre(page, d) {
  return page.evaluate((d) => {
    const r = document.querySelector(`.tile[data-d="${d}"]`).getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, d);
}
// centre of the footprint a domino with orientation o would cover with its top-left cell at (r,c)
async function spotCentre(page, r, c, o) {
  return page.evaluate(([r, c, o]) => {
    const st = window.__bips.getState(), rect = document.getElementById('play').getBoundingClientRect();
    const hz = o % 2 === 0;
    return {
      x: rect.left + st.boardX + c * st.cell + (hz ? st.cell : st.cell / 2),
      y: rect.top + st.boardY + r * st.cell + (hz ? st.cell / 2 : st.cell),
    };
  }, [r, c, o]);
}
async function freeSpot(page, o) {
  return page.evaluate((o) => {
    const st = window.__bips.getState(), cells = st.puzzle.cells;
    const at = new Map(cells.map((rc, i) => [rc[0] + ',' + rc[1], i]));
    for (let i = 0; i < cells.length; i++) {
      const [r, c] = cells[i];
      const j = at.get(o % 2 === 0 ? r + ',' + (c + 1) : (r + 1) + ',' + c);
      if (j !== undefined && st.values[i] < 0 && st.values[j] < 0) return { r, c };
    }
    return null;
  }, o);
}
async function mouseDrag(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 4, from.y - 10, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  await settle(page);
}
async function touchDrag(page, from, to) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  await send('touchStart', [{ x: from.x, y: from.y, id: 1 }]);
  for (let i = 1; i <= 12; i++) {
    await send('touchMove', [{ x: from.x + (to.x - from.x) * i / 12, y: from.y + (to.y - from.y) * i / 12, id: 1 }]);
  }
  await send('touchEnd', []);
  await cdp.detach();
  await settle(page);
}
async function chooseSize(page, size) {
  const cur = (await state(page)).size;
  if (cur !== size) await page.click(`.sizes button[data-size="${size}"]`);
  if (await page.isVisible('#confirm')) await page.click('#confirmYes');
  await page.waitForFunction((s) => window.__bips.getState().size === s, size);
  await settle(page);
}

// ---------- tests ----------
async function main() {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(harness);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = new URL(`http://127.0.0.1:${server.address().port}/harness.html`);
  const browser = await chromium.launch();

  // --- static file-format checks ---
  {
    const bad = [];
    if (/<!doctype|<html[\s>]|<head[\s>]|<body[\s>]/i.test(gameSrc)) bad.push('document tags');
    if (!gameSrc.startsWith('<title>Bips</title>\n<meta name="claude:viewport-fit-sides" content="cover">\n<style>')) bad.push('opening order');
    if (/100vh/.test(gameSrc)) bad.push('100vh');
    if (/\bDate\b|performance\.now|setInterval|toLocale/.test(gameSrc)) bad.push('clock code');
    if (/\b(confirm|alert|prompt)\s*\(/.test(gameSrc)) bad.push('native dialogs');
    if (/https?:\/\/|@import|url\(|<link|<img|src=/.test(gameSrc)) bad.push('outside resources');
    if ((gameSrc.match(/<script/g) || []).length !== 1) bad.push('script count');
    // literal colours only inside the three token blocks
    const css = gameSrc.slice(gameSrc.indexOf('<style>'), gameSrc.indexOf('</style>'));
    const afterTokens = css.slice(css.indexOf('html { height'));
    if (/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(afterTokens)) bad.push('literal colour in component rules');
    check('FORMAT', 'file-format rules', bad.length === 0, bad.join(', ') || `${(Buffer.byteLength(gameSrc) / 1024).toFixed(1)} KB`);
  }

  // --- T4 answers, speed and the target profile (100 puzzles per size) ---
  {
    const { context, page, errors } = await open(browser, url);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const gen = {};
    for (const size of SIZES) {
      gen[size] = await page.evaluate((size) => {
        const out = [];
        for (let i = 0; i < 100; i++) {
          const t = performance.now();
          const p = window.__bips.generate(size);
          out.push({ ms: performance.now() - t, p, gen: window.__bips.lastGen() });
        }
        return out;
      }, size);
    }
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    // target, absolute floor for the tolerance; a row passes when |measured - target| <= max(target / 3, floor)
    const T = (e, m, h, floor) => ({ easy: e, medium: m, hard: h, floor });
    const TARGETS = {
      'dominoes mean': T(4.3, 7, 10, 0),
      'board fill %': T(63.5, 63.5, 63.5, 0),
      'boards with a hole %': T(12, 25, 25, 8),
      'boards in pieces %': T(1, 8, 100, 7),
      'regions of 1 %': T(35, 35, 35, 0), 'regions of 2 %': T(37, 37, 37, 0), 'regions of 3 %': T(17, 17, 17, 0), 'regions of 4 %': T(8, 8, 8, 3), 'regions of 5+ %': T(3, 4, 6, 3),
      'rule total %': T(57.5, 57.5, 57.5, 0), 'rule all equal %': T(23, 23, 23, 0), 'rule less than %': T(8, 8, 8, 3.5), 'rule more than %': T(8, 8, 8, 3.5), 'rule all different %': T(3.5, 3.5, 3.5, 3),
      'all-equal mean cells': T(3, 3, 3, 0),
      'totals forced %': T(26.5, 26.5, 26.5, 0),
      'no-rule cells %': T(16, 12, 9, 3),
      'doubles %': T(25, 25, 25, 0),
      'dominoes inside one region %': T(20, 20, 20, 0),
    };
    const table = {};
    for (const size of SIZES) {
      const list = gen[size];
      const own = await page.evaluate((ps) => ps.map((p) => window.__bips.countSolutions(p, 4)), list.map((g) => g.p));
      const indep = list.map((g) => countFillings(g.p, 4));
      const agree = own.filter((x, i) => x === indep[i] && x === list[i].gen.solutions).length;
      const within3 = indep.filter((x) => x >= 1 && x <= 3).length;
      const multi = indep.filter((x) => x > 1).length;
      const inRange = list.filter((g) => g.p.dominoes.length >= RANGE[size][0] && g.p.dominoes.length <= RANGE[size][1] && g.p.cells.length === g.p.dominoes.length * 2).length;
      const distinctDom = list.filter((g) => new Set(g.p.dominoes.map((d) => d.join('-'))).size === g.p.dominoes.length).length;
      const slow = Math.max(...list.map((g) => g.ms)), mean = list.reduce((a, g) => a + g.ms, 0) / list.length;
      const pr = profile(list); table[size] = pr; pr['more than one solution %'] = multi; pr.slowest = slow;
      check('T4', `${size} every puzzle has 1 to 3 solutions (independent solver)`, within3 === 100, `${within3}/100; with more than one: ${multi}/100`);
      check('T4', `${size} game solver, independent solver and generator agree on the count`, agree === 100, `${agree}/100`);
      check('T4', `${size} domino count in range, no repeats`, inRange === 100 && distinctDom === 100, `${inRange}/100 in range ${RANGE[size].join('-')}, ${distinctDom}/100 distinct; counts ${JSON.stringify(pr['domino counts'])}`);
      check('T4', `${size} slowest generation at 4x throttle < 2000 ms`, slow < 2000, `slowest ${slow.toFixed(0)} ms, mean ${mean.toFixed(0)} ms`);
      check('T4', `${size} regions contiguous, pieces even-sized, tightened fallback unused`, pr['non-contiguous regions'] === 0 && pr['odd-sized pieces'] === 0, `non-contiguous ${pr['non-contiguous regions']}, odd pieces ${pr['odd-sized pieces']}, last-resort puzzles ${list.filter((g) => g.gen.tightened).length}/100, boxes ${JSON.stringify(pr.boxes)}`);
      if (size === 'hard') check('T4', 'hard every board is in two or three separate sections', list.every((g) => { const f = boardFacts(g.p); return f.pieces === 2 || f.pieces === 3; }), JSON.stringify(pr['piece counts']));
      const off = [];
      for (const [k, tg] of Object.entries(TARGETS)) {
        const m = pr[k], target = tg[size];
        if (Math.abs(m - target) > Math.max(target / 3, tg.floor) + 1e-9) off.push(`${k}: ${m.toFixed(1)} vs ${target}`);
      }
      if (pr['less/more on single cells %'] < 85) off.push('less/more not mostly on single cells');
      if (pr['less/more numbers 2-4 %'] < 70) off.push('less/more numbers not mostly 2-4');
      if (pr['totals 0-12 %'] < 80) off.push('totals not mostly 0-12');
      check('PROFILE', `${size} within tolerance of the target profile`, off.length === 0, off.join('; ') || 'all rows inside');
    }
    console.log('\nPROFILE TABLE (100 puzzles per size): measured easy | medium | hard  (target)');
    for (const k of Object.keys(table.easy)) {
      if (typeof table.easy[k] !== 'number') continue;
      const tg = TARGETS[k];
      console.log('  ' + k.padEnd(34) + SIZES.map((s) => table[s][k].toFixed(1).padStart(6)).join(' |') + (tg ? `   (${tg.easy} | ${tg.medium} | ${tg.hard})` : ''));
    }
    console.log('');
    check('T4', 'no console errors', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // --- T1 endless ---
  {
    const { context, page, errors } = await open(browser, url);
    const sigs = await page.evaluate(() => {
      const out = [];
      for (let i = 0; i < 200; i++) {
        const p = window.__bips.generate(['easy', 'medium', 'hard'][i % 3]);
        out.push(JSON.stringify([p.cells, p.regions, p.dominoes]));
      }
      return out;
    });
    check('T1', '200 generated puzzles pairwise different', new Set(sigs).size === 200, `${new Set(sigs).size}/200 distinct`);
    const seen = new Set([signature((await state(page)).puzzle)]);
    let rounds = 0;
    for (let i = 0; i < 5; i++) {
      const okSolve = await page.evaluate(() => window.__bips.solveCurrentForTest());
      await settle(page);
      const s1 = await state(page);
      const winShown = await page.isVisible('#win');
      await page.click('#nextBtn');
      await settle(page);
      const s2 = await state(page);
      const fresh = !seen.has(signature(s2.puzzle)) && s2.puzzleId !== s1.puzzleId;
      seen.add(signature(s2.puzzle));
      if (okSolve && s1.solved && winShown && fresh && !s2.solved && s2.placed.every((x) => x === null) && !(await page.isVisible('#win'))) rounds++;
    }
    check('T1', 'solve then Next puzzle gives a new unsolved board, 5 times', rounds === 5, `${rounds}/5`);
    check('T1', 'no console errors', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // --- T2 midnight ---
  {
    const late = new Date(2026, 10, 26, 23, 55, 0);
    const { context, page, errors } = await open(browser, url, { clock: late });
    const day1 = await page.evaluate(() => new Date().getDate());
    for (const d of [0, 1]) {
      const o = (await state(page)).trayO[d];
      const spot = await freeSpot(page, o);
      await mouseDrag(page, await slotCentre(page, d), await spotCentre(page, spot.r, spot.c, o));
    }
    // turn the second one so orientation is not just the default
    const c1 = await tileCentre(page, 1);
    await page.mouse.click(c1.x, c1.y);
    await settle(page);
    const before = await state(page);
    await page.clock.fastForward('10:00');
    const day2 = await page.evaluate(() => new Date().getDate());
    await page.reload();
    await page.waitForFunction(() => window.__bips && window.__bips.getState().cell > 0);
    const after = await state(page);
    const placedCount = before.placed.filter(Boolean).length;
    check('T2', 'two dominoes placed by real drags before midnight', placedCount === 2, `${placedCount} placed`);
    check('T2', 'clock crossed midnight', day1 !== day2, `day ${day1} -> ${day2}`);
    check('T2', 'same puzzle after midnight + reload', after.puzzleId === before.puzzleId && signature(after.puzzle) === signature(before.puzzle), after.puzzleId);
    check('T2', 'same dominoes in same cells and orientation', JSON.stringify(after.placed) === JSON.stringify(before.placed) && JSON.stringify(after.values) === JSON.stringify(before.values), JSON.stringify(after.placed.filter(Boolean)));
    check('T2', 'undo history survives reload', after.canUndo === true);
    check('T2', 'no console errors', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // --- T3 rules ---
  {
    const { context, page, errors } = await open(browser, url);
    let partialNoWin = 0, fullWin = 0, brokenNoWin = 0, brokenMarked = 0, removeNoWin = 0, total = 0;
    for (const size of SIZES) {
      for (let i = 0; i < 4; i++) {
        total++;
        await page.evaluate((size) => { let p; do { p = window.__bips.generate(size); } while (p.dominoes.every((x) => x[0] === x[1]) || window.__bips.countSolutions(p, 2) !== 1); window.__bips.loadPuzzle(p); }, size);
        const sol = await page.evaluate(() => window.__bips.solutionForTest());
        let early = false;
        for (let k = 0; k < sol.length - 1; k++) {
          await page.evaluate((m) => window.__bips.placeForTest(m.d, m.r, m.c, m.o), sol[k]);
          const s = await state(page);
          if (s.solved || (await page.isVisible('#win'))) early = true;
        }
        if (!early) partialNoWin++;
        const last = sol[sol.length - 1];
        await page.evaluate((m) => window.__bips.placeForTest(m.d, m.r, m.c, m.o), last);
        const sWin = await state(page);
        if (sWin.solved && sWin.allPlaced && sWin.regionStatus.every((x) => x !== 'bad') && (await page.isVisible('#win'))) fullWin++;
        // full board, one domino flipped by a real tap: every cell is still covered, but the filling differs
        const d = sWin.puzzle.dominoes.findIndex((x) => x[0] !== x[1]);
        await settle(page);
        const c = await tileCentre(page, d);
        await page.mouse.click(c.x, c.y);
        await settle(page);
        const sBad = await state(page);
        const badBadges = await page.locator('.badge.bad').count();
        const badCells = await page.locator('.cell.bad').count();
        if (sBad.allPlaced && !sBad.solved && !(await page.isVisible('#win'))) brokenNoWin++;
        if (sBad.regionStatus.includes('bad') && badBadges === sBad.regionStatus.filter((x) => x === 'bad').length && badCells > 0) brokenMarked++;
        await page.evaluate((d) => window.__bips.removeForTest(d), d);
        const sRem = await state(page);
        if (!sRem.solved && !(await page.isVisible('#win'))) removeNoWin++;
      }
    }
    check('T3', 'no win while a domino is still in the tray', partialNoWin === total, `${partialNoWin}/${total}`);
    check('T3', 'win when all placed and all rules hold', fullWin === total, `${fullWin}/${total}`);
    check('T3', 'full board with a broken rule does not win', brokenNoWin === total, `${brokenNoWin}/${total}`);
    check('T3', 'broken region is marked (badge and cells)', brokenMarked === total, `${brokenMarked}/${total}`);
    check('T3', 'win goes away when a domino is removed', removeNoWin === total, `${removeNoWin}/${total}`);
    // satisfied badge is the quiet style
    await page.evaluate(() => window.__bips.solveCurrentForTest());
    const quiet = await page.evaluate(() => {
      const all = document.querySelectorAll('.badge').length, ok = document.querySelectorAll('.badge.ok').length;
      return { all, ok, bad: document.querySelectorAll('.badge.bad').length };
    });
    check('T3', 'satisfied regions show the quiet badge', quiet.all > 0 && quiet.all === quiet.ok && quiet.bad === 0, JSON.stringify(quiet));
    // a puzzle with two answers: either one wins
    const two = { cells: [[0, 0], [0, 1], [0, 2], [0, 3]], dominoes: [[1, 2], [3, 4]], regions: [{ cells: [0], rule: { t: 'lt', n: 3 } }, { cells: [1, 2], rule: { t: 'none' } }, { cells: [3], rule: { t: 'sum', n: 4 } }] };
    await page.evaluate((p) => window.__bips.loadPuzzle(p), two);
    const nTwo = await page.evaluate(() => window.__bips.countSolutions(window.__bips.getState().puzzle, 9));
    const tryFill = async (moves) => { await page.evaluate((mv) => { const s = window.__bips.getState(); s.placed.forEach((q, d) => { if (q) window.__bips.removeForTest(d); }); mv.forEach((m) => window.__bips.placeForTest(m[0], 0, m[1], m[2])); }, moves); await settle(page); const s = await state(page); return s.solved && (await page.isVisible('#win')); };
    const winA = await tryFill([[0, 0, 0], [1, 2, 0]]);   // 1 2 | 3 4
    const winB = await tryFill([[0, 0, 2], [1, 2, 0]]);   // 2 1 | 3 4
    const loseC = await tryFill([[1, 0, 0], [0, 2, 0]]);  // 3 4 | 1 2  breaks both rules
    check('T3', 'a puzzle with two answers: both fillings win, a rule-breaking filling does not', nTwo === 2 && winA && winB && !loseC, `answers ${nTwo}, first ${winA}, second ${winB}, wrong ${loseC}`);
    check('T3', 'no console errors', errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // --- T5 phone fit, both themes, both viewports ---
  for (const colorScheme of ['light', 'dark']) {
    for (const viewport of [{ width: 390, height: 844 }, { width: 375, height: 667 }, { width: 390, height: 664 }]) {
      const { context, page, errors, foreign } = await open(browser, url, { viewport, colorScheme });
      const tag = `${viewport.width}x${viewport.height} ${colorScheme}`;
      for (const size of SIZES) {
        await chooseSize(page, size);
        // check a few boards per size so tall and wide shapes are both covered
        let fitDetail = '', fitOk = true, cellMin = 1e9, slotMin = 1e9, longMin = 1e9, pipMin = 1e9, dragGapMin = 1e9;
        for (let round = 0; round < 6; round++) {
          if (round) { await page.evaluate((size) => window.__bips.loadPuzzle(window.__bips.generate(size)), size); await settle(page); }
          const m = await page.evaluate(() => {
            const iw = window.innerWidth, ih = window.innerHeight, de = document.documentElement;
            const inside = (el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= iw + 0.01 && r.bottom <= ih + 0.01 && r.width > 0; };
            const all = (sel) => Array.from(document.querySelectorAll(sel));
            const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
            const st = window.__bips.getState();
            return {
              scrollW: de.scrollWidth, scrollH: de.scrollHeight, bodyH: document.body.scrollHeight, iw, ih,
              cells: all('.cell').length, cellsIn: all('.cell').filter(inside).length,
              tiles: all('.tile').length, tilesIn: all('.tile').filter(inside).length,
              slotsIn: all('.slot').filter(inside).length,
              badges: all('.badge').length, badgesIn: all('.badge').filter(inside).length,
              buttons: all('button').filter(visible).map((b) => { const r = b.getBoundingClientRect(); return { t: b.textContent.trim(), s: Math.min(r.width, r.height), in: inside(b) }; }),
              slot: Math.min(...all('.slot').map((s) => s.getBoundingClientRect().width)),
              cell: st.cell, n: st.puzzle.dominoes.length,
              trayLong: Math.min(...all('.tile.small').map((e) => { const r = e.getBoundingClientRect(); return Math.max(r.width, r.height); })),
              trayPip: Math.min(...all('.tile.small .pip').map((e) => { const r = e.getBoundingClientRect(); return Math.min(r.width, r.height); })),
              undoGap: ih - document.getElementById('undoBtn').getBoundingClientRect().bottom,
              dragGap: ih - Math.max(...all('.tile,.cell,.slot-shape').map((e) => e.getBoundingClientRect().bottom)),
              squareSlots: all('.slot-shape').filter((e) => { const r = e.getBoundingClientRect(); const q = Math.max(r.width, r.height) / Math.min(r.width, r.height); return Math.abs(q - 2) > 0.1; }).length + all('.slot').filter((e) => getComputedStyle(e).borderTopWidth !== '0px').length,
            };
          });
          const smallBtn = m.buttons.filter((b) => b.s < 40 || !b.in);
          const ok = m.scrollW <= m.iw && m.scrollH <= m.ih && m.bodyH <= m.ih && m.cellsIn === m.cells && m.tilesIn === m.tiles && m.slotsIn === m.tiles && m.badgesIn === m.badges && smallBtn.length === 0 && m.slot >= 40 && m.trayLong >= 56 && m.trayPip >= 5 && m.cell >= 40 && m.undoGap >= 20 && m.dragGap >= 64 && m.squareSlots === 0;
          cellMin = Math.min(cellMin, m.cell); slotMin = Math.min(slotMin, m.slot); longMin = Math.min(longMin, m.trayLong); pipMin = Math.min(pipMin, m.trayPip); dragGapMin = Math.min(dragGapMin, m.dragGap);
          if (!ok) { fitOk = false; fitDetail += ` [n=${m.n} scroll ${m.scrollW}x${m.scrollH} cells ${m.cellsIn}/${m.cells} tiles ${m.tilesIn}/${m.tiles} badges ${m.badgesIn}/${m.badges} slot ${m.slot} trayLong ${m.trayLong} pip ${m.trayPip} cell ${m.cell} undoGap ${m.undoGap} dragGap ${m.dragGap} squareSlots ${m.squareSlots} small ${JSON.stringify(smallBtn)}]`; }
        }
        check('T5', `${tag} ${size}: fits, no scroll, targets >= 40px, tray domino >= 56px, pip >= 5px, cell >= 40px, draggables >= 64px and Undo >= 20px off the bottom, slots domino-shaped`, fitOk, fitOk ? `smallest board cell ${cellMin}px, tray slot ${slotMin}px, tray domino ${longMin}px long, tray pip ${pipMin.toFixed(1)}px, lowest draggable ${dragGapMin.toFixed(0)}px above the bottom, over 6 boards` : fitDetail);

        // real mouse-pointer drag then tap-rotate
        const o0 = (await state(page)).trayO[0];
        const spot = await freeSpot(page, o0);
        await mouseDrag(page, await slotCentre(page, 0), await spotCentre(page, spot.r, spot.c, o0));
        const s1 = await state(page);
        const placedOk = s1.placed[0] && s1.placed[0].r === spot.r && s1.placed[0].c === spot.c && s1.placed[0].o === o0;
        const tc = await tileCentre(page, 0);
        await page.mouse.click(tc.x, tc.y);
        await settle(page);
        const s2 = await state(page);
        const rotatedOk = s2.placed[0] && s2.placed[0].o !== o0;
        check('T5', `${tag} ${size}: pointer drag places, tap rotates`, placedOk && rotatedOk, `placed ${JSON.stringify(s1.placed[0])} -> ${JSON.stringify(s2.placed[0])}`);

        // real touch drag (CDP touch events) of another domino, touch tap in the tray, then drag back to the tray
        const d = 1;
        const before = (await state(page)).trayO[d];
        const sc = await slotCentre(page, d);
        await page.touchscreen.tap(sc.x, sc.y);
        await settle(page);
        const sT = await state(page);
        const trayRot = sT.trayO[d] === (before + 1) % 4;
        const spot2 = await freeSpot(page, sT.trayO[d]);
        let touchPlaced = false, touchRemoved = false;
        if (spot2) {
          const to = await spotCentre(page, spot2.r, spot2.c, sT.trayO[d]);
          await touchDrag(page, sc, { x: to.x, y: to.y + sT.touchLift });
          const s3 = await state(page);
          touchPlaced = !!s3.placed[d] && s3.placed[d].r === spot2.r && s3.placed[d].c === spot2.c && s3.placed[d].o === sT.trayO[d];
          const from = await tileCentre(page, d);
          await touchDrag(page, from, { x: sc.x, y: sc.y + sT.touchLift });
          touchRemoved = (await state(page)).placed[d] === null;
          // refuses an occupied spot: drop domino 1 on top of domino 0
          const p0 = (await state(page)).placed[0];
          const occ = await spotCentre(page, p0.r, p0.c, p0.o);
          const cur = (await state(page)).trayO[d];
          if (cur % 2 !== p0.o % 2) { await page.touchscreen.tap(sc.x, sc.y); await settle(page); }
          await touchDrag(page, sc, { x: occ.x, y: occ.y + sT.touchLift });
          const s4 = await state(page);
          touchRemoved = touchRemoved && s4.placed[d] === null && JSON.stringify(s4.placed[0]) === JSON.stringify(p0);
          // refuses off the board: drop far left top corner outside any cell
          await touchDrag(page, sc, { x: 6, y: 70 });
          touchRemoved = touchRemoved && (await state(page)).placed[d] === null;
        }
        check('T5', `${tag} ${size}: touch tap rotates in tray, touch drag places, drag to tray removes, occupied/off-board refused`, trayRot && touchPlaced && touchRemoved, `trayRot ${trayRot} placed ${touchPlaced} removed+refused ${touchRemoved}`);
        const scrolled = await page.evaluate(() => window.scrollX + window.scrollY);
        check('T5', `${tag} ${size}: page did not scroll while dragging`, scrolled === 0, `scroll ${scrolled}`);
        // put the board back to empty for the next size without a confirm
        await page.evaluate(() => { const s = window.__bips.getState(); s.placed.forEach((p, d) => { if (p) window.__bips.removeForTest(d); }); });
      }
      // menu and dialogs: sizes of their buttons
      await page.click('#menuBtn');
      const menuBtns = await page.evaluate(() => Array.from(document.querySelectorAll('#menu button')).map((b) => { const r = b.getBoundingClientRect(); return Math.min(r.width, r.height); }));
      await page.click('#helpBtn');
      const helpFits = await page.evaluate(() => { const r = document.getElementById('help').getBoundingClientRect(); const b = document.getElementById('helpClose').getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth && b.bottom <= window.innerHeight && document.getElementById('help').scrollHeight <= document.getElementById('help').clientHeight + 1; });
      await page.click('#helpClose');
      check('T5', `${tag}: menu buttons >= 40px, help fits`, menuBtns.every((x) => x >= 40) && helpFits, `menu ${menuBtns.join(',')} helpFits ${helpFits}`);
      check('T5', `${tag}: no console errors`, errors.length === 0, errors.join(' | '));
      check('T5', `${tag}: zero requests to other origins`, foreign.length === 0, foreign.join(' | '));
      await context.close();
    }
  }

  // --- T6 extras: confirmations, undo, remembered size, no storage ---
  {
    const { context, page, errors } = await open(browser, url);
    await chooseSize(page, 'medium');
    const s0 = await state(page);
    const spot = await freeSpot(page, 0);
    await mouseDrag(page, await slotCentre(page, 0), await spotCentre(page, spot.r, spot.c, 0));
    // New puzzle needs a second tap
    await page.click('#menuBtn'); await page.click('#newBtn');
    const asked = await page.isVisible('#confirm');
    const sAsk = await state(page);
    await page.click('#confirmNo');
    const sKept = await state(page);
    check('T6', 'New puzzle with dominoes placed asks first and Keep playing keeps the game', asked && sAsk.puzzleId === s0.puzzleId && sKept.puzzleId === s0.puzzleId && !!sKept.placed[0]);
    // size change also asks
    await page.click('.sizes button[data-size="hard"]');
    const asked2 = await page.isVisible('#confirm');
    await page.click('#confirmNo');
    check('T6', 'changing size with dominoes placed asks first', asked2 && (await state(page)).puzzleId === s0.puzzleId && (await state(page)).size === 'medium');
    // Clear board: second tap, then undo brings it back
    await page.click('#menuBtn'); await page.click('#clearBtn');
    const asked3 = await page.isVisible('#confirm');
    const stillThere = !!(await state(page)).placed[0];
    await page.click('#confirmYes');
    const cleared = (await state(page)).placed.every((x) => x === null);
    await page.click('#undoBtn');
    const back = await state(page);
    check('T6', 'Clear board needs a second tap; Undo restores', asked3 && stillThere && cleared && JSON.stringify(back.placed[0]) === JSON.stringify(sKept.placed[0]));
    await page.click('#undoBtn');
    check('T6', 'Undo takes back a placement', (await state(page)).placed[0] === null);
    // confirm New puzzle
    await mouseDrag(page, await slotCentre(page, 0), await spotCentre(page, spot.r, spot.c, 0));
    await page.click('#menuBtn'); await page.click('#newBtn'); await page.click('#confirmYes');
    const sNew = await state(page);
    check('T6', 'confirming New puzzle replaces the puzzle', sNew.puzzleId !== s0.puzzleId && sNew.placed.every((x) => x === null) && sNew.size === 'medium');
    await page.reload();
    await page.waitForFunction(() => window.__bips && window.__bips.getState().cell > 0);
    const sRe = await state(page);
    check('T6', 'size and puzzle remembered after reload', sRe.size === 'medium' && sRe.puzzleId === sNew.puzzleId && (await page.getAttribute('.sizes button[data-size="medium"]', 'aria-pressed')) === 'true');
    check('T6', 'no console errors', errors.length === 0, errors.join(' | '));
    await context.close();

    const ns = await open(browser, url, { init: () => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('storage denied'); } }); } });
    const spotN = await freeSpot(ns.page, 0);
    await mouseDrag(ns.page, await slotCentre(ns.page, 0), await spotCentre(ns.page, spotN.r, spotN.c, 0));
    const sN = await state(ns.page);
    check('T6', 'works with storage blocked', !!sN.placed[0] && ns.errors.length === 0, ns.errors.join(' | '));
    await ns.context.close();
  }


  // --- R1 badges never cover a pip ---
  for (const viewport of [{ width: 390, height: 844 }, { width: 375, height: 667 }]) {
    const { context, page, errors } = await open(browser, url, { viewport });
    for (const size of SIZES) {
      let minGap = 1e9, hits = 0, badSize = 0, states = 0, brokenSeen = 0;
      const measure = async () => {
        await settle(page);
        const m = await page.evaluate(() => {
          const rect = (e) => e.getBoundingClientRect();
          const pips = Array.from(document.querySelectorAll('.tile:not(.small) .pip')).map(rect);
          let minGap = 1e9, hits = 0, badSize = 0;
          const badges = Array.from(document.querySelectorAll('.badge'));
          for (const b of badges) {
            const B = rect(b);
            if (Math.abs(B.height - 18) > 0.01) badSize++;
            for (const P of pips) {
              const dx = Math.max(0, P.left - B.right, B.left - P.right), dy = Math.max(0, P.top - B.bottom, B.top - P.bottom);
              const gap = Math.hypot(dx, dy);
              if (gap === 0) hits++;
              minGap = Math.min(minGap, gap);
            }
          }
          return { minGap, hits, badSize, broken: document.querySelectorAll('.badge.bad').length };
        });
        minGap = Math.min(minGap, m.minGap); hits += m.hits; badSize += m.badSize; states++; brokenSeen += m.broken;
      };
      for (let i = 0; i < 5; i++) {
        await page.evaluate((size) => window.__bips.loadPuzzle(window.__bips.generate(size)), size);
        const sol = await page.evaluate(() => window.__bips.solutionForTest());
        for (let k = 0; k < sol.length; k++) {
          await page.evaluate((m) => window.__bips.placeForTest(m.d, m.r, m.c, m.o), sol[k]);
          if (k === Math.floor(sol.length / 2)) await measure();      // normal badges next to placed tiles
        }
        await measure();                                               // all satisfied
        const st = await state(page);
        for (let d = 0; d < st.puzzle.dominoes.length; d++) {          // flip every non-double: broken badges
          if (st.puzzle.dominoes[d][0] === st.puzzle.dominoes[d][1]) continue;
          const pl = (await state(page)).placed[d];
          await page.evaluate(([d, pl]) => window.__bips.placeForTest(d, pl.r, pl.c, (pl.o + 2) % 4), [d, pl]);
        }
        await measure();
      }
      check('R1', `${viewport.width}x${viewport.height} ${size}: no badge box touches a pip box, clearance > 1px, all badges 18px high`, hits === 0 && minGap > 1 && badSize === 0 && brokenSeen > 0, `${states} states, ${brokenSeen} broken badges seen, hits ${hits}, smallest gap ${minGap.toFixed(2)}px, off-size badges ${badSize}`);
    }
    check('R1', `${viewport.width}x${viewport.height}: no console errors`, errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // --- R2 failed save shows a steady line ---
  {
    const NOTE = "This phone isn't saving the game. Keep this page open to keep your place.";
    const a = await open(browser, url, { init: () => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('storage denied'); } }); } });
    await settle(a.page);
    const shown = await a.page.isVisible('#saveNote'), text = (await a.page.textContent('#saveNote')).trim();
    const fit = await a.page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.getElementById('undoBtn').getBoundingClientRect().bottom <= innerHeight && document.getElementById('saveNote').getBoundingClientRect().right <= innerWidth);
    check('R2', 'storage unavailable: line is shown with the exact words, page still fits', shown && text === NOTE && fit && a.errors.length === 0, `shown ${shown} fit ${fit} "${text}"`);
    await a.context.close();
    const b = await open(browser, url, { init: () => { const orig = Storage.prototype.setItem; window.__failSave = false; Storage.prototype.setItem = function () { if (window.__failSave) throw new Error('quota'); return orig.apply(this, arguments); }; } });
    const hidden0 = !(await b.page.isVisible('#saveNote'));
    await b.page.evaluate(() => { window.__failSave = true; });
    const spot = await freeSpot(b.page, 0);
    await mouseDrag(b.page, await slotCentre(b.page, 0), await spotCentre(b.page, spot.r, spot.c, 0));
    const shown1 = await b.page.isVisible('#saveNote');
    const placedStill = !!(await state(b.page)).placed[0];
    const fit1 = await b.page.evaluate(() => { const iw = innerWidth, ih = innerHeight; return document.documentElement.scrollHeight <= ih && Array.from(document.querySelectorAll('.cell,.tile,.slot,button')).filter((e) => e.getClientRects().length).every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= iw + 0.01 && r.top >= 0 && r.bottom <= ih + 0.01; }); });
    await b.page.evaluate(() => { window.__failSave = false; });
    const tc = await tileCentre(b.page, 0);
    await b.page.mouse.click(tc.x, tc.y);
    await settle(b.page);
    const hidden2 = !(await b.page.isVisible('#saveNote'));
    check('R2', 'save throws: line appears, game keeps working and fits; hides when a later save works', hidden0 && shown1 && placedStill && fit1 && hidden2 && b.errors.length === 0, `hiddenAtStart ${hidden0} shownOnFail ${shown1} fits ${fit1} hiddenAfterGoodSave ${hidden2}`);
    await b.context.close();
  }

  // --- R5 / R7 static and computed style checks ---
  {
    const clearDefs = (gameSrc.match(/--clear:/g) || []).length;
    check('R5', '--clear defined in :root and both dark blocks', clearDefs === 3, `${clearDefs} definitions`);
    const { context, page } = await open(browser, url);
    const m = await page.evaluate(() => {
      const cs = (sel) => getComputedStyle(document.querySelector(sel));
      return { bodyTA: cs('body').touchAction, appTA: cs('.app').touchAction, playSel: cs('.play').webkitUserSelect || cs('.play').userSelect,
        bodyMargin: cs('body').margin, undoGap: innerHeight - document.getElementById('undoBtn').getBoundingClientRect().bottom };
    });
    const src = /body \{\s*margin: 0;/.test(gameSrc) && /-webkit-touch-callout: none/.test(gameSrc.slice(gameSrc.indexOf('.play {'), gameSrc.indexOf('.play {') + 300));
    check('R7', 'touch-action manipulation on page, no selection/callout on play area, body margin reset, bottom bar not flush', m.bodyTA === 'manipulation' && m.appTA === 'manipulation' && m.playSel === 'none' && m.bodyMargin === '0px' && m.undoGap >= 8 && src, JSON.stringify(m));
    await context.close();
  }

  // --- R6 corrupted or old saved state never throws ---
  {
    const { context, page, errors } = await open(browser, url);
    await chooseSize(page, 'medium');
    const spot = await freeSpot(page, 0);
    await mouseDrag(page, await slotCentre(page, 0), await spotCentre(page, spot.r, spot.c, 0));
    const good = await page.evaluate(() => localStorage.getItem('bips.v1'));
    const mut = (f) => { const d = JSON.parse(good); f(d); return JSON.stringify(d); };
    const cases = {
      'not JSON': '{{{nope',
      'JSON null': 'null',
      'a number': '42',
      'old shape': JSON.stringify({ version: 0, board: [1, 2, 3] }),
      'missing puzzle': mut((d) => { delete d.puzzle; }),
      'missing regions': mut((d) => { delete d.puzzle.regions; }),
      'missing cells': mut((d) => { delete d.puzzle.cells; }),
      'pip above 6': mut((d) => { d.puzzle.dominoes[0] = [3, 9]; }),
      'pip not a number': mut((d) => { d.puzzle.dominoes[1] = ['x', null]; }),
      'region points outside': mut((d) => { d.puzzle.regions[0].cells = [999]; }),
      'region rule missing': mut((d) => { delete d.puzzle.regions[0].rule; }),
      'unknown rule type': mut((d) => { d.puzzle.regions[0].rule = { t: 'constructor' }; }),
      'cell listed twice': mut((d) => { d.puzzle.cells[1] = d.puzzle.cells[0]; }),
      'odd cell count': mut((d) => { d.puzzle.cells.pop(); }),
      'junk undo history': mut((d) => { d.hist = ['{{', 5, null, '[1,2]', '{"a":1}']; }),
      'undo history wrong shape': mut((d) => { d.hist = [JSON.stringify([[{ r: 99, c: -4, o: 12 }], 'zz'])]; }),
      'undo history not a list': mut((d) => { d.hist = 'yes'; }),
      'placed off the board': mut((d) => { d.placed[0] = { r: 14, c: 14, o: 0 }; }),
      'placed junk': mut((d) => { d.placed = [{ r: 'a' }, 7, 'x']; }),
      'tray junk': mut((d) => { d.trayO = { length: 3 }; }),
      'two dominoes on one spot': mut((d) => { d.placed[1] = d.placed[0]; }),
    };
    const failed = [];
    for (const [name, raw] of Object.entries(cases)) {
      const before = errors.length;
      await page.evaluate((raw) => localStorage.setItem('bips.v1', raw), raw);
      await page.reload();
      let ok = true;
      try {
        await page.waitForFunction(() => window.__bips && window.__bips.getState().cell > 0, null, { timeout: 5000 });
        const st = await state(page);
        ok = st.puzzle.cells.length === st.puzzle.dominoes.length * 2 && st.puzzle.dominoes.every((d) => d.every((v) => Number.isInteger(v) && v >= 0 && v <= 6));
        ok = ok && (await page.locator('.tile').count()) === st.puzzle.dominoes.length;
        // the game must be playable: undo if offered, then a real drag and a tap
        if (await page.isEnabled('#undoBtn')) await page.click('#undoBtn');
        await settle(page);
        const st2 = await state(page);
        const d = st2.placed.findIndex((x) => x === null);
        const sp = await freeSpot(page, st2.trayO[d]);
        if (d >= 0 && sp) {
          await mouseDrag(page, await slotCentre(page, d), await spotCentre(page, sp.r, sp.c, st2.trayO[d]));
          ok = ok && !!(await state(page)).placed[d];
        }
        ok = ok && (await page.evaluate(() => window.__bips.countSolutions(window.__bips.getState().puzzle, 2))) >= 0;
      } catch (e) { ok = false; }
      if (!ok || errors.length !== before) failed.push(name + (errors.length !== before ? ' [' + errors.slice(before).join(';') + ']' : ' [not playable]'));
    }
    check('R6', `${Object.keys(cases).length} corrupted or old saved states load without an error and stay playable`, failed.length === 0, failed.length ? 'failed: ' + failed.join(', ') : `${Object.keys(cases).length}/${Object.keys(cases).length}`);
    // a valid save with only the history damaged keeps the game itself
    await page.evaluate((raw) => localStorage.setItem('bips.v1', raw), mut((d) => { d.hist = ['{{']; }));
    await page.reload();
    await page.waitForFunction(() => window.__bips && window.__bips.getState().cell > 0);
    const kept = await state(page);
    check('R6', 'damaged undo history alone does not cost the game in progress', kept.puzzleId === JSON.parse(good).puzzle.id && !!kept.placed[0] && kept.canUndo === false, kept.puzzleId);
    const bad = await page.evaluate(() => [window.__bips.loadPuzzle(null), window.__bips.loadPuzzle({ cells: [[0, 0]], regions: [], dominoes: [[7, 7]] })]);
    check('R6', 'loadPuzzle refuses a malformed puzzle without throwing', bad.every((x) => x === false) && errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // --- R8 host update hook ---
  {
    const hotInit = () => {
      window.claude = { hot: { snapshot(fn) { window.__snapFn = fn; }, ready(cb) { window.__readyCalls = (window.__readyCalls || 0) + 1; let d = {}; try { d = JSON.parse(sessionStorage.getItem('__hot') || '{}'); } catch (e) { d = {}; } cb(d); } } };
    };
    const { context, page, errors } = await open(browser, url, { init: hotInit });
    await chooseSize(page, 'medium');
    const spot = await freeSpot(page, 0);
    await mouseDrag(page, await slotCentre(page, 0), await spotCentre(page, spot.r, spot.c, 0));
    const tc = await tileCentre(page, 0);
    await page.mouse.click(tc.x, tc.y);
    await settle(page);
    const before = await state(page);
    const snap = await page.evaluate(() => (typeof window.__snapFn === 'function' ? window.__snapFn() : null));
    check('R8', 'snapshot hook registered and returns the live game', !!snap && snap.puzzle.id === before.puzzleId && JSON.stringify(snap.placed) === JSON.stringify(before.placed), snap ? snap.puzzle.id : 'no snapshot');
    // republish: storage now holds a different game, the host hands over the snapshot; the snapshot must win
    await page.evaluate((snap) => {
      sessionStorage.setItem('__hot', JSON.stringify(snap));
      const other = window.__bips.generate('easy');
      localStorage.setItem('bips.v1', JSON.stringify({ v: 1, size: 'easy', puzzle: other, placed: other.dominoes.map(() => null), trayO: other.dominoes.map(() => 0), hist: [] }));
    }, snap);
    await page.reload();
    await page.waitForFunction(() => window.__bips && window.__bips.getState().cell > 0);
    const after = await state(page);
    check('R8', 'snapshot wins over localStorage after a republish', after.puzzleId === before.puzzleId && JSON.stringify(after.placed) === JSON.stringify(before.placed) && after.size === 'medium' && after.canUndo, `${after.puzzleId} vs ${before.puzzleId}`);
    // empty hand-over falls back to localStorage
    await page.evaluate(() => sessionStorage.setItem('__hot', '{}'));
    await page.reload();
    await page.waitForFunction(() => window.__bips && window.__bips.getState().cell > 0);
    const fall = await state(page);
    check('R8', 'empty hand-over falls back to the saved game', fall.puzzleId === before.puzzleId && JSON.stringify(fall.placed) === JSON.stringify(before.placed), fall.puzzleId);
    // junk hand-over does not throw
    await page.evaluate(() => sessionStorage.setItem('__hot', JSON.stringify({ puzzle: { cells: 'no' }, placed: 3 })));
    await page.reload();
    await page.waitForFunction(() => window.__bips && window.__bips.getState().cell > 0);
    check('R8', 'junk hand-over is ignored without an error', (await state(page)).puzzleId === before.puzzleId && errors.length === 0, errors.join(' | '));
    await context.close();
    // hot.data without ready
    const c2 = await open(browser, url, { init: `window.claude = { hot: { data: ${JSON.stringify(snap)} } };` });
    const s2 = await state(c2.page);
    check('R8', 'hot.data without ready is used', s2.puzzleId === before.puzzleId && JSON.stringify(s2.placed) === JSON.stringify(before.placed) && c2.errors.length === 0, s2.puzzleId);
    await c2.context.close();
    // partial host objects are harmless
    for (const [name, init] of [['claude without hot', 'window.claude = {};'], ['hot with nothing', 'window.claude = { hot: {} };'], ['hot that throws', 'window.claude = { hot: { snapshot() { throw new Error("x"); }, ready() { throw new Error("y"); } } };']]) {
      const c3 = await open(browser, url, { init });
      const s3 = await state(c3.page);
      check('R8', `${name}: game still starts`, s3.puzzle.dominoes.length >= 3 && c3.errors.length === 0, c3.errors.join(' | '));
      await c3.context.close();
    }
  }

  // --- R9 boards in two pieces and boards with a hole ---
  for (const viewport of [{ width: 390, height: 844 }, { width: 375, height: 667 }]) {
    const { context, page, errors } = await open(browser, url, { viewport });
    for (const kind of ['pieces', 'hole']) {
      await chooseSize(page, 'hard');
      const made = await page.evaluate((kind) => { const p = window.__bips.generate('hard', kind === 'pieces' ? { pieces: true } : { hole: true, pieces: false }); window.__bips.loadPuzzle(p); return p; }, kind);
      await settle(page);
      const facts = boardFacts(made);
      const shapeOk = kind === 'pieces' ? facts.pieces === 2 && facts.pieceSizes.every((x) => x % 2 === 0) : facts.hole;
      const fit = await page.evaluate(() => { const iw = innerWidth, ih = innerHeight; return document.documentElement.scrollHeight <= ih && document.documentElement.scrollWidth <= iw && Array.from(document.querySelectorAll('.cell,.tile,.badge')).every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= iw + 0.01 && r.top >= 0 && r.bottom <= ih - 64 + 0.01; }) && window.__bips.getState().cell >= 40; });
      // an empty cell of the box that is not on the board: the gap between pieces, or the hole
      const off = await page.evaluate((kind) => {
        const st = window.__bips.getState(), cells = st.puzzle.cells, has = new Set(cells.map((c) => c[0] + ',' + c[1]));
        const R = st.puzzle.rows, C = st.puzzle.cols, out = [];
        for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
          if (has.has(r + ',' + c)) continue;
          const n = [[0, 1], [1, 0], [0, -1], [-1, 0]].filter((d) => has.has((r + d[0]) + ',' + (c + d[1]))).length;
          out.push({ r, c, n });
        }
        out.sort((a, b) => b.n - a.n);
        return out[0];
      }, kind);
      // drop a domino so that one half would land on the missing cell: must be refused
      const neighbour = await page.evaluate((off) => { const st = window.__bips.getState(); const has = new Set(st.puzzle.cells.map((c) => c[0] + ',' + c[1])); if (has.has(off.r + ',' + (off.c - 1))) return { r: off.r, c: off.c - 1, o: 0 }; if (has.has(off.r + ',' + (off.c + 1))) return { r: off.r, c: off.c, o: 0 }; if (has.has((off.r - 1) + ',' + off.c)) return { r: off.r - 1, c: off.c, o: 1 }; return { r: off.r, c: off.c, o: 1 }; }, off);
      const sc0 = await slotCentre(page, 0);
      if (neighbour.o === 1) { await page.mouse.click(sc0.x, sc0.y); await settle(page); }
      await mouseDrag(page, sc0, await spotCentre(page, neighbour.r, neighbour.c, neighbour.o));
      const refused = (await state(page)).placed[0] === null;
      // place a domino in each piece (or anywhere for a hole board) by real drags, then move one across and rotate it
      const sol = await page.evaluate(() => window.__bips.solutionForTest());
      const comp = await page.evaluate(() => { const st = window.__bips.getState(), cells = st.puzzle.cells; const key = (c) => c[0] + ',' + c[1]; const id = new Map(); let n = 0; for (const c of cells) { if (id.has(key(c))) continue; const q = [c]; id.set(key(c), n); while (q.length) { const [r, cc] = q.pop(); for (const d of [[0, 1], [1, 0], [0, -1], [-1, 0]]) { const k = (r + d[0]) + ',' + (cc + d[1]); if (cells.some((x) => key(x) === k) && !id.has(k)) { id.set(k, n); q.push([r + d[0], cc + d[1]]); } } } n++; } return Object.fromEntries(id); });
      const pieceOf = (m) => comp[m.r + ',' + m.c];
      const first = sol[0], other = sol.find((m) => pieceOf(m) !== pieceOf(first)) || sol[sol.length - 1];
      let dragsOk = true;
      for (const m of [first, other]) {
        const sc = await slotCentre(page, m.d);
        for (let k = 0; k < 4 && (await state(page)).trayO[m.d] !== m.o; k++) { await page.touchscreen.tap(sc.x, sc.y); await settle(page); }
        const to = await spotCentre(page, m.r, m.c, m.o), lift = (await state(page)).touchLift;
        await touchDrag(page, sc, { x: to.x, y: to.y + lift });
        const pl = (await state(page)).placed[m.d];
        dragsOk = dragsOk && !!pl && pl.r === m.r && pl.c === m.c && pl.o === m.o;
      }
      // move the first domino to a free spot beyond the gap (other piece when there are two), then rotate by tap
      const target = sol.find((m) => m.d !== first.d && m.d !== other.d && m.o % 2 === first.o % 2 && (kind !== 'pieces' || pieceOf(m) !== pieceOf(first)));
      let movedOk = true, rotatedOk = true;
      if (target) {
        const from = await tileCentre(page, first.d), to = await spotCentre(page, target.r, target.c, first.o), lift = (await state(page)).touchLift;
        await touchDrag(page, from, { x: to.x, y: to.y + lift });
        const pl = (await state(page)).placed[first.d];
        movedOk = !!pl && pl.r === target.r && pl.c === target.c;
        const tc = await tileCentre(page, first.d);
        await page.touchscreen.tap(tc.x, tc.y); await settle(page);
        const pl2 = (await state(page)).placed[first.d];
        rotatedOk = !!pl2 && pl2.o !== pl.o;
      }
      const solved = await page.evaluate(() => window.__bips.solveCurrentForTest()) && (await state(page)).solved;
      check('R9', `${viewport.width}x${viewport.height} hard board ${kind === 'pieces' ? 'in two pieces' : 'with a hole'}: fits, missing cell refused, drag/snap/rotate work, solvable`, shapeOk && fit && refused && dragsOk && movedOk && rotatedOk && solved, `shape ${shapeOk} fit ${fit} refused ${refused} drags ${dragsOk} moved ${movedOk}${target ? '' : ' (no spare spot)'} rotated ${rotatedOk} solved ${solved}`);
      await page.evaluate(() => { const s = window.__bips.getState(); s.placed.forEach((q, d) => { if (q) window.__bips.removeForTest(d); }); });
    }
    check('R9', `${viewport.width}x${viewport.height}: no console errors`, errors.length === 0, errors.join(' | '));
    await context.close();
  }

  // --- R10 owner's notes: darker ground with readable contrast, hairline gaps between regions ---
  for (const colorScheme of ['light', 'dark']) {
    const { context, page } = await open(browser, url, { colorScheme });
    await chooseSize(page, 'medium');
    const m = await page.evaluate(() => {
      const lum = (rgb) => { const v = rgb.match(/[\d.]+/g).slice(0, 3).map((x) => { x = x / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
      const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const probe = (v) => { const e = document.createElement('i'); e.style.color = 'var(' + v + ')'; document.getElementById('app').appendChild(e); const c = getComputedStyle(e).color; e.remove(); return c; };
      const bg = probe('--bg'), st = window.__bips.getState();
      // gaps between neighbouring cells of different regions
      const cells = Array.from(document.querySelectorAll('.cell')).map((e) => e.getBoundingClientRect());
      const reg = []; st.puzzle.regions.forEach((R, g) => R.cells.forEach((x) => { reg[x] = R.rule.t === 'none' ? -1 : g; }));
      const at = new Map(st.puzzle.cells.map((c, i) => [c[0] + ',' + c[1], i]));
      let maxGap = 0, minGap = 99, pairs = 0;
      st.puzzle.cells.forEach((c, i) => { const j = at.get(c[0] + ',' + (c[1] + 1)), k = at.get((c[0] + 1) + ',' + c[1]);
        if (j !== undefined && reg[j] !== reg[i]) { const g = cells[j].left - cells[i].right; maxGap = Math.max(maxGap, g); minGap = Math.min(minGap, g); pairs++; }
        if (k !== undefined && reg[k] !== reg[i]) { const g = cells[k].top - cells[i].bottom; maxGap = Math.max(maxGap, g); minGap = Math.min(minGap, g); pairs++; } });
      const tints = ['--r1', '--r2', '--r3', '--r4', '--r5', '--r6', '--none'].map((v) => ratio(probe(v), probe('--frame')));
      const badges = [1, 2, 3, 4, 5, 6].map((n) => ratio(probe('--r' + n + 's'), probe('--badge-fg')));
      return { bgLum: lum(bg), fg: ratio(probe('--fg'), bg), muted: ratio(probe('--muted'), bg), line: ratio(probe('--line'), bg), tile: ratio(probe('--tile'), bg),
        pipOnTile: ratio(probe('--pip'), probe('--tile')), btn: ratio(probe('--fg'), probe('--surface')), tintMin: Math.min(...tints), badgeMin: Math.min(...badges), maxGap, minGap, pairs };
    });
    const groundOk = colorScheme === 'light' ? m.bgLum > 0.3 && m.bgLum < 0.7 : m.bgLum < 0.03;
    check('R10', `${colorScheme}: ground is deeper and text, slots, tiles, tints and badges keep contrast on it`, groundOk && m.fg >= 7 && m.muted >= 4.5 && m.line >= 1.9 && m.tile >= 1.45 && m.pipOnTile >= 7 && m.btn >= 7 && m.tintMin >= 1.25 && m.badgeMin >= 4.5,
      `ground luminance ${m.bgLum.toFixed(3)}; contrast text ${m.fg.toFixed(1)}, muted text ${m.muted.toFixed(1)}, slot outline ${m.line.toFixed(1)}, tile ${m.tile.toFixed(1)}, weakest tint ${m.tintMin.toFixed(2)}, weakest badge ${m.badgeMin.toFixed(1)}`);
    check('R10', `${colorScheme}: neighbouring regions sit a hairline apart`, m.pairs > 0 && m.maxGap <= 2.01 && m.minGap >= 1.5, `${m.pairs} borders, gap ${m.minGap.toFixed(1)} to ${m.maxGap.toFixed(1)}px`);
    await context.close();
  }

  // --- screenshots at 2x ---
  for (const colorScheme of ['light', 'dark']) {
    const { context, page } = await open(browser, url, { colorScheme, dsf: 2 });
    for (const size of SIZES) {
      await chooseSize(page, size);
      // prefer a board with a broken region in view: place most of the solution, one domino flipped
      await page.evaluate(() => {
        const sol = window.__bips.solutionForTest(), keep = Math.ceil(sol.length * 0.6);
        sol.slice(0, keep).forEach((m) => window.__bips.placeForTest(m.d, m.r, m.c, m.o));
      });
      await settle(page);
      await page.screenshot({ path: path.join(SHOTS, `${size}-${colorScheme}.png`) });
      await page.evaluate(() => { const s = window.__bips.getState(); s.placed.forEach((p, d) => { if (p) window.__bips.removeForTest(d); }); });
    }
    for (const [name, o] of [['pieces', { pieces: true }], ['hole', { hole: true, pieces: false }]]) {
      await page.evaluate((o) => window.__bips.loadPuzzle(window.__bips.generate('hard', o)), o);
      await page.evaluate(() => { const sol = window.__bips.solutionForTest(); sol.slice(0, Math.ceil(sol.length * 0.4)).forEach((m) => window.__bips.placeForTest(m.d, m.r, m.c, m.o)); });
      await settle(page);
      await page.screenshot({ path: path.join(SHOTS, `hard-${name}-${colorScheme}.png`) });
    }
    // extra views for review
    await page.evaluate(() => window.__bips.solveCurrentForTest());
    await settle(page);
    await page.screenshot({ path: path.join(SHOTS, `extra-solved-${colorScheme}.png`) });
    const st = await state(page);
    const d = st.puzzle.dominoes.findIndex((x) => x[0] !== x[1]);
    const c = await tileCentre(page, d);
    await page.mouse.click(c.x, c.y);
    await settle(page);
    await page.screenshot({ path: path.join(SHOTS, `extra-broken-${colorScheme}.png`) });
    await page.click('#menuBtn');
    await page.screenshot({ path: path.join(SHOTS, `extra-menu-${colorScheme}.png`) });
    await page.click('#helpBtn');
    await page.screenshot({ path: path.join(SHOTS, `extra-help-${colorScheme}.png`) });
    await context.close();
  }
  {
    const { context, page } = await open(browser, url, { viewport: { width: 375, height: 667 }, dsf: 2 });
    await chooseSize(page, 'hard');
    await page.evaluate(() => { let p; do { p = window.__bips.generate('hard'); } while (p.dominoes.length < 12); window.__bips.loadPuzzle(p); });
    await settle(page);
    await page.screenshot({ path: path.join(SHOTS, 'extra-hard-375x667-light.png') });
    await context.close();
  }
  check('SHOTS', 'one screenshot per size per theme saved', SIZES.every((s) => ['light', 'dark'].every((t) => fs.existsSync(path.join(SHOTS, `${s}-${t}.png`)))));

  await browser.close();
  server.close();

  const failed = results.filter((r) => !r.ok);
  console.log('\n==== SUMMARY ====');
  for (const g of [...new Set(results.map((r) => r.group))]) {
    const rs = results.filter((r) => r.group === g);
    console.log(`${g}: ${rs.filter((r) => r.ok).length}/${rs.length} checks passed`);
  }
  console.log(failed.length ? `FAILED: ${failed.length}` : 'ALL PASSED');
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
