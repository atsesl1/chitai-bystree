// The same term elsewhere in the PDF is stronger evidence than a spelling heuristic.
export function buildVocabulary(texts) {
  const words = new Set();
  for (const text of texts) {
    if (!text) continue;
    for (const [word] of text.matchAll(/[а-яёa-z]{2,}(?:[-\u2010\u2011][а-яёa-z]{2,})*/giu)) {
      words.add(word.toLowerCase().replace(/[\u2010\u2011]/g, '-'));
    }
  }
  return words;
}

function keepHyphen(left, right, vocabulary) {
  if (vocabulary.has(left + '-' + right)) return true;
  if (vocabulary.has(left + right)) return false;
  if (left === 'камер' || /^(?:де|таки|нибудь|либо)$/.test(right)) return true;
  // Without evidence, retain English compounds and common Russian hyphenated forms.
  if (/^[a-z]/.test(left)) return true;
  if (/^(?:кое|вице|бизнес|онлайн|интернет|блок|мастер|северо|юго|горно|водно|светло|т[её]мно|серо)$/.test(left)) return true;
  if (left === 'из' && /^(?:за|под)$/.test(right)) return true;
  if (left === 'по' && /(?:ски|цки|ьи|ому|ему)$/.test(right)) return true;
  if (/^(?:кто|что|где|когда|как|какой|куда|откуда|почему|зачем)$/.test(left) && /^(?:то|либо|нибудь)$/.test(right)) return true;
  return left === right || (left.length >= 6 && /(?:но|ско|ико|лого)$/.test(left) && right.length > 4 &&
    !/^(?:хозяйств|образ|сть|сти|голет)/.test(right));
}

// Half-open UTF-16 ranges in the original text. For compounds omit only the line break.
export function hyphenJoins(text, vocabulary = buildVocabulary([text])) {
  const ranges = [];
  // Look ahead at the continuation so a word spanning three lines can match twice.
  const wrap = /(?<![\p{L}\p{N}_/@])([А-ЯЁа-яёA-Za-z][а-яёa-z]*)([-\u2010\u2011\u00ad][ \t\u00a0]*\r?\n[ \t\u00a0]*)(?=([А-ЯЁа-яёA-Za-z][а-яёa-z]*)(?![\p{L}\p{N}_/@]))/gu;
  for (const match of text.matchAll(wrap)) {
    const [, first, gap, second] = match;
    const left = first.toLowerCase();
    const right = second.toLowerCase();
    const full = left + right;
    if (!/^(?:[а-яё]+|[a-z]+)$/.test(full)) continue;
    if (right !== second && left === first) continue;
    if (gap[0] !== '\u00ad') {
      if (left.length < 2 || right.length < 2) continue;
      if (!/[аеёиоуыэюяaeiouy]/.test(left) || !/[аеёиоуыэюяaeiouy]/.test(right)) continue;
      if (/^(?:или|and|or)$/.test(right)) continue;
    }
    const keep = gap[0] === '\u2011' || (gap[0] !== '\u00ad' &&
      (right !== second || keepHyphen(left, right, vocabulary)));
    const start = match.index + first.length;
    ranges.push([keep ? start + 1 : start, start + gap.length]);
  }
  return ranges;
}
