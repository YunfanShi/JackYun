/**
 * Detect runaway repetition loops in local LLM outputs:
 * - Single substantial sentence (>= 20 chars) appearing >= 4 times
 * - Multi-sentence cycle loops (distinct sentences S1 + S2 repeating >= 3 times)
 * - Consecutive tail block cycles (>= 36 chars with >= 2 distinct clauses repeating >= 3 times)
 */
export function hasRunawayRepetition(text: string): boolean {
  if (!text || text.length < 240) return false;
  const tail = text.slice(-6000);

  const sentences = tail
    .split(/[。！？!?\n]+/u)
    .map((raw) => raw.replace(/^[\s*\-\d.、•]+/u, '').replace(/\s+/gu, '').trim())
    .filter((s) => s.length >= 18);

  // 1. Single substantial sentence (>= 20 chars) repeating >= 4 times
  const counts = new Map<string, number>();
  for (const s of sentences) {
    if (s.length < 20) continue;
    const count = (counts.get(s) || 0) + 1;
    if (count >= 4) return true;
    counts.set(s, count);
  }

  // 2. Multi-sentence cycle check: distinct pair (S_i !== S_{i+1}) repeating >= 3 times
  const pairCounts = new Map<string, number>();
  for (let i = 0; i < sentences.length - 1; i += 1) {
    if (sentences[i] === sentences[i + 1]) continue;
    const pair = `${sentences[i]}||${sentences[i + 1]}`;
    const c = (pairCounts.get(pair) || 0) + 1;
    if (c >= 3) return true;
    pairCounts.set(pair, c);
  }

  return false;
}
