import { abbreviation } from './rhythm.js';

const sentences = new Intl.Segmenter('ru', { granularity: 'sentence' });

export function sentenceStarts(tokens, paragraphEnds) {
  const starts = new Set();
  // Treat an ellipsis like a period without changing the original token offsets.
  const text = tokens.join(' ').replaceAll('…', '.');
  let word = 0;
  let offset = 0;
  for (const { index, segment } of sentences.segment(text)) {
    while (offset < index + segment.length) {
      if (!word || paragraphEnds?.has(word - 1) || (offset === index && !abbreviation.test(tokens[word - 1]))) {
        starts.add(word);
      }
      offset += tokens[word++].length + 1;
    }
  }
  return starts;
}

function breaksBetween(left, right) {
  return left.paragraphEnds?.has(left.tokens.length - 1) ||
    sentenceStarts([left.tokens.at(-1), ...right.tokens.slice(0, 2)]).has(1);
}

// A page's first word is a candidate only after checking the preceding readable page.
export async function sentenceTarget(source, page, pageData, index, direction, getPage, isCurrent) {
  const first = source.firstPage ?? 1;
  const last = source.lastPage ?? source.count;
  const forward = direction > 0;
  const step = forward ? 1 : -1;
  let remaining = direction < 0 ? 2 : 1;
  let adjacent = null;
  for (let number = page; number >= first && number <= last; number += step) {
    if (source.includesPage && !source.includesPage(number)) continue;
    const data = number === page ? pageData : await getPage(number);
    if (!isCurrent()) return null;
    if (!data.tokens.length) continue;

    const head = { number, data, start: 0 };
    if (adjacent && (forward ? breaksBetween(adjacent.data, data) : breaksBetween(data, adjacent.data))) {
      if (--remaining === 0) return forward ? head : adjacent;
    }
    const starts = sentenceStarts(data.tokens, data.paragraphEnds);
    let position = forward ? 1 : data.tokens.length - 1;
    if (number === page) position = forward ? index + 1 : index;
    for (let start = position; start > 0 && start < data.tokens.length; start += step) {
      if (starts.has(start) && --remaining === 0) return { number, data, start };
    }
    adjacent = head;
  }
  return forward ? null : adjacent;
}
