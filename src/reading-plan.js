import { wordsFrom } from './text.js';

export function newPlan() {
  return { mode: 'book', startPage: 1, startOffset: 0, include: {}, omit: {}, brackets: 'keep', captions: false, headers: false };
}

export function introEnd(text) {
  const heading = /(?:^|\n)[ \t]*(?:введение|introduction)[ \t]*\r?\n\s*/iu.exec(text);
  return heading ? heading.index + heading[0].length : -1;
}

export function mergeRanges(ranges) {
  const merged = [];
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else if (end > start) merged.push([start, end]);
  }
  return merged;
}

function bracketRanges(text, mode) {
  const ranges = [];
  const stack = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') stack.push(i);
    if (text[i] !== ')' || !stack.length) continue;
    const start = stack.pop();
    const inner = text.slice(start + 1, i);
    if (mode === 'all' || /\p{Lu}[\p{L}’'-]+(?:\s+(?:et\s+al\.?|и\s+др\.?))?,?\s+(?:18|19|20)\d{2}(?!\d)/u.test(inner)) {
      ranges.push([start, i + 1]);
    }
  }
  return ranges;
}

export function includesPage(plan, page) {
  return plan.mode === 'fragments' ? Boolean(plan.include[page]?.length) : page >= plan.startPage;
}

function preparedGroups({ text, captions = [], headers = [] }, page, plan) {
  if (!includesPage(plan, page)) return [];
  const chosen = plan.mode === 'fragments' ? plan.include[page] :
    [[page === plan.startPage ? plan.startOffset : 0, text.length]];
  const gaps = mergeRanges([
    ...(plan.mode === 'book' ? plan.omit[page] ?? [] : []),
    ...(plan.captions ? captions : []),
    ...(plan.headers ? headers : []),
    ...(plan.brackets === 'keep' ? [] : bracketRanges(text, plan.brackets)),
  ]);
  return chosen.map(([start, end]) => {
    const parts = [];
    let cursor = start;
    for (const [from, to] of gaps) {
      if (to <= cursor) continue;
      if (from >= end) break;
      if (from > cursor) parts.push([cursor, from]);
      cursor = Math.max(cursor, to);
    }
    if (cursor < end) parts.push([cursor, end]);
    return parts;
  });
}

export function preparedRanges(layout, page, plan) {
  return preparedGroups(layout, page, plan).flat();
}

export function preparedText(layout, page, plan, offsets) {
  return preparedGroups(layout, page, plan).map(parts => {
    const result = parts.map(([start, end]) => layout.text.slice(start, end))
      .join(' ').replace(/[^\S\n]+([,.;:!?])/gu, '$1').trim();
    if (offsets) {
      // Whitespace and soft hyphens can vanish, but visible characters keep their PDF order.
      const positions = [];
      for (const [from, to] of parts) {
        for (let index = from; index < Math.min(to, layout.text.length); index++) {
          if (!/[\s\u00ad]/.test(layout.text[index])) positions.push(index);
        }
      }
      let i = 0;
      for (const word of wordsFrom(result)) {
        offsets.push(positions[i]);
        i += word.length;
      }
    }
    return result;
  }).filter(Boolean).join('\n');
}

export function plannedSource(pdf, plan) {
  const selected = plan.mode === 'fragments' ? Object.keys(plan.include).map(Number) : null;
  const firstPage = selected ? selected[0] : plan.startPage;
  const prepared = Boolean(selected || firstPage !== 1 || plan.startOffset || plan.headers ||
    plan.captions || plan.brackets !== 'keep' || Object.keys(plan.omit).length);

  async function getPage(page, offsets) {
    const layout = await pdf.getLayout(page, !!plan.headers);
    if (prepared) return preparedText(layout, page, plan, offsets);
    // Preserve the exact tokenization of unfiltered 1.x bookmarks.
    if (offsets) {
      for (const match of layout.text.matchAll(/\S+/gu)) {
        if (/[^\u00ad]/u.test(match[0])) offsets.push(match.index);
      }
    }
    return layout.text;
  }

  async function readWords(page) {
    const offsets = [];
    const content = await getPage(page, offsets);
    return { tokens: /[\p{L}\p{N}]/u.test(content) ? wordsFrom(content) : [], offsets };
  }

  // Sample the body once, so a sparse title page doesn't set the pace for a long book.
  async function typicalPage() {
    const counts = [];
    for (const part of [0.25, 0.5, 0.75]) {
      const number = firstPage + Math.floor((pdf.count - firstPage) * part);
      const data = await readWords(number).catch(() => null);
      if (data?.tokens.length) counts.push(data.tokens.length);
    }
    return counts.sort((a, b) => a - b)[Math.floor(counts.length / 2)];
  }
  let typical;
  let selection;
  async function measureSelection() {
    const pages = new Map();
    let total = 0;
    for (const number of selected) {
      // Bad pages should surface at their own position, not block the rest of the selection.
      const data = await readWords(number).catch(error => ({ tokens: [], error }));
      data.before = total;
      total += data.tokens.length;
      pages.set(number, data);
    }
    for (const data of pages.values()) data.total = total;
    return pages;
  }
  return {
    title: pdf.title, count: pdf.count, pdf: true, prepared, firstPage, getPage,
    includesPage: page => includesPage(plan, page),
    async getWords(page) {
      if (!selected) {
        const data = await readWords(page);
        if (pdf.count - firstPage > 10 && data.tokens.length && page < pdf.count) {
          typical ??= typicalPage();
          data.typical = await typical;
        }
        return data;
      }
      selection ??= measureSelection();
      const data = (await selection).get(page);
      if (data.error) {
        selection = null;
        throw data.error;
      }
      return data;
    },
  };
}
