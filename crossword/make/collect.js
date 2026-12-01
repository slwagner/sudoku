// Gathers the filler's output files into puzzles/grids.json: node make/collect.js a.jsonl b.jsonl ...
// Drops a grid that uses a word in make/skip.txt, has two words from the same root, or shares a word of five letters or more with an earlier grid. Small grids come first, sizes mixed after that.
const fs = require('fs'), path = require('path'), { clash } = require('./roots.js');
const skip = new Set(fs.readFileSync(path.join(__dirname, 'skip.txt'), 'utf8').split(/\s+/).filter(Boolean));
const seen = new Set(), keep = [];
for (const f of process.argv.slice(2)) for (const line of fs.readFileSync(f, 'utf8').trim().split('\n')) {
  if (!line) continue; const g = JSON.parse(line);
  if (g.words.some(w => skip.has(w) || (w.length >= 5 && seen.has(w))) || clash(g.words)) continue;
  g.words.forEach(w => seen.add(w)); keep.push({ n: g.n, rows: g.rows });
}
// order: two small ones for each large one, so the list is not all one size
const small = keep.filter(g => g.n === 9), large = keep.filter(g => g.n === 11), out = [];
while (small.length || large.length) { out.push(...small.splice(0, 2)); if (large.length) out.push(large.shift()); }
// ids are fixed by the letters, so saved progress survives when puzzles are added or reordered
out.forEach(g => { g.id = require('crypto').createHash('sha1').update(g.rows.join('')).digest('hex').slice(0, 8); });
fs.writeFileSync(path.join(__dirname, '..', 'puzzles', 'grids.json'), '[\n' + out.map(g => JSON.stringify(g)).join(',\n') + '\n]\n');
console.log(out.length, 'grids:', out.filter(g => g.n === 9).length, 'small,', out.filter(g => g.n === 11).length, 'large');
