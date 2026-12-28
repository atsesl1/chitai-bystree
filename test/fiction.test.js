import test from 'node:test';
import assert from 'node:assert/strict';
import { fictionSections } from '../src/sections.js';
import { analyzeScience, fictionPlan, scientificPlan, scienceSummary, withoutScience } from '../src/science.js';
import { openBookmark } from '../src/bookmark.js';
import { newPlan, plannedSource, preparedText } from '../src/reading-plan.js';

const analyze = layouts => analyzeScience({
  count: layouts.length, getLayout: async n => layouts[n - 1],
}, new AbortController().signal);

test('a story retains the prologue, letter, stage directions, references and epilogue', async () => {
  const story = 'Пролог\nМне снился дом (Тверь, 1912).\nВведение\n— Вы дома?\n— Да.\n— Можно?\n1 декабря.';
  const layouts = [
    {text: 'Ветер\nПовесть\nИздательство, 2025'},
    {text: 'Оглавление\nПролог …… 3\nПисьмо …… 4'},
    {text: story, footnotes: [[story.indexOf('1 декабря'),story.length]]},
    {text: 'Рис. 1. Наш адрес [17].\nЛитература\nЭпилог', captions: [[0, 23]], tables: [[24, 34]]},
  ];
  const data = await analyze(layouts);
  assert.equal(data.fiction.suggested, true);
  const plan = fictionPlan(newPlan(), data);
  assert.equal(scienceSummary(layouts, plan).firstPage, 3);
  assert.match(scienceSummary(layouts, plan).excerpt, /^Пролог\nМне снился дом/);
  assert.equal(preparedText(layouts[2], 3, plan), story.replaceAll('— ', '—'));
  assert.equal(preparedText(layouts[3], 4, plan), layouts[3].text);
  assert.equal(scientificPlan(plan, data).science.fiction, false);
  assert.deepEqual(withoutScience(plan), newPlan());
});

test('the first sentence, dedication and an epigraph on a shared page survive', () => {
  for (const book of [
    ['Автор\nРассказ\nСнег тихо пошёл.', 'Зажглись окна.'],
    ['Жизнь моря\nДля Лены', 'Пролог\nУтро.'],
    ['Ветер\nЯ ждал.', 'Глава 1'],
  ]) assert.equal(fictionSections(book).intro, null);
  for (const front of ['© 2015\nISBN 123', 'Оглавление\nГлава I ... 2\nГлава II ... 3']) {
    const text = front + '\nДля Лены\nПролог\nПервое утро.';
    assert.deepEqual(fictionSections([text]).intro, {page: 1, offset: text.indexOf('Для')});
  }
  assert.equal(fictionSections(['— Поле\n— Сад\n— Лес']).suggested, false);
  assert.equal(fictionSections(['2 мая.\nВ саду', '5 мая.\nВ поле']).suggested, true);
});

test('only separated running titles and page numbers are suppressed in fiction', async () => {
  const text = 'Река\nСнова утро\nВетер стих.\n9';
  const layout = {text, headers: [[0,5],[text.length - 1,text.length]], runningEnd: 5};
  const data = await analyze([layout]);
  const plan = fictionPlan(newPlan(), data);
  assert.equal(preparedText(layout, 1, plan), 'Снова утро\nВетер стих.');
  assert.match(preparedText({...layout, runningEnd: 0}, 1, plan), /^Река/);
  const year = {text: 'Эпилог\n1904', headers: [[7,11]]};
  assert.equal(preparedText(year, 1, plan), year.text);
});

test('fiction survives a bookmark round trip with manual start, omission and original offsets', async () => {
  const text = 'Глава I\nЛёд и снег (1912).\nПисьмо';
  const layout = {text};
  const data = await analyze([layout]);
  const manual = {...newPlan(), startOffset: 8, omit: {1: [[12,14]]}};
  const draft = fictionPlan(scientificPlan(manual,data),data);
  const position = {page: 1, word: 1, offset: text.indexOf('снег'), finished: false};
  const saved = openBookmark('story', 1, {getItem: () => JSON.stringify({plan: draft, position})});
  assert.deepEqual(saved.plan, draft);
  assert.deepEqual(withoutScience(saved.plan), manual);
  const source = plannedSource({count: 1, getLayout: async () => layout}, saved.plan);
  const {tokens,offsets} = await source.getWords(1);
  assert.deepEqual(tokens, ['Лёд','снег','(1912).','Письмо']);
  assert.equal(offsets[1], position.offset);
});
