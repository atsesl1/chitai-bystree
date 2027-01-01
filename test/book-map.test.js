import test from 'node:test';
import assert from 'node:assert/strict';
import { chapterSource, indexPages, locateWord, tableOfContents } from '../src/book-map.js';
import { newPlan, plannedSource } from '../src/reading-plan.js';
import { analyzeScience, scientificPlan } from '../src/science.js';

const layouts = [
  'Титул\nЕсть слово измерение.',
  'Введение\nПервое изме-\nрение [1].\nМетодика\nТри варианта.\nРезультаты\nИтог.',
  '', 'Продолжение.', 'Выводы\nВсё верно.\nСписок литературы\n1. Источник.', '2. Другой источник.',
].map(text => ({ text }));
const pdf = { count: layouts.length, getLayout: page => layouts[page - 1] };
const plan = scientificPlan(newPlan(), await analyzeScience(pdf, new AbortController().signal));
const source = plannedSource(pdf, plan);
const pages = await indexPages(pdf, source, () => true, () => {});
const headings = [
  [1, 'Титул'], [2, 'Введение'], [2, 'Методика'], [2, 'Результаты', 1], [5, 'Выводы'], [5, 'Список литературы'],
].map(([page, title, level = 0]) => ({ page, title, level, offset: layouts[page - 1].text.indexOf(title) }));
const sections = tableOfContents(pages, headings);

test('contents use prepared text counts but target the original page and word', () => {
  assert.equal(pages[0].text, layouts[0].text);
  assert.deepEqual(pages.map(page => page.before), [0, 0, 7, 7, 8, 11]);
  assert.deepEqual(sections.map(s => [s.title, s.start, s.end, s.subtreeEnd]), [
    ['Введение', 0, 2, 2], ['Методика', 2, 5, 8], ['Результаты', 5, 8, 8], ['Выводы', 8, 11, 11],
  ]);
  assert.deepEqual(sections.map(s => locateWord(pages, s).word), [0, 2, 5, 0]);
  assert.equal(sections[0].page, 2);
  assert.equal(sections[0].offset, layouts[1].text.indexOf('Первое'));
});

test('nonadjacent chapters preserve book order, skip empty pages and restore by original offset', async () => {
  const original = structuredClone(plan);
  const selected = chapterSource(source, pages, sections, [5, 0]);
  assert.deepEqual(selected.chapters, [0, 5]);
  assert.deepEqual([selected.firstPage, selected.lastPage], [2, 4]);
  assert.deepEqual(pages.filter(p => selected.includesPage(p.page)).map(p => p.page), [2, 4]);
  const first = await selected.getWords(2);
  assert.deepEqual(first.tokens, ['Первое', 'измерение.', 'Результаты', 'Итог.']);
  assert.ok(first.paragraphEnds.has(1));
  const last = await selected.getWords(4);
  assert.deepEqual(last.tokens, ['Продолжение.']);
  assert.deepEqual([first.before, last.before, last.total], [0, 4, 5]);

  const saved = JSON.parse(JSON.stringify({ page: 2, word: 3, offset: first.offsets[3], chapters: selected.chapters }));
  const restored = chapterSource(source, pages, sections, saved.chapters);
  assert.equal((await restored.getWords(2)).offsets[saved.word], saved.offset);
  const full = chapterSource(source, pages, sections, []);
  assert.equal(full, source);
  const target = locateWord(pages, saved);
  assert.equal(target.word, 6);
  assert.equal((await full.getWords(target.page)).tokens[target.word], 'Итог.');
  assert.deepEqual(plan, original);
});

test('joined continuations locate the original word, excluded or missing anchors never silently jump', () => {
  const offset = layouts[1].text.indexOf('рение');
  assert.deepEqual(locateWord(pages, { page: 2, offset }), {
    page: 2, offset: layouts[1].text.indexOf('изме-'), word: 1, index: 1,
  });
  for (const point of [{ page: 2, offset: layouts[1].text.indexOf('[1]'), word: 1 },
    { page: 1 }, { page: 3 }, { page: 7 }, { page: 2, word: -1 }, { page: 2, offset: 9999 }]) {
    assert.equal(locateWord(pages, point), null);
  }
  for (const invalid of [[0, 9999], [0, 0], null]) {
    assert.equal(chapterSource(source, pages, sections, invalid), source);
  }
});

test('an unreadable page cannot prevent access to later text and a cancelled index is discarded', async () => {
  const broken = { ...pdf, getLayout(n) {
    if (n === 2) throw Error('Unavailable');
    return pdf.getLayout(n);
  } };
  const partial = await indexPages(broken, source, () => true, () => {});
  assert.equal(partial[1].failed, true);
  assert.equal(tableOfContents(partial, [])[0].page, 4);
  assert.deepEqual(tableOfContents(partial.slice(0, 3), []), []);
  let active = true;
  const switched = { ...pdf, getLayout(n) { active = false; return pdf.getLayout(n); } };
  assert.equal(await indexPages(switched, source, () => active, () => {}), null);
  active = true;
  assert.equal(await indexPages({ ...switched, count: 1 }, source, () => active, () => {}), null);
});

test('a chapter starting at its first subsection stays visible without repeating a word', async () => {
  const nested = tableOfContents(pages, [
    { page: 2, offset: 0, title: 'Глава', level: 0 },
    { page: 2, offset: pages[1].offsets[0], title: 'Подглава', level: 1 },
    headings[2],
  ]);
  assert.deepEqual(nested.map(s => [s.title, s.start, s.subtreeEnd]), [
    ['Глава', 0, 2], ['Подглава', 0, 2], ['Методика', 2, 11],
  ]);
  const selected = chapterSource(source, pages, nested, [0]);
  assert.deepEqual((await selected.getWords(2)).tokens, ['Первое', 'измерение.']);
});
