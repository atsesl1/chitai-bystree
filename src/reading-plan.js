import { wordsFrom } from './text.js';

export function newPlan() {
  return { mode: 'book', startPage: 1, startOffset: 0, include: {}, omit: {}, brackets: 'keep', captions: false, headers: false, science: null };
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

export function bracketRanges(text, mode, scientific = false) {
  const ranges = [];
  if (mode === 'keep') return ranges;
  if (scientific) {
    // Restrict numeric citations to positive reference numbers, not measurements or chemical notation.
    for (const match of text.matchAll(/\[([^\[\]]{1,600})\]/gu)) {
      const inner = match[1].trim();
      const before = text.slice(Math.max(0, match.index - 55), match.index);
      const named = /^\p{Lu}[\p{L}\s.,'’…–-]+,\s*(?:18|19|20)\d{2}(?:[a-zа-я]?)(?:$|[;,])/u.test(inner);
      const year = /^(?:18|19|20)\d{2}$/.test(inner) && /\p{Lu}\p{Ll}{2,}\s+$/u.test(before);
      const numeric = /^[1-9]\d{0,2}(?:\s*[,;–—-]\s*[1-9]\d{0,2})*(?:,\s*[сp]\.\s*\d+(?:[–-]\d+)?)?$/iu.test(inner);
      if (!named && !year && !numeric) continue;
      if (/(?:[=<>±+*/]|(?:интервал|отрезок|диапазон|массив|вектор)\p{L}*)\s*$/iu.test(before)) continue;
      if (/\p{N}$/u.test(before) || /^\s*(?:%|°|(?:мм|см|кг|нм|мг|мл|м|г)(?!\p{L}))/iu.test(text.slice(match.index + match[0].length))) continue;
      ranges.push([match.index, match.index + match[0].length]);
    }
  }
  const stack = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') stack.push(i);
    if (text[i] !== ')' || !stack.length) continue;
    const start = stack.pop();
    const inner = text.slice(start + 1, i);
    const citation = scientific
      ? /\p{Lu}[\p{Ll}’'-]+(?:\s+(?:et\s+al\.?|и\s+др\.?|(?:\p{Lu}\.\s*){1,2}))?,?\s*(?:18|19|20)\d{2}(?:[a-zа-я]?)(?=$|[,;:\s])/u.test(inner)
      : /\p{Lu}[\p{L}’'-]+(?:\s+(?:et\s+al\.?|и\s+др\.?))?,?\s+(?:18|19|20)\d{2}(?!\d)/u.test(inner);
    if (mode === 'all' || (citation && !(scientific && /[%°=±]|\d\s*(?:мм|см|кг|нм|мг|мл|м|г\/кг)(?!\p{L})/iu.test(inner)))) {
      ranges.push([start, i + 1]);
    }
  }
  return ranges;
}

export function bookStart(plan) {
  return plan.science?.intro ?? { page: plan.startPage, offset: plan.startOffset };
}

export function includesPage(plan, page) {
  if (plan.mode === 'fragments') return Boolean(plan.include[page]?.length);
  const end = plan.science?.references;
  return page >= bookStart(plan).page && (!end || page < end.page || (page === end.page && end.offset > 0));
}

function preparedGroups({ text, captions = [], headers = [] }, page, plan) {
  if (!includesPage(plan, page)) return [];
  const first = bookStart(plan);
  const last = plan.science?.references;
  const chosen = plan.mode === 'fragments' ? plan.include[page] :
    [[page === first.page ? first.offset : 0, page === last?.page ? last.offset : text.length]];
  const gaps = mergeRanges([
    ...(plan.mode === 'book' ? plan.omit[page] ?? [] : []),
    ...(plan.captions ? captions : []),
    ...(plan.headers ? headers : []),
    ...(plan.mode === 'book' ? plan.science?.abstracts?.[page] ?? [] : []),
    ...(plan.mode === 'book' ? plan.science?.chapters?.[page] ?? [] : []),
    ...bracketRanges(text, plan.brackets, !!plan.science),
  ]);
  return chosen.map(([start, end]) => {
    const parts = [];
    let cursor = start;
    end = Math.min(end, text.length);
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

export function preparedText(layout, page, plan, offsets, continuations) {
  const joins = plan.science?.joins?.[page] ?? [];
  return preparedGroups(layout, page, plan).map(parts => {
    // Only join inside a continuous selection. Neither a manual omission nor a filter may glue two words.
    const pieces = [];
    const joined = new Set();
    const result = parts.map(([start, end]) => {
      let cursor = start;
      let value = '';
      for (const [a, b] of joins) {
        if (a <= cursor || b >= end || !/^[-\u2010\u2011\u00ad]?[ \t\u00a0]*\r?\n[ \t\u00a0]*$/.test(layout.text.slice(a, b))) continue;
        value += layout.text.slice(cursor, a);
        pieces.push([cursor, a]);
        joined.add(b);
        cursor = b;
      }
      pieces.push([cursor, end]);
      return value + layout.text.slice(cursor, end);
    })
      .join(' ').replace(plan.science ? /\s+([,.;:!?])/gu : /[^\S\n]+([,.;:!?])/gu, '$1').trim();
    if (offsets) {
      // Whitespace and soft hyphens can vanish, but visible characters keep their PDF order.
      const positions = [];
      for (const [from, to] of pieces) {
        for (let index = from; index < Math.min(to, layout.text.length); index++) {
          if (!/[\s\u00ad]/.test(layout.text[index])) positions.push(index);
        }
      }
      let i = 0;
      for (const word of wordsFrom(result)) {
        if (continuations && joined.size) {
          for (let j = i + 1; j < i + word.length; j++) {
            if (joined.has(positions[j])) continuations.set(positions[j], offsets.length);
          }
        }
        offsets.push(positions[i]);
        i += word.length;
      }
    }
    return result;
  }).filter(Boolean).join('\n');
}

export function plannedSource(pdf, plan) {
  const selected = plan.mode === 'fragments' ? Object.keys(plan.include).map(Number) : null;
  const firstPage = selected ? selected[0] : bookStart(plan).page;
  const end = !selected && plan.science?.references;
  const lastPage = end ? end.page - Number(!end.offset) : pdf.count;
  const prepared = Boolean(plan.science || selected || firstPage !== 1 || plan.startOffset || plan.headers ||
    plan.captions || plan.brackets !== 'keep' || Object.keys(plan.omit).length);

  async function getPage(page, offsets, continuations) {
    if (!includesPage(plan, page)) return '';
    const layout = await pdf.getLayout(page, !!plan.headers);
    if (prepared) return preparedText(layout, page, plan, offsets, continuations);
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
    const continuations = new Map();
    const content = await getPage(page, offsets, continuations);
    return { tokens: /[\p{L}\p{N}]/u.test(content) ? wordsFrom(content) : [], offsets, continuations };
  }

  // Sample the body once, so a sparse title page doesn't set the pace for a long book.
  async function typicalPage() {
    const counts = [];
    for (const part of [0.25, 0.5, 0.75]) {
      const number = firstPage + Math.floor((lastPage - firstPage) * part);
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
    title: pdf.title, count: pdf.count, pdf: true, prepared, firstPage, lastPage, getPage, scientific: !!plan.science,
    includesPage: page => includesPage(plan, page),
    async getWords(page) {
      if (!selected) {
        const data = await readWords(page);
        const totals = plan.science?.totals;
        if (totals && totals[page] - totals[page - 1] === data.tokens.length) {
          return { ...data, before: totals[page - 1], total: totals.at(-1) };
        }
        if (lastPage - firstPage > 10 && data.tokens.length && page < lastPage) {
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
