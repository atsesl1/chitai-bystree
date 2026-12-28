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

test('a confirmed list between chapters and its translated abstract are skipped by default', async () => {
  const texts = ['Выводы.\nЛитература\n1. Автор, 2020.\nTranslated title\nA. Author\nAbstract: A short description.',
    '2.1. Обсуждение\nВторая часть.', 'Заключение\nИтог.'];
  const pages = texts.map(text => ({text}));
  const analysis = await analyzeScience({count: 3, getLayout: n => pages[n-1]}, new AbortController().signal);
  const plan = scientificPlan(newPlan(), analysis);
  assert.equal(analysis.chapterCount, 1);
  assert.equal(preparedText(pages[0], 1, plan), 'Выводы.');
  assert.equal(preparedText(pages[1], 2, plan), texts[1]);
  plan.science.chapters = null;
  assert.match(preparedText(pages[0], 1, plan), /Автор, 2020/);
  plan.science.abstracts = null;
  assert.equal(preparedText(pages[0], 1, plan), texts[0]);
});

test('a citation at a page break is reversible without dropping either neighbouring sentence', async () => {
  const first = 'В начале [Smith\n19';
  const pages = [{text:first,headers:[[first.length - 2,first.length]]},
    {text:'Глава\net al., 2017]. Далее 7 мг.',headers:[[0,6]]}];
  const analysis = await analyzeScience({count: 2, getLayout: n => pages[n-1]}, new AbortController().signal);
  const plan = scientificPlan(newPlan(), analysis);
  assert.equal(preparedText(pages[0], 1, plan), 'В начале');
  assert.equal(preparedText(pages[1], 2, plan), 'Далее 7 мг.');
  plan.brackets = 'keep';
  assert.equal(preparedText(pages[0], 1, plan), 'В начале [Smith');
  assert.equal(preparedText(pages[1], 2, plan), 'et al., 2017]. Далее 7 мг.');
});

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

test('restoring one block never changes the analysis or another draft', async () => {
  const page = { text: 'Растения\nИтого 4\nрастут.\n1 Примечание', tables: [[9, 16]], footnotes: [[25, 37]] };
  const doc = { count: 1, getLayout: async () => page };
  const analysis = await analyzeScience(doc, new AbortController().signal);
  const draft = scientificPlan(newPlan(), analysis);
  const clean = () => preparedText(page, 1, draft).replace(/\s+/gu, ' ');
  assert.equal(clean(), 'Растения растут.');
  delete draft.science.tables[1];
  assert.equal(clean(), 'Растения Итого 4 растут.');
  assert.deepEqual(analysis.tables[1], [[9, 16]]);
  assert.deepEqual(scientificPlan(newPlan(), analysis).science.tables, analysis.tables);
  const saved = openBookmark('test', 1, { getItem: () => JSON.stringify({ plan: draft }) });
  assert.equal(saved.existing, true);
  assert.deepEqual(scientificPlan(saved.plan, analysis).science.tables, {});
  const selected = { ...draft, mode: 'fragments', include: { 1: [[25, 37]] } };
  assert.equal(preparedText(page, 1, selected), '1 Примечание');
});

test('upgrading a saved extract restores whole pages, the source anchor and manual omissions', async () => {
  const pages = ['Титул', 'Работа 1.\nЗадание.\nПочва и вода.', 'Выводы.', 'Тест.'].map(text => ({text}));
  const plan = scientificPlan({ ...newPlan(), omit: { 2: [[25, 26]] } }, data);
  Object.assign(plan.science, { intro: {page: 2, offset: 0}, references: null, joins: null,
    theory: { 2: [[0, 9], [19, 32]], 3: [[0, 7]] }, totals: [0,0,4,5,5] });
  let record = JSON.stringify({ plan, position: {page: 2, word: 2, offset: 19, finished: false, fraction: .4, remainingWords: 3} });
  const storage = {getItem: () => record, setItem: (_, value) => record = value};
  const saved = openBookmark('key', 4, storage);
  assert.equal(saved.needsRecount,true);
  assert.equal(saved.plan.science.theory,undefined);
  assert.equal(saved.plan.science.totals,undefined);
  assert.deepEqual(saved.position, {page: 2, word: 2, offset: 19, finished: false});
  const stats = scienceSummary(pages, saved.plan);
  assert.equal(stats.firstPage, 2);
  assert.equal(stats.lastPage, 4);
  assert.equal(stats.excerpt, 'Работа 1. Задание. Почва вода.');
  saved.plan.science.totals = stats.totals;
  saved.setPlan(saved.plan, saved.position);
  const player = plannedSource({ count: 4, getLayout: async n => pages[n - 1] }, saved.plan);
  assert.equal(player.firstPage, 2);
  assert.equal(player.lastPage, 4);
  const {tokens,offsets} = await player.getWords(2);
  assert.equal(tokens[offsets.indexOf(saved.position.offset)], 'Почва');
  assert.equal((await player.getWords(3)).before, 5);
  assert.equal(await player.getPage(4), 'Тест.');
  const reopened = openBookmark('key',4,storage);
  assert.equal(reopened.needsRecount,false);
  assert.deepEqual(reopened.plan.science.totals, [0,0,5,6,7]);
  assert.deepEqual(reopened.plan.omit, plan.omit);
});

test('finishing an old extract does not mark the entire book as read or change manual fragments', () => {
  const plan = scientificPlan(newPlan(),data);
  plan.science.theory = {2: [[2,9]]};
  const position = {page: 2, word: 0, offset: 2, finished: true, fraction: 1};
  const read = () => openBookmark('key', 4, {getItem: () => JSON.stringify({plan,position})});
  assert.equal(read().position.finished,false);
  plan.mode = 'fragments';
  plan.include = {4:[[0,7]]};
  const edited = read();
  assert.deepEqual(edited.position,position);
  assert.deepEqual(edited.plan.include,plan.include);
  assert.equal(edited.needsRecount,false);
  assert.equal(edited.plan.science.theory,undefined);
});

test('workbooks retain directions and questions together with explanations', async () => {
  const texts = ['Введение\nНачало курса.', 'Лабораторная работа 1.\nТеоретические сведения\nПочва удерживает воду.',
    'Ход работы\nНажмите кнопку. Запишите результат.\nКонтрольные вопросы\n— Где?\n— Когда?\n— Почему?'];
  const layouts = texts.map(text => ({text}));
  const analysis = await analyzeScience({count: 3,getLayout: n => layouts[n-1]},new AbortController().signal);
  assert.equal(analysis.fiction.suggested,false);
  assert.equal('theory' in analysis,false);
  const next = scientificPlan(newPlan(),analysis);
  assert.equal('theory' in next.science,false);
  const source = plannedSource({count: 3,getLayout: n => layouts[n-1]},next);
  assert.equal(await source.getPage(2),texts[1]);
  assert.match(await source.getPage(3),/Нажмите кнопку\. Запишите результат\.\nКонтрольные вопросы/);
});

test('new preparation joins detached indices around wraps and keeps anchors after punctuation', async () => {
  const text = 'СО наблю-\n2\nдается при 15 % ( опытом).';
  const page = {text, scripts: [{from: 10, to: 11, at: 2, value: '₂'}]};
  const plan = scientificPlan(newPlan(), data);
  Object.assign(plan.science, { intro: null, references: null, joins: {} });
  const doc = {count: 1, getLayout: async () => page};
  const {tokens, offsets, continuations} = await plannedSource(doc, plan).getWords(1);
  assert.deepEqual(tokens, ['СО₂', 'наблюдается', 'при', '15%', '(опытом).']);
  assert.deepEqual(offsets, [0, 3, text.indexOf('при'), text.indexOf('15'), text.indexOf('(')]);
  assert.equal(continuations.get(10), 0);
  assert.equal(continuations.get(text.indexOf('дается')), 1);
  assert.equal(continuations.get(text.indexOf('опытом')), 4);
  delete plan.science.scripts;
  assert.equal(preparedText(page, 1, plan), text);
});
