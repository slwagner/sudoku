// Adds the filler's output to puzzles/grids.json: node make/collect.js new.jsonl ...
// Grids already in puzzles/grids.json stay where they are, so puzzle numbers on a phone never change; new ones go on the end.
// A new grid is left out if it uses a word in make/skip.txt, has two words from the same root, or shares a word of five letters or more with a grid already kept.
const fs = require('fs'), path = require('path'), { clash } = require('./roots.js');
const file = path.join(__dirname, '..', 'puzzles', 'grids.json');
const skip = new Set(fs.readFileSync(path.join(__dirname, 'skip.txt'), 'utf8').split(/\s+/).filter(Boolean));
const wordsOf = g => { const out = []; for (const line of [...g.rows, ...g.rows.map((_, c) => g.rows.map(r => r[c]).join(''))]) for (const w of line.split('#')) if (w.length > 1) out.push(w); return out; };
const out = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [], seen = new Set(), have = new Set(out.map(g => g.rows.join('')));
for (const g of out) wordsOf(g).forEach(w => seen.add(w));
const before = out.length;
for (const f of process.argv.slice(2)) for (const line of fs.readFileSync(f, 'utf8').trim().split('\n')) {
  if (!line) continue; const g = JSON.parse(line), words = wordsOf(g);
  if (have.has(g.rows.join('')) || words.some(w => skip.has(w) || (w.length >= 5 && seen.has(w))) || clash(words)) continue;
  words.forEach(w => seen.add(w)); have.add(g.rows.join(''));
  // the id is fixed by the letters, so saved progress stays with its puzzle
  out.push({ n: g.n, rows: g.rows, id: require('crypto').createHash('sha1').update(g.rows.join('')).digest('hex').slice(0, 8) });
}
fs.writeFileSync(file, '[\n' + out.map(g => JSON.stringify(g)).join(',\n') + '\n]\n');
console.log(out.length - before, 'added;', out.length, 'grids:', out.filter(g => g.n === 9).length, 'small,', out.filter(g => g.n === 11).length, 'large');
