import { buildVocabulary, hyphenJoins } from './hyphens.js';
import { chapterReferences, detectSections, fictionSections } from './sections.js';
import { joinedAnchor, newPlan, pageJoin, preparedText, splitCitations } from './reading-plan.js';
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
  const front = texts.slice(0, 8).join('\n');
  if (chapterCount || texts.some(text => studyHeading.test(text)) ||
      /^(?:doi\s*:|ключевые слова\s*:|key\s*words\s*:)/imu.test(front) ||
      sections.referenceCount && /^(?:аннотация|abstract)\s*[:.]/imu.test(front)) {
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
  if (fiction.suggested) {
    // Some OCR layers drop the hyphen entirely. Require the complete word in
    // this book and reject either half if it also stands alone mid-line.
    const middle = new Set('по за из на во от со под над до для без при не ни об ко бы же ли мы вы он их но да то уж как так или она это все'.split(' '));
    for (const text of texts) {
      for (const [, word] of text.matchAll(/\S[ \t]+([а-яё]{2,})(?=[,.!?;:]?[ \t]+\S)/giu)) middle.add(word.toLowerCase());
    }
    const confirm = (a,b) => a.length >= 2 && b.length >= 2 && a.length + b.length >= 6 &&
      /^[а-яё]+$/iu.test(a + b) &&
      vocabulary.has(a.toLowerCase() + b) && !middle.has(a.toLowerCase()) && !middle.has(b);
    fiction.joins = { ...joins };
    for (const [i, text] of texts.entries()) {
      const ranges = [];
      for (const m of text.matchAll(/(?<![\p{L}\d-])([А-ЯЁа-яё][а-яё]+)\n(?=([а-яё]{2,})(?![\p{L}\d-]))/gu)) {
        if (confirm(m[1], m[2])) {
          const at = m.index + m[1].length;
          ranges.push([at, at + 1]);
        }
      }
      if (ranges.length) fiction.joins[i + 1] = ranges.concat(joins[i + 1] ?? []).sort((a,b) => a[0] - b[0]);
    }
    const plan = fictionPlan(newPlan(), { fiction, joins });
    for (let n = 1; n < layouts.length; n++) {
      const pair = pageJoin(layouts[n - 1], layouts[n], n, plan, confirm);
      if (pair) fiction.pageSplits[n] = { offset: pair.offset, from: pair.from, until: pair.until };
    }
  }
  return {
    layouts, original, joins, chapters, chapterCount, ...sections,
    tables: blocks('tables'), formulas: blocks('formulas'), footnotes: blocks('footnotes'), citations: splitCitations(layouts), fiction,
  };
}

export function endsAfter(end, page, offset) {
  return end && (end.page > page || (end.page === page && end.offset > offset));
}

export function scientificPlan(plan, analysis) {
  if (plan.science?.fiction) plan = withoutScience(plan);
  // Only upgrade a previously saved profile in the draft that the reader can cancel.
  const next = structuredClone(plan);
  const blocks = structuredClone({ tables: analysis.tables ?? {}, formulas: analysis.formulas ?? {},
    footnotes: analysis.footnotes ?? {}, scripts: true, revision: 26 });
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
      joins: analysis.joins,
      before: { brackets, captions, headers: !!headers },
    },
  };
}

export function fictionPlan(plan, analysis) {
  const previous = plan.science?.fiction ? plan.science : null;
  if (previous?.running && previous.revision === 26) return structuredClone(plan);
  const { brackets, captions, headers } = plan.science?.before ?? plan;
  const book = plan.mode === 'book';
  const fromStart = book && plan.startPage === 1 && !plan.startOffset;
  const { intro, end, running, footnotes, illustrations } = analysis.fiction;
  return {
    ...structuredClone(plan),
    ...(!previous && { brackets: 'keep', captions: false, headers: true }),
    science: {
      fiction: true, revision: 26, scripts: true, before: { brackets, captions, headers: !!headers },
      intro: fromStart ? intro : null,
      references: book && endsAfter(end, plan.startPage, plan.startOffset) ? end : null,
      chapters: null, abstracts: null, tables: {}, running, pageSplits: analysis.fiction.pageSplits,
      footnotes: structuredClone(footnotes),
      notes: structuredClone(analysis.fiction.notes ?? {}),
      illustrations: structuredClone(illustrations),
      joins: previous && !previous.joins && Object.keys(analysis.joins).length ? null : analysis.fiction.joins ?? analysis.joins,
    },
  };
}

export function withoutScience(plan) {
  return { ...plan, ...plan.science.before, science: null };
}

// Only correct the old annotation heuristic when the saved study filters still
// match the defaults. An edited profile is a stronger signal than a genre guess.
function misclassifiedNovel(plan, data) {
  if (plan.science.fiction !== false || !data.fiction.suggested ||
      !data.layouts.slice(0, 8).some(({text}) => /^(?:аннотация|abstract)\s*[:.]/imu.test(text))) return false;
  const defaults = scientificPlan(withoutScience(plan), data);
  return plan.headers && plan.captions && plan.brackets === 'sources' &&
    ['intro','references','tables','footnotes','chapters','abstracts'].every(key =>
      JSON.stringify(plan.science[key]) === JSON.stringify(defaults.science[key]));
}

export function upgradePlan(plan, position, data) {
  const old = plan.science;
  const next = old.fiction || misclassifiedNovel(plan, data) ? fictionPlan(plan, data) : scientificPlan(plan, data);
  if (old.fiction && old.running) {
    // Keep omissions the reader explicitly restored in 2.5.
    for (const key of ['footnotes', 'illustrations']) next.science[key] = structuredClone(old[key] ?? {});
    if (!old.intro) next.science.intro = null;
    if (!old.references) next.science.references = null;
  }
  if (!old.fiction && !old.joins && !Object.keys(data.joins).length) next.science.joins = {};
  next.science.revision = 26;
  const { references } = next.science;
  if (position && references && !endsAfter(references, position.page, position.offset ?? 0)) {
    next.science.references = null;
  }
  const stats = scienceSummary(data.layouts, next);
  if (!stats.total) return null;
  next.science.totals = stats.totals;
  if (position?.finished && position.page < stats.lastPage) {
    position = { ...position, finished: false };
    delete position.remainingWords;
    delete position.fraction;
  }
  if (position && Number.isSafeInteger(position.offset)) {
    position = joinedAnchor(pageLayout(data.layouts, position.page), position.page, next, position);
    const last = stats.lastPage;
    if (position.page >= last) {
      const offsets = [], continuations = new Map();
      preparedText(pageLayout(data.layouts, last), last, next, offsets, continuations);
      if (position.page > last || position.offset > offsets.at(-1) && !continuations.has(position.offset)) {
        position = { ...position, page: last, word: offsets.length - 1, offset: offsets.at(-1) };
      }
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
    const text = preparedText(plan.science?.joins ? pageLayout(layouts, index + 1) : layout, index + 1, plan);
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
