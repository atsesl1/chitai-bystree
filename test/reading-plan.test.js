import test from 'node:test';
import assert from 'node:assert/strict';
import { introEnd, mergeRanges, newPlan, plannedSource, preparedText } from '../src/reading-plan.js';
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
});
