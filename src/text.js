const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const wordCharacter = /[\p{L}\p{N}]/u;

export function wordsFrom(text) {
  return text.replace(/\u00ad/g, '').trim().match(/\S+/gu) ?? [];
}

// A single newline in a PDF is usually a wrapped line, not a paragraph break.
export function pageTokens(text) {
  if (!wordCharacter.test(text)) return { tokens: [] };
  const paragraphs = text.split(/\r?\n[^\S\r\n]*\r?\n|\u2029/u);
  if (paragraphs.length === 1) return { tokens: wordsFrom(text) };
  const tokens = [];
  const paragraphEnds = new Set();
  for (const paragraph of paragraphs) {
    const words = wordsFrom(paragraph);
    if (!words.length) continue;
    if (tokens.length) paragraphEnds.add(tokens.length - 1);
    for (const word of words) tokens.push(word);
  }
  return { tokens, paragraphEnds };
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
