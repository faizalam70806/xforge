// Finds "cht" in "CarHasTests": the letters in their order, best at the start of a word.

export interface Match {
  score: number;
  /** The positions of the letters that fit. */
  hits: number[];
}

export function fuzzy(query: string, text: string): Match | undefined {
  const wanted = query.toLowerCase().replace(/\s+/g, '');
  if (!wanted) return { score: 0, hits: [] };
  const lower = text.toLowerCase();
  const long = text.length / 20;
  // The start of a word in one piece is what somebody means most of the time.
  let whole = -1;
  for (let at = lower.indexOf(wanted); at >= 0; at = lower.indexOf(wanted, at + 1)) if (whole < 0 || (isStart(text, at) && !isStart(text, whole))) whole = at;
  const piece: Match | undefined = whole < 0 ? undefined : { score: (isStart(text, whole) ? 100 - Math.min(whole, 40) : 6 * wanted.length) - long, hits: Array.from(wanted, (_, i) => whole + i) };
  if (piece && isStart(text, whole)) return piece;
  const hits: number[] = [];
  let score = 0;
  let from = 0;
  for (const letter of wanted) {
    let at = lower.indexOf(letter, from);
    if (at < 0) return piece;
    // The start of a later word is better than the middle of this one.
    for (let next = at; next >= 0; next = lower.indexOf(letter, next + 1)) {
      if (!isStart(text, next)) continue;
      if (rest(lower, next + 1, wanted.slice(hits.length + 1))) at = next;
      break;
    }
    score += isStart(text, at) ? 8 : at === from && hits.length ? 4 : 1;
    hits.push(at);
    from = at + 1;
  }
  score -= long;
  return piece && piece.score >= score ? piece : { score, hits };
}

const isStart = (text: string, at: number): boolean => at === 0 || /[^A-Za-z0-9]/.test(text[at - 1]) || (/[A-Z]/.test(text[at]) && /[a-z0-9]/.test(text[at - 1]));

function rest(text: string, from: number, letters: string): boolean {
  for (const letter of letters) {
    from = text.indexOf(letter, from) + 1;
    if (!from) return false;
  }
  return true;
}
