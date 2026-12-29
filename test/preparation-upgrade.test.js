import test from 'node:test';
import assert from 'node:assert/strict';
import { newPlan, plannedSource } from '../src/reading-plan.js';
import { analyzeScience, fictionPlan, scientificPlan, scienceSummary, upgradePlan } from '../src/science.js';
import { missingPages, reviewBlocks } from '../src/science-ui.js';

async function book(...items) {
  const layouts = items.map(item => typeof item === 'string' ? {text:item} : item);
  const pdf = {count:layouts.length, getLayout:n => layouts[n-1]};
  const data = await analyzeScience(pdf, new AbortController().signal);
  return {pdf, data, layouts};
}

test('a renamed genre heuristic upgrades the previous default without changing edited filters', async () => {
  const {pdf, data} = await book('Ветер\nРоман', 'Аннотация: о письме.\n© Автор, 2022',
    'Пролог\nВ письме (Москва, 1912) было три слова.');
  const old = scientificPlan(newPlan(), data);
  delete old.science.revision;
  const updated = upgradePlan(old, null, data);
  const source = plannedSource(pdf, updated.plan);
  assert.equal(source.firstPage, 3);
  assert.match(await source.getPage(3), /Москва, 1912/);
  old.brackets = 'all';
  assert.equal(upgradePlan(old, null, data).plan.brackets, 'all');
});

test('a previously hidden second story reopens a finished book at the saved word', async () => {
  const {data} = await book('Рассказы','Содержание\nСентябрь ... 3\nАвгуст ... 5',
    'Сентябрь\nСнег падал.', 'Примечания редакции\n1. Нева — река.\n2. Название пристани.',
    'Август\n— Кто там?\n— Это я!\n— Входи!');
  const old = fictionPlan(newPlan(), data);
  delete old.science.revision;
  delete old.science.notes;
  old.science.references = {page:4,offset:0};
  const position = {page:3,word:2,offset:14,finished:true,fraction:1,remainingWords:0};
  const updated = upgradePlan(old, position, data);
  assert.equal(updated.plan.science.references, null);
  assert.deepEqual(updated.position, {page:3,word:2,offset:14,finished:false});
  const notes = reviewBlocks(data,updated.plan,false).find(row => row.label === 'Примечания');
  assert.equal(notes.page,4);
  assert.equal(notes.omitted,true);
  notes.toggle();
  assert.deepEqual(updated.plan.science.notes, {});
});

test('removed printer mark at the very end does not reset to chapter one', async () => {
  const {data} = await book('Глава I\nПоследнее слово.\n6*', 'Приложения\n1. А.\n2. Б.');
  data.fiction.running = {1:[[25,27]]};
  const old = fictionPlan(newPlan(),data);
  delete old.science.running;
  delete old.science.revision;
  for (const finished of [true,false]) {
    const updated = upgradePlan(old,{page:1,word:4,offset:25,finished},data);
    assert.deepEqual(updated.position,{page:1,word:3,offset:18,finished});
  }
});

test('OCR repairs use the book vocabulary, preserving independent words and source anchors', async () => {
  const body = 'Видел комнату. Она шла навстречу.\nВошёл в ком\nнату. Я иду на\nвстречу.\n***\nДальше…';
  const {pdf,data} = await book('Роман',body);
  const plan = fictionPlan(newPlan(),data);
  const source = plannedSource(pdf, plan);
  const words = await source.getWords(2);
  const index = words.offsets.indexOf(body.indexOf('ком\n'));
  assert.equal(words.tokens[index],'комнату.');
  assert.equal(words.continuations.get(body.indexOf('нату. Я')),index);
  assert.match(await source.getPage(2), /на\nвстречу/);
  assert.ok(!words.tokens.includes('***'));
  assert.ok(words.paragraphEnds.has(words.tokens.indexOf('встречу.')));
  assert.equal(words.tokens.at(-1), 'Дальше…');
  assert.equal(words.offsets.at(-1),body.indexOf('Дальше'));
  plan.science.joins = null;
  assert.match(await source.getPage(2),/ком\nнату/);
});

test('scientific page joins respect skipped tables, genuine hyphens, controls and saved positions', async () => {
  const {pdf,data,layouts} = await book('Оценка по-', 'токов углерода. Рост по-', 'русски.');
  const plan = scientificPlan(newPlan(),data);
  const source = plannedSource(pdf,plan);
  assert.equal(await source.getPage(1),'Оценка потоков');
  assert.equal(await source.getPage(2),'углерода. Рост по-русски.');
  assert.equal(await source.getPage(3),'');
  assert.deepEqual(scienceSummary(layouts,plan).totals,[0,2,5,5]);
  assert.deepEqual(await source.anchor({page:2,offset:0}),{page:1,offset:7});
  plan.science.joins = null;
  assert.equal(await source.getPage(1),'Оценка по-');
  layouts[0].text += '\nТаблица';
  plan.science.tables = {1:[[11,18]]};
  plan.science.joins = {};
  assert.equal(await source.getPage(1),'Оценка по-');
});

test('an image-only page is flagged inside a book, not in an intentionally skipped section', async () => {
  const {data,layouts} = await book('Название','Глава I\nНачало.', '', 'Продолжение.', '');
  const plan = fictionPlan(newPlan(),data);
  plan.science.references = {page:5,offset:0};
  assert.deepEqual(missingPages(layouts,plan),[3]);
  plan.mode = 'fragments';
  plan.include = {2:[[0,8]]};
  assert.deepEqual(missingPages(layouts,plan),[]);
});

test('a damaged equation can be restored without affecting the explanation below it', async () => {
  const {pdf,data} = await book({text:'Расчёт.\n∏\n=\n⎠\nгде q — доля.', formulas:[[8,13]]});
  const plan = scientificPlan(newPlan(),data);
  const src = plannedSource(pdf,plan);
  const [row] = reviewBlocks(data,plan,false);
  assert.equal(row.label,'Формула');
  assert.doesNotMatch(await src.getPage(1),/∏/);
  assert.match(await src.getPage(1),/где q/);
  row.toggle();
  assert.match(await src.getPage(1),/∏/);
});
