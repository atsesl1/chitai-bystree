import { buildVocabulary, hyphenJoins } from './hyphens.js';
import { chapterReferences, detectSections, fictionSections } from './sections.js';
import { newPlan, pageJoin, preparedText, splitCitations } from './reading-plan.js';
import { fictionMargins } from './fiction-margins.js';
import { fictionNotes } from './pdf-text.js';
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
  const fiction = fictionSections(texts);
  fiction.running = fictionMargins(layouts);
  fiction.footnotes = {};
  for (const [i, layout] of layouts.entries()) {
    const notes = fictionNotes(layout);
    if (notes.length) fiction.footnotes[i + 1] = notes;
  }
  const studyHeading = /^(?:лабораторная|практическая) работа\s*№?\s*\d/imu;
  if (chapterCount || texts.some(text => studyHeading.test(text)) ||
      /^(?:doi\s*:|аннотация\s*[:.]|abstract\s*[:.]|ключевые слова\s*:)/imu.test(texts.slice(0, 8).join('\n'))) {
    fiction.suggested = false;
  }
  // Discard a translated title/credit block only when both the preceding
  // numbered list (or author contact) and the following abstract are known.
  for (const [page, ranges] of Object.entries(sections.abstracts)) {
    const text = texts[page - 1];
    for (const range of ranges) {
      const start = range[0];
      const prefix = text.slice(0, start);
      if (!/^(?:abstract|summary)/iu.test(text.slice(start))) continue;
      const end = chapters[page]?.find(([,b]) => b < start)?.[1];
      const contact = /^Автор(?:ы)?:[^\n]*\n[^\n]*@[\w.-]+[^\n]*\n/imu.exec(prefix);
      const from = end ?? contact?.index;
      if (from == null) continue;
      const title = prefix.slice(from).trim();
      if (title.length < 450 && title.split('\n').length <= 9 && /[a-z]{4}/iu.test(title) &&
          !/^(?:\d+[.)]|глава |chapter )/imu.test(title) && !/[?!]/u.test(title)) range[0] = from;
    }
  }
  const blocks = key => Object.fromEntries(layouts.flatMap((layout, i) =>
    layout[key]?.length ? [[i + 1, layout[key]]] : []));
  fiction.illustrations = blocks('illustrations');
  fiction.pageSplits = {};
  if (fiction.suggested && Object.keys(fiction.running).length) {
    // Some OCR layers drop the hyphen entirely. Require the complete word in
    // this book and reject either half if it also stands alone mid-line.
    const middle = new Set('по за из на во от со под над до для без при не ни'.split(' '));
    for (const text of texts) {
      for (const [, word] of text.matchAll(/\S[ \t]+([а-яё]{2,})(?=[,.!?;:]?[ \t]+\S)/giu)) middle.add(word.toLowerCase());
    }
    const confirm = (a,b) => a.length >= 2 && b.length >= 2 && a.length + b.length >= 6 &&
      /^[а-яё]+$/iu.test(a + b) &&
      vocabulary.has(a.toLowerCase() + b) && !middle.has(a.toLowerCase()) && !middle.has(b);
    const plan = fictionPlan(newPlan(), { fiction, joins });
    for (let n = 1; n < layouts.length; n++) {
      const pair = pageJoin(layouts[n - 1], layouts[n], n, plan, confirm);
      if (pair) fiction.pageSplits[n] = { offset: pair.offset, from: pair.from, until: pair.until };
    }
  }
  return {
    layouts, original, joins, chapters, chapterCount, ...sections,
    tables: blocks('tables'), footnotes: blocks('footnotes'), citations: splitCitations(layouts), fiction,
  };
}

export function endsAfter(end, page, offset) {
  return end && (end.page > page || (end.page === page && end.offset > offset));
}

export function scientificPlan(plan, analysis) {
  if (plan.science?.fiction) plan = withoutScience(plan);
  // Only upgrade a previously saved profile in the draft that the reader can cancel.
  const next = structuredClone(plan);
  const blocks = structuredClone({ tables: analysis.tables ?? {}, footnotes: analysis.footnotes ?? {}, scripts: true });
  if (next.science) {
    if (next.science.tables == null && next.science.references && analysis.references &&
        endsAfter(analysis.references, plan.startPage, plan.startOffset)) {
      next.science.references = analysis.references;
    }
    next.science = { ...blocks, ...next.science };
    return next;
  }
  const { brackets, captions, headers } = plan;
  const book = plan.mode === 'book';
  const fromStart = plan.startPage === 1 && !plan.startOffset;
  return {
    ...next, brackets: brackets === 'all' ? 'all' : 'sources', headers: true, captions: true,
    science: {
      ...blocks,
      fiction: false,
      citations: analysis.citations,
      intro: book && fromStart ? analysis.intro : null,
      references: book && endsAfter(analysis.references, plan.startPage, plan.startOffset) ? analysis.references : null,
      chapters: book && analysis.chapterCount ? analysis.chapters : null,
      abstracts: book && Object.keys(analysis.abstracts).length ? analysis.abstracts : null,
      joins: Object.keys(analysis.joins).length ? analysis.joins : null,
      before: { brackets, captions, headers: !!headers },
    },
  };
}

export function fictionPlan(plan, analysis) {
  const previous = plan.science?.fiction ? plan.science : null;
  if (previous?.running) return structuredClone(plan);
  const { brackets, captions, headers } = plan.science?.before ?? plan;
  const book = plan.mode === 'book';
  const fromStart = book && plan.startPage === 1 && !plan.startOffset;
  const { intro, end, running, footnotes, illustrations } = analysis.fiction;
  return {
    ...structuredClone(plan),
    ...(!previous && { brackets: 'keep', captions: false, headers: true }),
    science: {
      fiction: true, scripts: true, before: { brackets, captions, headers: !!headers },
      intro: fromStart ? intro : null,
      references: book && endsAfter(end, plan.startPage, plan.startOffset) ? end : null,
      chapters: null, abstracts: null, tables: {}, running, pageSplits: analysis.fiction.pageSplits,
      footnotes: structuredClone(footnotes),
      illustrations: structuredClone(illustrations),
      joins: previous && !previous.joins && Object.keys(analysis.joins).length ? null : analysis.joins,
    },
  };
}

export function withoutScience(plan) {
  return { ...plan, ...plan.science.before, science: null };
}

// Old fiction bookmarks used unfiltered PDF offsets, too. Never silently
// move someone who was already reading the commentary back to chapter one.
export function upgradeFiction(plan, position, data) {
  const next = fictionPlan(plan, data);
  const { references } = next.science;
  if (position && references && !endsAfter(references, position.page, position.offset ?? 0)) {
    next.science.references = null;
  }
  const stats = scienceSummary(data.layouts, next);
  if (!stats.total) return null;
  next.science.totals = stats.totals;
  if (position && Number.isSafeInteger(position.offset)) {
    const { page, offset } = position;
    const join = pageJoin(data.layouts[page - 2], data.layouts[page - 1], page - 1, next);
    if (join && offset >= join.from && offset < join.until) {
      position = { ...position, page: page - 1, offset: join.offset };
    }
  }
  return { plan: next, position };
}

export function scienceSummary(layouts, plan) {
  let total = 0;
  const totals = [0];
  let firstPage;
  let lastPage;
  let excerpt = '';
  for (const [index, layout] of layouts.entries()) {
    const text = preparedText(plan.science?.fiction ? pageLayout(layouts, index + 1) : layout, index + 1, plan);
    const words = /[\p{L}\p{N}]/u.test(text) ? wordsFrom(text) : [];
    total += words.length;
    totals.push(total);
    if (words.length) lastPage = index + 1;
    if (!firstPage && words.length) {
      firstPage = index + 1;
      if (plan.science?.fiction) {
        const first = Array.from(text.matchAll(/\S+/gu)).slice(0, 16).at(-1);
        excerpt = text.slice(0, first.index + first[0].length).replace(/\u00ad/gu, '').slice(0, 160);
      } else {
        excerpt = words.slice(0, 16).join(' ').slice(0, 160);
      }
      if (words.length > 16 || excerpt.length === 160) excerpt = excerpt.replace(/[,;:.]+$/, '') + '…';
    }
  }
  return { total, totals, firstPage, lastPage, excerpt };
}

export function pageLayout(layouts, page) {
  return { ...layouts[page - 1], previous: layouts[page - 2], next: layouts[page] };
}
