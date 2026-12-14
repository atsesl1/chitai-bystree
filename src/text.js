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
  const start = letters.findIndex(letter => wordCharacter.test(letter));
  const end = letters.findLastIndex(letter => wordCharacter.test(letter));
  const index = start < 0 ? 0 : start + Math.floor((end - start) / 3);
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
