// True when two answers come from the same root (FAILS / FAILED, USE / USAGE, ATE / EATEN), so they should not share a puzzle.
const stem = w => { for (const s of ['ING', 'EST', 'ERS', 'AGE', 'ED', 'ES', 'ER', 'LY', 'S', 'D', 'R', 'E']) if (w.endsWith(s) && w.length - s.length >= 2) return w.slice(0, -s.length); return w; };
const groups = ['ATE EAT EATS EATEN EATER', 'WAS WERE ARE', 'TAKE TAKES TOOK TAKEN MISTOOK', 'OVA OVUM', 'RAN RUN RUNS', 'SAW SEE SEEN SEES', 'DID DOES DONE', 'GOT GET GETS', 'WENT GOES', 'HAD HAS HAVE', 'LED LEAD', 'MET MEET MEETS', 'FED FEED', 'WON WIN WINS', 'SAT SIT SITS', 'LAY LIE LAIN', 'TORE TEAR TORN', 'WORE WEAR', 'MEN MAN', 'IDEA IDEAS IDEAL IDEALLY', 'DYE DYES DYED', 'OWE OWES OWED', 'DIE DIES DIED', 'TIE TIES TIED', 'TRY TRIES TRIED', 'EYE EYES EYED EYELID', 'SOLD SELL SELLS', 'HELD HOLD HOLDS', 'TOLD TELL', 'SENT SEND SENDS', 'KEPT KEEP', 'DEALT DEAL', 'FELT FEEL', 'LEFT LEAVE', 'GAVE GIVE', 'CAME COME', 'ROSE RISE RISES RISEN AROSE ARISE ARISES', 'IRE IRATE', 'TWO TWIN TWINS TWICE TWELVE', 'DREW DRAW', 'GREW GROW GROWN', 'KNEW KNOW', 'BEGAN BEGIN BEGUN', 'TROD TREAD'].map(g => g.split(' '));
function sameRoot(a, b) {
  if (a === b) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (stem(a) === stem(b) && stem(a).length >= 2) return true;
  if (s.length >= 3 && l.startsWith(s) && l.length - s.length <= 4) return true;
  if (s.length >= 4 && l.includes(s)) return true;
  if (s.length >= 3 && ['RE', 'UN', 'DE', 'MIS', 'DIS', 'OUT', 'PRE'].some(p => l === p + s)) return true; // RENEW / NEW, RESET / SET
  if (stem(s).length >= 3 && l.includes(stem(s)) && l.length - stem(s).length <= 4 && (l.startsWith(stem(s)) || s.length >= 5)) return true;
  return groups.some(g => g.includes(a) && g.includes(b));
}
const clash = words => { for (let i = 0; i < words.length; i++) for (let j = i + 1; j < words.length; j++) if (sameRoot(words[i], words[j])) return [words[i], words[j]]; return null; };
module.exports = { sameRoot, clash };
