import test from 'node:test';
import assert from 'node:assert/strict';
import { openBookmark } from '../src/bookmark.js';
import { newPlan, plannedSource, preparedText } from '../src/reading-plan.js';
import { analyzeScience, scienceSummary, scientificPlan, withoutScience } from '../src/science.js';

const layouts = [
  { text: 'Титул\nЕсть слово измерение.' },
  { text: 'Введение\nПервое изме-\nрение (СОС) [1, 3–5].\nРис. 1. Карта.\n7' },
  { text: 'Выводы (Петров А. Н., 2020).\nСписок литературы\n1. Источник.' },
  { text: '2. Другой источник.' },
];
const illustration = layouts[1].text.indexOf('Рис.');
layouts[1].captions = [[illustration, layouts[1].text.lastIndexOf('\n')]];
layouts[1].headers = [[layouts[1].text.length - 1, layouts[1].text.length]];
const pdf = { count: layouts.length, getLayout: async page => layouts[page - 1] };
const data = await analyzeScience(pdf, new AbortController().signal);

test('the preview, word totals, player and persisted science profile agree', async () => {
  const plan = scientificPlan(newPlan(), data);
  const stats = scienceSummary(layouts, plan);
  assert.equal(stats.firstPage, 2);
  assert.deepEqual(stats.totals, [0, 0, 3, 4, 4]);
  plan.science.totals = stats.totals;
  const raw = JSON.stringify({ plan, position: { page: 2, word: 1, finished: false } });
  const record = openBookmark('test', 4, { getItem: () => raw });
  assert.deepEqual(record.plan, plan);
  const source = plannedSource(pdf, record.plan);
  assert.equal(source.firstPage, 2);
  assert.equal(source.lastPage, 3);
  assert.equal(await source.getPage(1), '');
  assert.equal(await source.getPage(4), '');
  const second = await source.getWords(2);
  assert.equal(second.tokens.join(' '), 'Первое измерение (СОС).');
  assert.equal(second.continuations.get(layouts[1].text.indexOf('рение')), 1);
  assert.equal(second.offsets[1], layouts[1].text.indexOf('изме'));
  assert.equal(second.offsets[2], layouts[1].text.indexOf('(СОС)'));
  const last = await source.getWords(3);
  assert.deepEqual(last.tokens, ['Выводы.']);
  assert.equal(last.before, 3);
  assert.equal(last.total, 4);
  assert.deepEqual(withoutScience(plan), newPlan());
});

test('manual starts, omissions and explicitly selected fragments take precedence over section bounds', async () => {
  const manual = { ...newPlan(), startPage: 3, startOffset: 2, omit: { 3: [[4, 6]] }, headers: true };
  const draft = scientificPlan(manual, data);
  assert.equal(draft.science.intro, null);
  assert.deepEqual(withoutScience(draft), manual);
  const later = scientificPlan({ ...manual, startPage: 4 }, data);
  assert.equal(later.science.references, null);
  const chosen = { ...newPlan(), mode: 'fragments', include: { 1: [[0, 5]], 4: [[3, 9]] } };
  const fragments = scientificPlan(chosen, data);
  assert.deepEqual(withoutScience(fragments), chosen);
  const switched = { ...fragments, science: { ...draft.science, intro: data.intro, chapters: { 4: [[0, 10]] } } };
  const source = plannedSource(pdf, switched);
  assert.equal(await source.getPage(1), 'Титул');
  assert.equal(await source.getPage(4), 'Другой');
  assert.equal((await source.getWords(1)).total, 2);
  assert.equal(scienceSummary(layouts, { ...draft, startPage: 4 }).total, 0);
});

test('source references are distinct from units, ranges, shorthand and unbalanced brackets', () => {
  const plan = scientificPlan(newPlan(), data);
  const read = text => preparedText({ text }, 2, { ...plan, science: { ...plan.science, intro: null } }).replace(/\s+/g, ' ');
  assert.equal(read('Почвы [12; 17–20] и вода [Методы..., 2023; Lee, 2022].'), 'Почвы и вода.');
  assert.equal(read('Метод (Lee et al., 2022) и опыт (Иванов И. И., 1999).'), 'Метод и опыт.');
  const raw = '(СОС) (10 мг/кг) (p = 0,05) (при 20 °C) (в 2021 году) [Na+] [20] мм x = [1,2] интервал [3,5] (текст';
  assert.equal(read(raw), raw);
  plan.brackets = 'all';
  assert.equal(read('Текст (СОС) [1].'), 'Текст.');
  plan.brackets = 'keep';
  assert.equal(read('Текст (СОС) [1].'), 'Текст (СОС) [1].');
});

test('an unfinished analysis is cancellable, including during a page load', async () => {
  const control = new AbortController();
  const source = { count: 100, getLayout: async n => {
    assert.equal(n, 1);
    control.abort();
    return { text: 'Текст.' };
  } };
  await assert.rejects(() => analyzeScience(source, control.signal), { name: 'AbortError' });
  assert.equal((await analyzeScience({ count: 1, getLayout: async () => ({ text: '' }) }, new AbortController().signal)).original, 0);
});

test('old records and a damaged optional profile retain manual selections and anchors', () => {
  const manual = { ...newPlan(), startPage: 2, omit: { 2: [[4, 8]] } };
  const position = { page: 2, word: 1, offset: 19, finished: false };
  for (const science of [undefined, { ...scientificPlan(manual, data).science, joins: { 1: [[55, 3]] } }]) {
    const raw = JSON.stringify({ plan: { ...manual, science }, position });
    const record = openBookmark('abc', 4, { getItem: () => raw });
    assert.deepEqual(record.plan, manual);
    assert.deepEqual(record.position, position);
  }
});
