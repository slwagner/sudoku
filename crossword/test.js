// Acceptance checks for the crossword. Run: node build.js && node test.js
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
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(base);
  await page.waitForSelector('.cell');
  const st = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__crossword.state())));
  const tap = sel => page.locator(sel).first().click();
  const key = ch => page.locator(`.key[data-key="${ch}"]`).click();
  const help = async act => { await tap('#menuBtn'); await tap('#helpBox summary'); await tap(`[data-act="${act}"]`); };
  const cell = i => `.cell[data-i="${i}"]`;

  // 1. the puzzles themselves
  const pz = await page.evaluate(() => window.__crossword.puzzles.map(p => ({ id: p.id, n: p.n, cells: p.cells.join(''), entries: p.entries.map(e => ({ a: e.answer, c: e.clue, d: e.dir, len: e.cells.length })), at: p.at })));
  check('there are at least 25 puzzles, in both sizes', pz.length >= 25 && pz.some(p => p.n === 9) && pz.some(p => p.n === 11), `${pz.filter(p => p.n === 9).length} of 9x9, ${pz.filter(p => p.n === 11).length} of 11x11`);
  let sym = 0, checked = 0, short = 0, dupe = 0, noClue = 0, gives = 0, conn = 0;
  for (const p of pz) {
    const N = p.n * p.n; let s = true; for (let i = 0; i < N; i++) if ((p.cells[i] === '#') !== (p.cells[N - 1 - i] === '#')) s = false; if (s) sym++;
    if (p.at.every((a, i) => p.cells[i] === '#' || (a.A !== undefined && a.D !== undefined))) checked++;
    if (p.entries.some(e => e.len < 3)) short++;
    if (new Set(p.entries.map(e => e.a)).size !== p.entries.length) dupe++;
    for (const e of p.entries) { if (!e.c || e.c.length < 3) noClue++;
      const words = e.c.toUpperCase().replace(/[^A-Z ]/g, ' ').split(/\s+/); if (words.some(w => w.length >= 3 && (w === e.a || (e.a.length >= 4 && (w.startsWith(e.a) || e.a.startsWith(w) && w.length >= 4))))) { gives++; console.log('   clue gives away answer:', e.a, '/', e.c); } }
    const open = [...p.cells].map((ch, i) => ch === '#' ? -1 : i).filter(i => i >= 0), seen = new Set([open[0]]), q = [open[0]];
    while (q.length) { const i = q.pop(); for (const j of [i - p.n, i + p.n, i % p.n ? i - 1 : -1, (i + 1) % p.n ? i + 1 : -1]) if (j >= 0 && j < N && p.cells[j] !== '#' && !seen.has(j)) { seen.add(j); q.push(j); } }
    if (seen.size === open.length) conn++;
  }
  check('every grid is symmetric and in one piece', sym === pz.length && conn === pz.length);
  check('every square is part of an across word and a down word, and no word is shorter than 3', checked === pz.length && !short);
  check('no word appears twice in one puzzle', !dupe);
  check('every entry has a clue', !noClue, `${pz.reduce((k, p) => k + p.entries.length, 0)} entries`);
  check('no clue contains its own answer', !gives);
  const { clash } = require('./make/roots.js'); let roots = 0, leaks = 0;
  const common = new Set('THE AND FOR YOU TWO NOT ARE WAS ITS HIS HER OUR OUT ALL ANY SOME WHO WHAT WHEN INTO ONTO UPON SUCH ALSO TOO BUT NOR YET PER VIA OLD NEW BIG THEY THAT WITH FROM THIS'.split(' '));
  for (const [k, p] of pz.entries()) {
    const c = clash(p.entries.map(e => e.a)); if (c) { roots++; console.log('   same root in puzzle', k + 1, c.join(' / ')); }
    for (const e of p.entries) { const words = new Set(e.c.toUpperCase().replace(/[^A-Z ]/g, ' ').split(/\s+/));
      for (const o of p.entries) if (o !== e && !common.has(o.a) && words.has(o.a)) { leaks++; console.log('   puzzle', k + 1, 'clue for', e.a, 'names another answer:', o.a, '/', e.c); } }
  }
  check('no two answers in a puzzle come from the same root', !roots);
  check('no clue names another answer in the same puzzle', !leaks);

  // 2. fits a phone screen
  const fit = await page.evaluate(() => { const r = s => document.querySelector(s).getBoundingClientRect(); const keys = [...document.querySelectorAll('.key')].map(k => k.getBoundingClientRect().width);
    return { vh: innerHeight, vw: innerWidth, padBottom: r('#pad').bottom, boardTop: r('#board').top, boardW: r('#board').width, scrollW: document.documentElement.scrollWidth, minKey: Math.min(...keys) }; });
  check('grid, clue and keyboard fit one iPhone screen with nothing off the side', fit.padBottom <= fit.vh && fit.boardTop >= 0 && fit.scrollW <= fit.vw, `keyboard ends at ${Math.round(fit.padBottom)} of ${fit.vh}, grid ${Math.round(fit.boardW)}px`);
  check('letter keys are at least 30px wide', fit.minKey >= 30, `${fit.minKey.toFixed(1)}px`);

  // 3. play
  let s = await st(); const p0 = pz[s.index];
  const firstA = p0.entries.find(e => e.d === 'A'), cellsOf = (p, k) => { const out = []; p.at.forEach((a, i) => { if (a[p.entries[k].d] === k) out.push(i); }); return out; };
  const a0 = cellsOf(p0, 0);
  check('opens on the first across clue with its first square selected', s.sel === a0[0] && s.dir === 'A' && (await page.textContent('#clueLine')) === firstA.c);
  await tap(cell(a0[0])); s = await st();
  check('tapping the selected square switches to down', s.dir === 'D');
  await tap(cell(a0[0])); s = await st();
  check('tapping it again switches back to across', s.dir === 'A');
  await key(firstA.a[0]); s = await st();
  check('a letter goes in and the next square is selected', s.game.letters[a0[0]] === firstA.a[0] && s.sel === a0[1]);
  await key('<'); s = await st();
  check('delete on an empty square steps back and removes the letter before it', s.sel === a0[0] && s.game.letters[a0[0]] === '.');
  for (const ch of firstA.a) await key(ch); s = await st();
  check('finishing a word moves on to the next clue', a0.every((i, k) => s.game.letters[i] === firstA.a[k]) && !a0.includes(s.sel));
  await tap('#nextBtn'); const afterNext = await st(); await tap('#prevBtn'); const afterPrev = await st();
  check('the arrows beside the clue move between clues', afterNext.sel !== s.sel && afterPrev.sel === s.sel);
  const listShut = !(await page.locator('#listD button').first().isVisible());
  await tap('#clueBox summary'); const listOpen = await page.locator('#listD button').first().isVisible();
  check('the full clue list starts folded away and opens with a tap', listShut && listOpen);
  const listBtn = page.locator('#listD button').nth(2); await listBtn.click(); s = await st();
  check('tapping a clue in the list goes to that word', s.dir === 'D' && p0.entries[p0.at[s.sel].D].c === (await listBtn.locator('span').textContent()));

  // 4. closing and reopening keeps everything
  await page.waitForTimeout(2200); const before = await st();
  await page.reload(); await page.waitForSelector('.cell'); s = await st();
  check('the clue list stays open after closing and reopening, because it was left open', await page.locator('#listD button').first().isVisible());
  check('after closing and reopening, letters, position and time are still there', s.game.letters === before.game.letters && s.sel === before.sel && s.dir === before.dir && s.game.sec >= before.game.sec && s.game.sec >= 2, `${s.game.sec}s on the clock`);

  // 5. help is in the menu only; wiping or revealing everything needs a second, slower tap
  const mainHelp = await page.evaluate(() => [...document.querySelectorAll('.app button')].filter(b => /check|reveal|clear/i.test(b.textContent)).length);
  check('nothing on the main screen checks, reveals or clears', mainHelp === 0);
  await help('clear'); await page.locator('[data-act="clear"]').click({ delay: 0 }); s = await st();
  check('Clear needs a second tap, and a fast double tap does nothing', s.game.letters === before.game.letters && !(await page.locator('#menu').isHidden()));
  await page.waitForTimeout(800); await tap('[data-act="clear"]'); s = await st();
  check('a second tap after a moment clears the puzzle', !/[A-Z]/.test(s.game.letters));
  await tap(cell(a0[0])); if ((await st()).dir !== 'A') await tap(cell(a0[0]));
  await key(firstA.a[0] === 'Q' ? 'Z' : 'Q'); await tap(cell(a0[0])); if ((await st()).dir !== 'A') await tap(cell(a0[0]));
  await help('checkWord'); s = await st();
  check('Check word marks a wrong letter and leaves it in place', s.game.bad.includes(a0[0]) && (await page.locator(cell(a0[0])).getAttribute('class')).includes('bad') && s.game.letters[a0[0]] !== '.');
  await key(firstA.a[0]); s = await st();
  check('typing over a marked square removes the mark', !s.game.bad.includes(a0[0]));
  await tap(cell(a0[1])); if ((await st()).dir !== 'A') await tap(cell(a0[1]));
  await help('showCell'); s = await st();
  check('Reveal square fills that one square only', s.game.letters[a0[1]] === firstA.a[1] && s.game.shown.length === 1);
  await help('showAll'); s = await st();
  check('Reveal puzzle needs a second tap', s.game.letters.includes('.') && !s.game.done);
  await tap('#closeMenu');

  // 6. another puzzle can be started and the first is kept
  await tap('#menuBtn');
  const menuText = await page.locator('#menu .sheet').innerText();
  check('the menu has no numbered list of puzzles: one button per size for a new one', await page.locator('#newRow .new').count() === 2 && !/No\. \d/.test(menuText) && await page.locator('#menu .pz').count() === 1, (await page.locator('#newRow').innerText()).replace(/\n/g, ' '));
  await page.locator('#newRow .new[data-n="9"]').click(); s = await st(); const firstId = p0.id, kept = s.store.games[firstId].letters;
  check('opening another puzzle keeps the first as it was', s.index === 1 && /[A-Z]/.test(kept));
  // solve puzzle 2 by typing every across word
  const p1 = pz[1];
  for (let k = 0; k < p1.entries.length; k++) { const e = p1.entries[k]; if (e.d !== 'A') continue; const cs = cellsOf(p1, k);
    await page.evaluate(i => window.__crossword.select(i, 'A'), cs[0]);
    for (let j = 0; j < cs.length; j++) { await page.evaluate(i => window.__crossword.select(i, 'A'), cs[j]); await key(k === 0 && j === 0 ? (e.a[0] === 'Q' ? 'Z' : 'Q') : e.a[j]); } }
  s = await st();
  check('a full grid with a wrong letter is not called solved, and says how many are wrong', !s.game.done && /1 square is wrong/.test(await page.textContent('#note')));
  const c0 = cellsOf(p1, 0)[0]; await page.evaluate(i => window.__crossword.select(i, 'A'), c0); await key(p1.entries[0].a[0]); s = await st();
  check('the last right letter shows Solved with the time', s.game.done && await page.locator('#result').isVisible() && /9×9 in \d+:\d\d/.test(await page.textContent('#resultLine')));
  await page.evaluate(() => window.__crossword.type('Q')); check('a solved puzzle cannot be typed over', (await st()).game.letters === s.game.letters);
  await tap('#nextRow .new[data-n="11"]'); const tooSoon = (await st()).index;
  await page.waitForTimeout(1000); await tap('#nextRow .new[data-n="11"]'); s = await st();
  check('after solving, a new puzzle of either size is one tap away, and the new one is that size', tooSoon === 1 && pz[s.index].n === 11 && !/[A-Z]/.test(s.game.letters));
  check('Next puzzle opens one that is not solved yet', s.index !== 1 && !s.game.done);
  await tap('#menuBtn');
  const startedRows = await page.locator('#startedList .pz').allInnerTexts();
  check('the menu lists what is started, and counts what is solved', startedRows.some(r => /% filled/.test(r)) && /^1 of \d+ solved/.test(await page.textContent('#tally')) && /Solved \(1\)/.test(await page.textContent('#solvedHead')));
  await page.locator('#startedList .pz[data-index="0"]').click(); s = await st();
  check('going back to the first puzzle brings its letters back', s.index === 0 && s.game.letters === kept);

  // 6b. found by the independent review
  {
    const p = pz[s.index], k = p.entries.findIndex(e => e.d === 'A'), cs = cellsOf(p, k);
    await page.evaluate(i => window.__crossword.select(i, 'A'), cs[0]);
    for (let j = 0; j < cs.length; j++) await key('X');
    await page.evaluate(i => window.__crossword.select(i, 'A'), cs[0]);
    await key('I'); let v = await st();
    check('changing a letter in a full word moves one square on in the same word', v.sel === cs[1] && v.game.letters[cs[0]] === 'I');
    await page.evaluate(i => window.__crossword.select(i, 'A'), cs[0]);
    await help('showCell'); await key('Q'); v = await st();
    const lit = await page.locator('.cell.sel').getAttribute('data-i');
    check('typing on a revealed square leaves it alone and the highlight follows the cursor', v.game.letters[cs[0]] === p.entries[k].a[0] && v.sel === cs[1] && +lit === v.sel && v.game.pos === v.sel);
    const box = await page.locator('.key[data-key="G"]').boundingBox(), cdp = await ctx.newCDPSession(page), before2 = (await st()).game.letters;
    const pt = (x, y) => [{ x, y, id: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(box.x + 10, box.y + 10) });
    for (let d = 20; d <= 160; d += 20) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(box.x + 10, box.y + 10 - d) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    check('a swipe that starts on a key types nothing', (await st()).game.letters === before2);
    await tap('#menuBtn'); const helpShown = await page.locator('[data-act="showWord"]').isVisible(); await tap('#closeMenu');
    check('help is closed when the menu opens; it takes a further tap to reach', !helpShown);
    await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('crossword.v1')); s.games[window.__crossword.puzzles[9].id] = 'junk'; s.games[window.__crossword.puzzles[10].id] = { letters: 7 }; localStorage.setItem('test.set', JSON.stringify(s)); });
    await ctx.addInitScript(() => { try { const v = localStorage.getItem('test.set'); if (v) { localStorage.removeItem('test.set'); localStorage.setItem('crossword.v1', v); } } catch (e) {} });
    await page.reload(); await page.waitForSelector('.cell'); await tap('#menuBtn');
    check('a damaged saved game for another puzzle does not stop the menu opening', await page.locator('#newRow .new').count() === 2 && await page.locator('#newRow .new').first().isVisible()); await tap('#closeMenu');
    for (const [w, h] of [[375, 553], [390, 664], [430, 740], [390, 797]]) for (const idx of [0, 2]) {
      await page.setViewportSize({ width: w, height: h }); await page.evaluate(i => window.__crossword.open(i), idx);
      const f = await page.evaluate(() => ({ b: document.querySelector('#pad').getBoundingClientRect().bottom, t: document.querySelector('#board').getBoundingClientRect().top, w: document.querySelector('#board').getBoundingClientRect().width, sw: document.documentElement.scrollWidth, n: parseFloat(getComputedStyle(document.querySelector('.cell i')).fontSize) }));
      check(`at ${w}x${h} the ${pz[idx].n}x${pz[idx].n} grid, clue and keys fit one screen`, f.b <= h && f.t >= 0 && f.sw <= w && f.n >= 7.5, `keys end at ${Math.round(f.b)}, grid ${Math.round(f.w)}px, numbers ${f.n}px`);
    }
    await page.setViewportSize({ width: 390, height: 664 }); await page.evaluate(() => window.__crossword.open(0));
  }

  // 6c. dark mode is easy to read: empty squares stand well clear of black squares, and every row is the same height
  {
    const dctx = await browser.newContext({ ...devices['iPhone 13'], colorScheme: 'dark' }), dp = await dctx.newPage();
    await dp.goto(base); await dp.waitForSelector('.cell');
    const d = await dp.evaluate(() => { const lum = c => { const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const ratio = (x, y) => { const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05); };
      const bg = el => getComputedStyle(el).backgroundColor, q = sel => document.querySelector(sel);
      const empty = [...document.querySelectorAll('button.cell')].find(c => !c.classList.contains('sel') && !c.classList.contains('word'));
      const hs = [...document.querySelectorAll('.cell')].map(c => Math.round(c.getBoundingClientRect().height));
      return { block: ratio(bg(empty), bg(q('.cell.block'))), sel: ratio(bg(q('.cell.sel')), bg(empty)), word: ratio(bg(q('.cell.word')), bg(empty)), num: ratio(getComputedStyle(q('.cell i')).color, bg(empty)), pen: ratio(getComputedStyle(empty).color, bg(empty)), rows: Math.max(...hs) - Math.min(...hs) }; });
    check('in dark mode an empty square is clearly lighter than a black square, and the selected square and word stand out', d.block >= 1.7 && d.sel >= 1.9 && d.word >= 1.35, `square to black ${d.block.toFixed(2)}:1, selected ${d.sel.toFixed(2)}:1, word ${d.word.toFixed(2)}:1`);
    check('in dark mode letters and clue numbers are easy to read on a square', d.pen >= 7 && d.num >= 6, `letters ${d.pen.toFixed(1)}:1, numbers ${d.num.toFixed(1)}:1`);
    check('every row of the grid is the same height', d.rows <= 1);
    await dp.screenshot({ path: require('path').join(__dirname, 'shots', 'dark-contrast.png') }); await dctx.close();
  }

  // 7. a damaged save is copied aside, not overwritten
  await ctx.addInitScript(() => { try { if (localStorage.getItem('test.break')) { localStorage.removeItem('test.break'); localStorage.setItem('crossword.v1', '{broken'); } } catch (e) {} });
  await page.evaluate(() => localStorage.setItem('test.break', '1'));
  await page.reload(); await page.waitForSelector('.cell');
  const aside = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('crossword.v1.damaged.')).map(k => localStorage.getItem(k)));
  check('a damaged save is copied aside before a new one is written', aside.length === 1 && aside[0] === '{broken');

  // 8. nothing from outside, no errors
  const outside = requests.filter(u => !u.startsWith(base) && !u.startsWith('data:'));
  check('nothing is loaded from any other site', outside.length === 0, outside.slice(0, 3).join(' '));
  check('no script errors', errors.length === 0, errors.slice(0, 2).join(' | '));

  // 9. offline: with the server stopped the game still opens, with the puzzle as it was left
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller || caches.keys().then(k => k.length > 0));
  await key('Z'); const live = await st();
  await new Promise(r => server.close(r)); server.closeAllConnections && server.closeAllConnections();
  await ctx.setOffline(true);
  let offlineOk = false;
  try { await page.reload(); await page.waitForSelector('.cell', { timeout: 5000 }); const o = await st(); offlineOk = o.game.letters === live.game.letters; await tap('#menuBtn'); await page.locator('#newRow .new[data-n="11"]').click(); const o2 = await st(); offlineOk = offlineOk && o2.index !== o.index && pz[o2.index].n === 11; } catch (e) { offlineOk = false; }
  check('with no connection the game opens where it was and another puzzle can be started', offlineOk);

  await browser.close();
  const failed = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - failed} of ${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})();
