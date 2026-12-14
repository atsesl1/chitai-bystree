import { buildVocabulary, hyphenJoins } from './hyphens.js';
import { chapterReferences, detectSections } from './sections.js';
import { preparedText } from './reading-plan.js';
import { wordsFrom } from './text.js';

// Keep raw text in the PDF's page cache. Only coordinates go into the saved profile.
export async function analyzeScience(pdf, signal, progress = () => {}) {
  const layouts = [];
  let original = 0;
  let lastYield = performance.now();
  for (let page = 1; page <= pdf.count; page++) {
    signal.throwIfAborted();
    const layout = await pdf.getLayout(page, true);
    signal.throwIfAborted();
    layouts.push(layout);
    original += wordsFrom(layout.text).length;
    if (performance.now() - lastYield > 45 || page === pdf.count) {
      progress(page);
      await new Promise(resolve => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
  }
  signal.throwIfAborted();
  const texts = layouts.map(layout => layout.text);
  const vocabulary = buildVocabulary(texts);
  const joins = {};
  texts.forEach((text, i) => {
    const ranges = hyphenJoins(text, vocabulary);
    if (ranges.length) joins[i + 1] = ranges;
  });
  const sections = detectSections(texts);
  const { ranges: chapters, count: chapterCount } = chapterReferences(texts);
  return { layouts, original, joins, chapters, chapterCount, ...sections };
}

export function endsAfter(end, page, offset) {
  return end && (end.page > page || (end.page === page && end.offset > offset));
}

export function scientificPlan(plan, analysis) {
  if (plan.science) return structuredClone(plan);
  const { brackets, captions, headers } = plan;
  const book = plan.mode === 'book';
  const fromStart = plan.startPage === 1 && !plan.startOffset;
  return {
    ...plan, brackets: brackets === 'all' ? 'all' : 'sources', headers: true, captions: true,
    science: {
      intro: book && fromStart ? analysis.intro : null,
      references: book && endsAfter(analysis.references, plan.startPage, plan.startOffset) ? analysis.references : null,
      chapters: null,
      abstracts: book && Object.keys(analysis.abstracts).length ? analysis.abstracts : null,
      joins: Object.keys(analysis.joins).length ? analysis.joins : null,
      before: { brackets, captions, headers: !!headers },
    },
  };
}

export function withoutScience(plan) {
  return { ...plan, ...plan.science.before, science: null };
}

export function scienceSummary(layouts, plan) {
  let total = 0;
  const totals = [0];
  let firstPage;
  let excerpt = '';
  for (const [index, layout] of layouts.entries()) {
    const text = preparedText(layout, index + 1, plan);
    const words = /[\p{L}\p{N}]/u.test(text) ? wordsFrom(text) : [];
    total += words.length;
    totals.push(total);
    if (!firstPage && words.length) {
      firstPage = index + 1;
      excerpt = words.slice(0, 16).join(' ').slice(0, 160);
      if (words.length > 16 || excerpt.length === 160) excerpt = excerpt.replace(/[,;:.]+$/, '') + '…';
    }
  }
  return { total, totals, firstPage, excerpt };
}
