// Makes the grids: random symmetric block patterns filled with common English words. Run by hand when adding puzzles:
//   npm i --no-save wordlist-english && node make/fill.js <seed> <nine> <eleven> [skip.txt] [earlier.jsonl]   -> prints one JSON line per grid
// The words come out here; the clues are written by hand in clues.js.
const wl = require('wordlist-english');
const seed0 = +process.argv[2] || 1, want = { 9: +process.argv[3] || 0, 11: +process.argv[4] || 0 };
const skip = new Set((process.argv[5] ? require('fs').readFileSync(process.argv[5], 'utf8') : '').split(/\s+/).filter(Boolean).map(w => w.toUpperCase()));
let s = seed0 >>> 0;
const rnd = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

// vocabulary: the three commonest tiers; commoner words are tried first
const score = new Map();
for (const [tier, sc] of [['35', 1], ['20', 2], ['10', 3]]) for (const k of ['english/', 'english/american/'])
  for (const w of wl[k + tier]) if (/^[a-z]{3,11}$/.test(w) && !skip.has(w.toUpperCase())) score.set(w.toUpperCase(), sc);
const byLen = {}, idx = {};
for (const w of score.keys()) (byLen[w.length] = byLen[w.length] || []).push(w);
for (const L in byLen) { idx[L] = {}; byLen[L].forEach((w, i) => { for (let p = 0; p < w.length; p++) (idx[L][p + w[p]] = idx[L][p + w[p]] || []).push(i); }); }

function pattern(n) {
  // add symmetric pairs of blocks one at a time, never leaving a run of one or two squares
  const maxLen = n === 9 ? 8 : 8, [lo, hi] = n === 9 ? [10, 17] : [18, 28];
  for (let tries = 0; tries < 200; tries++) {
    const g = Array.from({ length: n }, () => Array(n).fill(0)); let blocks = 0; const target = lo + Math.floor(rnd() * (hi - lo + 1));
    for (let k = 0; k < 600; k++) {
      const m = runs(g, n); if (blocks >= target && m.max <= maxLen) break;
      const r = Math.floor(rnd() * n), c = Math.floor(rnd() * n); if (g[r][c] || g[n - 1 - r][n - 1 - c]) continue;
      g[r][c] = 1; g[n - 1 - r][n - 1 - c] = 1;
      if (runs(g, n).min < 3) { g[r][c] = 0; g[n - 1 - r][n - 1 - c] = 0; } else blocks = g.flat().filter(Boolean).length;
    }
    const m = runs(g, n);
    if (blocks >= lo && blocks <= hi + 2 && m.min >= 3 && m.max <= maxLen && connected(g, n)) return g;
  }
  return null;
}
function runs(g, n) {
  let min = 99, max = 0;
  for (let pass = 0; pass < 2; pass++) for (let a = 0; a < n; a++) { let run = 0;
    for (let b = 0; b <= n; b++) { const blk = b === n || (pass ? g[b][a] : g[a][b]);
      if (blk) { if (run) { min = Math.min(min, run); max = Math.max(max, run); } run = 0; } else run++; } }
  return { min, max };
}
function connected(g, n) {
  let start = -1, white = 0; for (let i = 0; i < n * n; i++) if (!g[i / n | 0][i % n]) { white++; if (start < 0) start = i; }
  const seen = new Set([start]), q = [start];
  while (q.length) { const i = q.pop(), r = i / n | 0, c = i % n;
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const R = r + dr, C = c + dc, j = R * n + C;
      if (R >= 0 && C >= 0 && R < n && C < n && !g[R][C] && !seen.has(j)) { seen.add(j); q.push(j); } } }
  return seen.size === white;
}
function slotsOf(g, n) {
  const slots = [];
  for (let pass = 0; pass < 2; pass++) for (let a = 0; a < n; a++) { let cells = [];
    for (let b = 0; b <= n; b++) { const r = pass ? b : a, c = pass ? a : b, blk = b === n || g[r][c];
      if (blk) { if (cells.length) slots.push({ cells, dir: pass ? 'D' : 'A' }); cells = []; } else cells.push(r * n + c); } }
  return slots;
}
function cands(slot, letters) {
  const L = slot.cells.length; let lists = [];
  for (let p = 0; p < L; p++) { const ch = letters[slot.cells[p]]; if (ch) { const l = idx[L][p + ch]; if (!l) return []; lists.push(l); } }
  if (!lists.length) return null; // unconstrained
  let small = lists[0]; for (const l of lists) if (l.length < small.length) small = l;
  if (lists.length === 1) return small;
  const ws = byLen[L], pat = slot.cells.map(c => letters[c]);
  return small.filter(i => { const w = ws[i]; for (let p = 0; p < L; p++) if (pat[p] && w[p] !== pat[p]) return false; return true; });
}
function fill(g, n, usedGlobal) {
  const slots = slotsOf(g, n), letters = Array(n * n).fill(''), used = new Set(); let nodes = 0;
  const cross = new Map(); slots.forEach((sl, i) => sl.cells.forEach(c => { if (!cross.has(c)) cross.set(c, []); cross.get(c).push(i); }));
  const done = Array(slots.length).fill(null); let rareCount = 0; const maxRare = Math.floor(slots.length * 0.2);
  function rec() {
    if (++nodes > 700) return false;
    if (rareCount > maxRare) return false;
    let best = -1, bestList = null, bestN = 1e9;
    for (let i = 0; i < slots.length; i++) { if (done[i]) continue;
      const c = cands(slots[i], letters), L = slots[i].cells.length, m = c ? c.length : byLen[L].length;
      if (m < bestN) { bestN = m; best = i; bestList = c; } }
    if (best < 0) return true; if (!bestN) return false;
    const L = slots[best].cells.length, words = (bestList || byLen[L].map((_, i) => i)).map(i => byLen[L][i])
      .filter(w => !used.has(w) && !usedGlobal.has(w)).map(w => [w, score.get(w) * 3 + rnd() * 3]).sort((a, b) => b[1] - a[1]).slice(0, 25);
    for (const [w] of words) {
      const prev = slots[best].cells.map(c => letters[c]);
      slots[best].cells.forEach((c, p) => letters[c] = w[p]); done[best] = w; used.add(w); const isRare = score.get(w) === 1 ? 1 : 0; rareCount += isRare;
      let fine = true;
      for (const c of slots[best].cells) for (const j of cross.get(c)) if (!done[j]) {
        const cj = cands(slots[j], letters); if (cj && !cj.some(i => { const x = byLen[slots[j].cells.length][i]; return !used.has(x) && !usedGlobal.has(x); })) { fine = false; break; } }
      // a crossing slot that just became complete must be a word
      if (fine) for (const c of slots[best].cells) for (const j of cross.get(c)) if (!done[j] && slots[j].cells.every(x => letters[x])) {
        const x = slots[j].cells.map(y => letters[y]).join(''); if (!score.has(x) || used.has(x) || usedGlobal.has(x)) { fine = false; break; } }
      if (fine && rec()) return true;
      slots[best].cells.forEach((c, p) => letters[c] = prev[p]); done[best] = null; used.delete(w); rareCount -= isRare;
    }
    return false;
  }
  // slots completed by their crossings are picked up by rec (one candidate), so every entry ends up in `done`
  if (!rec()) return null;
  const words = done.slice();
  // no entry may be the start of another (PLAY / PLAYS)
  for (const a of words) for (const b of words) if (a !== b && a.length >= 3 && b.startsWith(a)) return null;
  const sc = words.map(w => score.get(w)); const rare = sc.filter(x => x === 1).length / sc.length;
  
  return { n, rows: Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => letters[r * n + c] || '#').join('')), words, rare };
}
// a word of five letters or more appears in one puzzle only; a four-letter one in at most two, a three-letter one in at most four
const count = new Map(), usedGlobal = { has: w => (count.get(w) || 0) >= (w.length >= 5 ? 1 : w.length === 4 ? 2 : 4), add: w => count.set(w, (count.get(w) || 0) + 1) };
if (process.argv[6]) for (const line of require('fs').readFileSync(process.argv[6], 'utf8').trim().split('\n')) JSON.parse(line).words.forEach(w => usedGlobal.add(w));
const out = [];
for (const n of [9, 11]) { let made = 0, attempts = 0;
  while (made < want[n] && attempts++ < 4000) { const g = pattern(n); if (!g) continue; const f = fill(g, n, usedGlobal);
    if (f) { f.words.forEach(w => usedGlobal.add(w)); out.push(f); made++; console.log(JSON.stringify(f)); process.stderr.write(`${n}x${n} #${made} after ${attempts} tries, rare ${f.rare.toFixed(2)}\n`); } } }

