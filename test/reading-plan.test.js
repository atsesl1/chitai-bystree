import test from 'node:test';
import assert from 'node:assert/strict';
import { introEnd, mergeRanges, newPlan, plannedSource, preparedRanges, preparedText } from '../src/reading-plan.js';
import { remainingTime } from '../src/player.js';
import { readPdfItems } from '../src/pdf-text.js';

test('intro and optional parentheses filters keep the surrounding prose', () => {
  const text = 'Титул\n Введение \n  Нужный текст (СОС) и метод (Barnes,\nBaker, 1999; Fox et al., 2002). Дальше (в 2001 году).';
  const plan = newPlan();
  const page = { text, captions: [] };
  assert.equal(preparedText(page, 1, plan), text);
  assert.equal(introEnd('См. введение\nПример'), -1);
  plan.startOffset = introEnd(text);
  plan.brackets = 'sources';
  assert.equal(preparedText(page, 1, plan), 'Нужный текст (СОС) и метод. Дальше (в 2001 году).');
  plan.brackets = 'all';
  assert.equal(preparedText(page, 1, plan).replace(/ +/g, ' '), 'Нужный текст и метод. Дальше.');
  assert.equal(preparedText({ text: 'А (вложено (ещё)) Б (незакрытая', captions: [] }, 2, plan).replace(/ +/g, ' '), 'А Б (незакрытая');
});

test('scientific source filter skips bare illustration pointers but keeps explanations, dates and units', async () => {
  const text = 'Почва (табл.). Вода (см. рис.\n1.2.3), воздух (табл. 2.1, 2.2) и снег (Fig. 3a–3b).';
  const plan = { ...newPlan(), science: {}, brackets: 'sources' };
  const pdf = { count: 1, getLayout: async () => ({ text }) };
  const { tokens, offsets } = await plannedSource(pdf, plan).getWords(1);
  assert.deepEqual(tokens, ['Почва.', 'Вода,', 'воздух', 'и', 'снег.']);
  assert.deepEqual(offsets, ['Почва', 'Вода', 'воздух', 'и снег', 'снег'].map(word => text.indexOf(word)));
  const data = '(выше, чем на рис. 8) (Fig. 3.2, 22.09.2023) (табл. 1, 10 мг) (СОС)';
  assert.equal(preparedText({ text: data }, 1, plan), data);
  assert.equal(preparedText({ text }, 1, { ...plan, brackets: 'keep' }), text);
  assert.equal(preparedText({ text }, 1, { ...plan, science: null }), text);
});

test('scientific source filter accepts unpunctuated et al and organization abbreviations', () => {
  const plan = { ...newPlan(), science: {}, brackets: 'sources' };
  const text = 'Почва [Lee et al. 2019; G. Lee, 2021], вода [Kim S. et al 2004] и снег [Snow Foundation (SF), 2020].';
  assert.equal(preparedText({ text }, 1, plan).replace(/\s+/gu, ' '), 'Почва, вода и снег.');
  const values = 'Код [AB0044, 2023], [Na+] и [Lee, 2020; 10 мг/кг].';
  assert.equal(preparedText({ text: values }, 1, plan), values);
});

test('multiline small-print captions end before the next body paragraph', () => {
  const row = (str, y, size) => ({ str, transform: [size, 0, 0, size, 40, y], width: 260, height: size });
  const items = [
    row('См. рис. 1.', 500, 14), row('а) б)', 460, 10), row('Рис. 1. Карта.', 448, 10),
    row('Классы указаны в процентах', 436, 10),
    ...['Результаты', 'вычисления', 'сохранились.', 'Далее.'].map((s, i) => row(s, 410 - i * 20, 14)),
  ];
  const captions = [];
  const text = readPdfItems(items, 600, captions);
  assert.equal(captions.length, 1);
  assert.equal(text.slice(...captions[0]), 'а) б)\nРис. 1. Карта.\nКлассы указаны в процентах');
  const filtered = preparedText({ text, captions }, 1, { ...newPlan(), captions: true });
  assert.match(filtered, /См\. рис\. 1\./u);
  assert.match(filtered, /Результаты\nвычисления/);
  assert.doesNotMatch(filtered, /Карта/);
});

test('manual excerpts retain PDF order, merge overlap and keep page numbers', async () => {
  const text = 'один два три четыре';
  const page = { text, captions: [] };
  const plan = newPlan();
  plan.omit[1] = [[5, 8]];
  assert.deepEqual(preparedText(page, 1, plan).split(/\s+/u), ['один', 'три', 'четыре']);
  plan.mode = 'fragments';
  plan.include[6] = [[0, 4]];
  plan.include[2] = mergeRanges([[9, 12], [5, 7], [6, 8]]);
  const prepared = plannedSource({ title: 'Книга', count: 7, getLayout: async () => page }, plan);
  assert.equal(prepared.firstPage, 2);
  assert.equal(prepared.includesPage(1), false);
  assert.equal(await prepared.getPage(2), 'два\nтри');
  assert.equal(await prepared.getPage(6), 'один');
  assert.equal((await prepared.getWords(2)).before, 0);
  assert.equal((await prepared.getWords(6)).before, 2);
  assert.equal((await prepared.getWords(6)).total, 3);
});

test('keeps PDF offsets through repeated words, removed references and soft hyphens', async () => {
  const text = 'Заголовок\n🪴 Это сло\u00adво (источник), это слово.\n113';
  const headers = [[0, text.indexOf('\n')], [text.indexOf('113'), text.length]];
  const pdf = { count: 7, getLayout: async (page, enabled) => ({ text, headers: enabled ? headers : [] }) };
  const plan = { ...newPlan(), headers: true, brackets: 'all' };
  const data = await plannedSource(pdf, plan).getWords(3);
  assert.deepEqual(data.tokens, ['🪴', 'Это', 'слово,', 'это', 'слово.']);
  assert.deepEqual(data.offsets, ['🪴', 'Это', 'сло\u00adво', 'это', 'слово.'].map(word => text.indexOf(word)));
  assert.deepEqual(preparedRanges({ text, headers }, 3, plan),
    [[headers[0][1], text.indexOf('(')], [text.indexOf(')') + 1, headers[1][0]]]);
  const original = await plannedSource(pdf, newPlan()).getWords(3);
  assert.equal(original.offsets[original.tokens.indexOf('слово.')], data.offsets.at(-1));
});

test('counts just the selection, independent of the number of unselected pages', async () => {
  const text = Array(391).fill('слово').join(' ');
  const source = plannedSource({ count: 242, getLayout: async number => {
    assert.equal(number, 200);
    return { text };
  } }, { ...newPlan(), mode: 'fragments', include: { 200: [[0, text.length]] } });
  const { before, total } = await source.getWords(200);
  assert.equal(before, 0);
  assert.equal(total, 391);
  assert.equal(remainingTime(total, 250), '1 мин 34 с');
});

test('a later unreadable fragment does not prevent opening the current one and can be retried', async () => {
  let broken = true;
  const source = plannedSource({ count: 2, getLayout: async number => {
    if (number === 2 && broken) throw Error('unreadable');
    return { text: 'текст' };
  } }, { ...newPlan(), mode: 'fragments', include: { 1: [[0, 5]], 2: [[0, 5]] } });
  assert.deepEqual((await source.getWords(1)).tokens, ['текст']);
  await assert.rejects(source.getWords(2), /unreadable/);
  broken = false;
  assert.equal((await source.getWords(2)).total, 2);
});

test('estimate on a sparse title page uses representative pages from the book', async () => {
  const seen = [];
  const source = plannedSource({ count: 101, getLayout: async number => {
    seen.push(number);
    return { text: number <= 2 ? 'Название' : 'текст из книги' };
  } }, newPlan());
  assert.equal((await source.getWords(1)).typical, 3);
  assert.equal((await source.getWords(2)).typical, 3);
  assert.equal(seen.length, 5);
});
