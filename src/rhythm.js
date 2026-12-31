export const abbreviation = /^(?:\p{L}|(?:\p{L}\.)+\p{L}|рис|табл|стр|см|напр|др|им|год|гг|обл|акад|проф|ред|тыс|млн|млрд|fig|eq|dr|mr|mrs|prof|vs|al)\.$/iu;
const units = /^(?:мкг|мг|кг|г|мкм|мм|см|км|м|мл|л|га|па|мпа|гц|кг\/га|мг\/кг|mg|kg|ml|mm|cm|hz|°[cс]|%|‰)$/iu;

function weight(word, scientific, paragraphEnd) {
  const token = word.replace(/[»”’"')\]}]+$/u, '');
  const length = token.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  let value = length < 4 ? .84 : length <= 6 ? 1 : 1 + Math.min(.54, (length - 6) * .06);
  const number = /\p{N}/u.test(token);
  const abbreviated = token.endsWith('.') && abbreviation.test(token);
  if (number) value = Math.max(value, 1.12);
  if (scientific) {
    if (number) value += .32;
    else if (abbreviated || /\p{Lu}{2,}/u.test(token) || units.test(token.replace(/[,;:.]$/u, '')) || /[=±≤≥<>≈×]/u.test(token)) value += .26;
  }
  if (paragraphEnd) value += 1;
  else if (/[.!?…]$/u.test(token) && !abbreviated) value += .74;
  else if (/[;:]$/u.test(token)) value += .42;
  else if (/[,–—]$/u.test(token)) value += .26;
  return Math.min(value, 2.1);
}

// Redistribute a page's time budget. Bound both extremes, even in a table of numbers.
export function rhythmFactors(words, mode, paragraphEnds) {
  const factors = new Float64Array(words.length);
  if (mode === 'steady' || words.length < 2) return factors.fill(1);
  let total = 0;
  let min = Infinity;
  let max = 0;
  for (let i = 0; i < words.length; i++) {
    const value = weight(words[i], mode === 'science', paragraphEnds?.has(i));
    factors[i] = value;
    total += value;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  const mean = total / words.length;
  const scale = Math.max(mean, (mean - min) / .34, (max - mean) / 1.05);
  for (let i = 0; i < factors.length; i++) factors[i] = 1 + (factors[i] - mean) / scale;
  return factors;
}

export function groupEnd(start, size, count, starts) {
  let end = start + 1;
  while (end < count && end - start < size && !starts.has(end)) end++;
  return end;
}

// Keep words per minute independent of group size. The ramp spans words, not frames.
export function groupDelay(factors, start, end, speed, step, ramp) {
  let units = 0;
  for (let i = start; i < end; i++, step++) {
    const extra = ramp && step < 8 ? .6 * (1 - step / 8) ** 2 : 0;
    units += factors[i] * (1 + extra);
  }
  return units * 60_000 / speed;
}
