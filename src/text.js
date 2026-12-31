import { abbreviation } from './rhythm.js';

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const wordCharacter = /[\p{L}\p{N}]/u;

export function wordsFrom(text) {
  return text.replace(/\u00ad/g, '').trim().match(/\S+/gu) ?? [];
}

// PDF lines usually wrap mid-sentence. Keep a break for a new speaker, a
// sentence ending at the margin or a blank line. Never change word offsets.
export function pageTokens(text) {
  if (!wordCharacter.test(text)) return { tokens: [] };
  if (!/[\n\u2029]/u.test(text)) return { tokens: wordsFrom(text) };
  const tokens = [];
  const paragraphEnds = new Set();
  let blank = false;
  for (const line of text.replaceAll('\u2029', '\n\n').split('\n')) {
    const words = wordsFrom(line);
    if (!words.length) { blank = true; continue; }
    const previous = tokens.at(-1);
    const dialogue = /^[—–](?:$|[«“„\p{Lu}])/u.test(words[0]);
    if (previous && (blank || dialogue || (/[.!?…][»”"]?$/u.test(previous) &&
      !abbreviation.test(previous) && /^[«“„\p{Lu}\d]/u.test(words[0])))) paragraphEnds.add(tokens.length - 1);
    blank = false;
    for (const word of words) tokens.push(word);
  }
  return paragraphEnds.size ? { tokens, paragraphEnds } : { tokens };
}

export function focusWord(word) {
  const letters = Array.from(graphemes.segment(word), ({ segment }) => segment);
  // Center the whole token, including quotes. Keep the guide on one letter or digit.
  const middle = (letters.length - 1) / 2;
  let index = Math.ceil(middle);
  for (let i = Math.floor(middle); i >= 0; i--) {
    const right = letters.length - 1 - i;
    if (wordCharacter.test(letters[right])) { index = right; break; }
    if (wordCharacter.test(letters[i])) { index = i; break; }
  }
  return [
    letters.slice(0, index).join(''),
    letters[index] ?? '',
    letters.slice(index + 1).join(''),
  ];
}

export function clampSpeed(value) {
  const speed = Number(value) || 250;
  return Math.min(800, Math.max(100, Math.round(speed / 25) * 25));
}

export function textSource(text, title) {
  return { title, count: 1, getPage: () => Promise.resolve(text) };
}
