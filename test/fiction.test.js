import test from 'node:test';
import assert from 'node:assert/strict';
import { fictionSections } from '../src/sections.js';
import { analyzeScience, fictionPlan, scientificPlan, scienceSummary, upgradeFiction, withoutScience } from '../src/science.js';
import { readPdfItems } from '../src/pdf-text.js';
import { reviewBlocks } from '../src/science-ui.js';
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

test('a word spans footnotes, a page number and a running title without losing punctuation or the next anchor', async () => {
  const first = 'Мы¹ уехали² к кре-\n1\nПометка.\n2\nДругая.\n1';
  const second = 'Роман\nпости, где нас ждали.';
  const layouts = [
    {text: first, headers: [[first.length-1,first.length]], noteMarkers: [
      {from: 2, to: 3, note: first.indexOf('1\n'), end: first.indexOf('\n2')},
      {from: 10, to: 11, note: first.indexOf('2\n'), end: first.lastIndexOf('\n')},
    ]},
    {text: second, runningEnd: 6, headers: [[0,6]]},
  ];
  const data = await analyze(layouts);
  const pdf = {count: 2, getLayout: async n => layouts[n-1]};
  const plan = fictionPlan(newPlan(),data);
  const source = plannedSource(pdf,plan);
  const rows = reviewBlocks(data,plan,false);
  assert.deepEqual(rows.map(row => row.label),['Сноска','Сноска']);
  rows[0].toggle();
  assert.match(await source.getPage(1),/Пометка\./);
  assert.doesNotMatch(await source.getPage(1),/Другая\./);
  rows[0].toggle();
  assert.equal(await source.getPage(1), 'Мы уехали к крепости,');
  assert.deepEqual(scienceSummary(layouts,plan).totals,[0,4,7]);
  const next = await source.getWords(2);
  assert.deepEqual(next.tokens, ['где','нас','ждали.']);
  assert.equal(next.offsets[0], second.indexOf('где'));
  const old = structuredClone(plan);
  delete old.science.running;
  old.science.footnotes = {};
  const updated = upgradeFiction(old,{page:2,word:0,offset:6,finished:false},data);
  assert.equal(updated.position.page,1);
  assert.equal(updated.position.offset,first.indexOf('кре'));
  assert.deepEqual(updated.plan.science.totals,[0,4,7]);
  // Returning the note or deliberately starting at page 2 must disable the join.
  delete plan.science.footnotes[1];
  assert.match(await source.getPage(1),/Пометка/);
  assert.match(await source.getPage(2),/^пости,/);
  assert.equal(data.fiction.footnotes[1].length,2);
  assert.match(await plannedSource(pdf,fictionPlan({...newPlan(),startPage:2},data)).getPage(2),/^пости,/);
});

test('recognise numbered running titles and repair supported OCR splits only', async () => {
  const pages = ['Роман\n— Кто там?\n— Я!\n— Входи!\nИди немедленно.\nИди немед',
    'ленно домой. Мы шли по', 'тому берегу, потому что спешили.', 'Вечер.'];
  const layouts = pages.map((body,i) => {
    const header = 'Дальняя дорога ' + (i+8) + '\n';
    return {text:header+body,runningEnd:header.length};
  });
  const data = await analyze(layouts);
  const plan = fictionPlan(newPlan(),data);
  const source = plannedSource({count:4,getLayout:async n=>layouts[n-1]},plan);
  assert.match(await source.getPage(1),/Иди немедленно$/);
  assert.equal(await source.getPage(2),'домой. Мы шли по');
  assert.match(await source.getPage(3),/^тому берегу/);
  plan.headers=false;
  assert.match(await source.getPage(2),/^Дальняя дорога 9\nленно/);
});

test('old positions in supplements keep the supplement, manual exclusions and disabled filters', async () => {
  const layouts = [{text:'Глава I\nЛёд и снег.'},{text:'Комментарии редакции\n1. Словарь.\n2. Справка.'}];
  const data = await analyze(layouts);
  const plan = fictionPlan({...newPlan(),omit:{1:[[8,11]]}},data);
  assert.equal(plan.science.references.page,2);
  delete plan.science.running;
  plan.science.references=null;
  plan.headers=false;
  const anchor = {page:2,word:3,offset:24,finished:false};
  const updated = upgradeFiction(plan,anchor,data);
  assert.equal(updated.plan.science.references,null);
  assert.equal(updated.plan.headers,false);
  assert.deepEqual(updated.plan.omit,plan.omit);
  assert.deepEqual(updated.position,anchor);
  assert.deepEqual(fictionPlan(updated.plan,data),updated.plan);
});

test('a separated illustration credit cannot interrupt a name or erase prose about an engraving', async () => {
  const span = (str,y) => ({str,transform:[10,0,0,10,50,y],height:10,width:160});
  const credit = 'Гравюра с оригинала художника. 1819 г.';
  const layout = {};
  layout.text = readPdfItems([span('Всадник',240),span(credit,227),span('Ивановна встала.',190)],600,[],layout,null,800);
  const data = await analyze([layout]);
  const plan = fictionPlan(newPlan(),data);
  assert.equal(preparedText(layout,1,plan),'Ивановна встала.');
  const rows = reviewBlocks(data,plan,false);
  assert.deepEqual(rows.map(row => row.label),['Подпись к иллюстрации']);
  rows[0].toggle();
  assert.match(preparedText(layout,1,plan),/Гравюра/);
  const paragraph = {};
  readPdfItems([span('Всадник',755),span(credit,740)],600,[],paragraph,null,800);
  assert.equal(paragraph.illustrations,undefined);
});
