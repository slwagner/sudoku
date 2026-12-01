// Counts how a batch of generated puzzles is built, for the profile checks in test.js.
const D4 = [[0, 1], [1, 0], [0, -1], [-1, 0]];
function groups(cells) {
  const key = (r, c) => r + ',' + c, left = new Set(cells.map((c) => key(c[0], c[1]))), out = [];
  for (const c of cells) {
    if (!left.has(key(c[0], c[1]))) continue;
    const q = [c]; let n = 0; left.delete(key(c[0], c[1]));
    while (q.length) { const [r, cc] = q.pop(); n++; for (const d of D4) { const k = key(r + d[0], cc + d[1]); if (left.has(k)) { left.delete(k); q.push([r + d[0], cc + d[1]]); } } }
    out.push(n);
  }
  return out;
}
function boardFacts(p) {
  const has = new Set(p.cells.map((c) => c[0] + ',' + c[1]));
  const pieceSizes = groups(p.cells);
  // a hole: an empty square of the box that cannot reach the outside
  const R = p.rows + 2, C = p.cols + 2, seen = new Set(['-1,-1']), q = [[-1, -1]];
  while (q.length) { const [r, c] = q.pop(); for (const d of D4) { const r2 = r + d[0], c2 = c + d[1], k = r2 + ',' + c2; if (r2 < -1 || c2 < -1 || r2 > p.rows || c2 > p.cols || seen.has(k) || has.has(k)) continue; seen.add(k); q.push([r2, c2]); } }
  return { pieces: pieceSizes.length, pieceSizes, hole: seen.size !== R * C - p.cells.length };
}
function profile(list) {
  const pct = (a, b) => (b ? (100 * a) / b : 0), mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  let regions = 0, ruled = 0, cells = 0, noneCells = 0, doms = 0, doubles = 0, inside = 0, holes = 0, inPieces = 0, bad = 0, odd = 0;
  let sums = 0, forced = 0, sumsSmall = 0, ineq = 0, ineqSingle = 0, ineqMid = 0;
  const bySize = [0, 0, 0, 0, 0, 0], kinds = { sum: 0, same: 0, lt: 0, gt: 0, diff: 0 }, sameSizes = [], counts = {}, boxes = {}, pieceCounts = {}, fills = [];
  for (const g of list) {
    const p = g.p, f = boardFacts(p);
    if (f.hole) holes++;
    if (f.pieces > 1) inPieces++;
    pieceCounts[f.pieces] = (pieceCounts[f.pieces] || 0) + 1;
    odd += f.pieceSizes.filter((x) => x % 2).length;
    counts[p.dominoes.length] = (counts[p.dominoes.length] || 0) + 1;
    boxes[p.rows + 'x' + p.cols] = (boxes[p.rows + 'x' + p.cols] || 0) + 1;
    fills.push(pct(p.cells.length, p.rows * p.cols));
    cells += p.cells.length; doms += p.dominoes.length; doubles += p.dominoes.filter((d) => d[0] === d[1]).length;
    inside += g.gen.inside || 0;
    for (const R of p.regions) {
      regions++; bySize[Math.min(R.cells.length, 5)]++;
      if (groups(R.cells.map((x) => p.cells[x])).length !== 1) bad++;
      const t = R.rule.t, n = R.rule.n, k = R.cells.length;
      if (t === 'none') { noneCells += k; continue; }
      ruled++; kinds[t]++;
      if (t === 'same') sameSizes.push(k);
      if (t === 'sum') { sums++; if (n === 0 || n === 6 * k) forced++; if (n <= 12) sumsSmall++; }
      if (t === 'lt' || t === 'gt') { ineq++; if (k === 1) ineqSingle++; if (n >= 2 && n <= 4) ineqMid++; }
    }
  }
  return {
    'dominoes mean': doms / list.length, 'board fill %': mean(fills),
    'boards with a hole %': pct(holes, list.length), 'boards in pieces %': pct(inPieces, list.length),
    'regions of 1 %': pct(bySize[1], regions), 'regions of 2 %': pct(bySize[2], regions), 'regions of 3 %': pct(bySize[3], regions), 'regions of 4 %': pct(bySize[4], regions), 'regions of 5+ %': pct(bySize[5], regions),
    'rule total %': pct(kinds.sum, ruled), 'rule all equal %': pct(kinds.same, ruled), 'rule less than %': pct(kinds.lt, ruled), 'rule more than %': pct(kinds.gt, ruled), 'rule all different %': pct(kinds.diff, ruled),
    'all-equal mean cells': mean(sameSizes), 'totals forced %': pct(forced, sums), 'no-rule cells %': pct(noneCells, cells),
    'doubles %': pct(doubles, doms), 'dominoes inside one region %': pct(inside, doms),
    'less/more on single cells %': ineq ? pct(ineqSingle, ineq) : 100, 'less/more numbers 2-4 %': ineq ? pct(ineqMid, ineq) : 100, 'totals 0-12 %': sums ? pct(sumsSmall, sums) : 100,
    'non-contiguous regions': bad, 'odd-sized pieces': odd, 'domino counts': counts, boxes, 'piece counts': pieceCounts,
  };
}
module.exports = { profile, boardFacts };
