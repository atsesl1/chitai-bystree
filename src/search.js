// The navigation index replaces its page objects when the reading plan changes.
const cache = new WeakMap();

function fold(text) {
  return text.replaceAll('İ', 'I').toLowerCase().replaceAll('ё', 'е').replace(/[‐‑]/gu, '-');
}

function indexText(text, tokens, offsets) {
  const starts = [];
  let shown = '';
  for (let i = 0; i < tokens.length; i++) {
    // A hard line break after a hyphen is discretionary in PDF text. Keep
    // the anchor of the first token even if a query starts in its second half.
    const wrap = i && /^\p{L}/u.test(tokens[i]) && /[\-‐‑\u00ad]\s*\n\s*$/u.test(
      text.slice(offsets[i - 1], offsets[i])) && /\p{L}[-‐‑]?$/u.test(shown);
    if (wrap) {
      shown = shown.replace(/[-‐‑]$/u, '');
    } else {
      if (shown) shown += ' ';
      starts.push({ at: shown.length, offset: offsets[i] });
    }
    shown += tokens[i].replaceAll('\u00ad', '').normalize('NFC');
  }
  return { shown, folded: fold(shown), starts };
}

function views(data) {
  if (cache.has(data)) return cache.get(data);
  const { text = '', tokens = [], offsets = [] } = data;
  const raw = [], positions = [];
  for (const word of text.matchAll(/\S+/gu)) {
    raw.push(word[0]);
    positions.push(word.index);
  }
  const original = indexText(text, raw, positions);
  const reading = indexText(text, tokens, offsets);
  const result = { original, reading };
  cache.set(data, result);
  return result;
}

function* matches(view, needle, page, included) {
  const { shown, folded, starts } = view;
  let word = 0;
  for (let at = folded.indexOf(needle); at !== -1; at = folded.indexOf(needle, at + needle.length)) {
    while (starts[word + 1]?.at <= at) word++;
    const end = at + needle.length;
    yield {
      page, offset: starts[word].offset, included,
      before: (at > 55 ? '…' : '') + shown.slice(Math.max(0, at - 55), at),
      match: shown.slice(at, end),
      after: shown.slice(end, end + 68) + (end + 68 < shown.length ? '…' : ''),
    };
  }
}

export function* searchBook(pages, query) {
  const needle = fold(query.normalize('NFC').replace(/[-‐‑\u00ad][ \t]*\r?\n\s*/gu, '')
    .replaceAll('\u00ad', '').replace(/\s+/gu, ' ').trim());
  if (!needle) return;
  for (const data of pages) {
    const { original, reading } = views(data);
    // Merge ordered streams lazily, preferring the exact reading anchor for
    // duplicate hits. Separate occurrences inside one word remain distinct.
    const prepared = matches(reading, needle, data.page, true);
    let next = prepared.next().value;
    for (const hit of matches(original, needle, data.page, false)) {
      while (next && next.offset < hit.offset) {
        yield next;
        next = prepared.next().value;
      }
      if (next?.offset === hit.offset) {
        yield next;
        next = prepared.next().value;
      } else yield hit;
    }
    if (next) yield next;
    yield* prepared;
  }
}
