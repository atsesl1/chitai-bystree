export function newPlan() {
  return { mode: 'book', startPage: 1, startOffset: 0, include: {}, omit: {}, brackets: 'keep', captions: false };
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

export function preparedText({ text, captions }, page, plan) {
  if (!includesPage(plan, page)) return '';
  const chosen = plan.mode === 'fragments' ? plan.include[page] :
    [[page === plan.startPage ? plan.startOffset : 0, text.length]];
  const gaps = mergeRanges([
    ...(plan.mode === 'book' ? plan.omit[page] ?? [] : []),
    ...(plan.captions ? captions : []),
    ...(plan.brackets === 'keep' ? [] : bracketRanges(text, plan.brackets)),
  ]);
  return chosen.map(([start, end]) => {
    const parts = [];
    let cursor = start;
    for (const [from, to] of gaps) {
      if (to <= cursor) continue;
      if (from >= end) break;
      if (from > cursor) parts.push(text.slice(cursor, from));
      cursor = Math.max(cursor, to);
    }
    if (cursor < end) parts.push(text.slice(cursor, end));
    return parts.join(' ').replace(/[^\S\n]+([,.;:!?])/gu, '$1').trim();
  }).filter(Boolean).join('\n');
}

export function plannedSource(pdf, plan) {
  const firstPage = plan.mode === 'book' ? plan.startPage : Number(Object.keys(plan.include)[0]);
  return {
    title: pdf.title, count: pdf.count, pdf: true, prepared: true, firstPage,
    includesPage: page => includesPage(plan, page),
    async getPage(page) { return preparedText(await pdf.getLayout(page), page, plan); },
  };
}
