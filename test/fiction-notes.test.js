import test from 'node:test';
import assert from 'node:assert/strict';
import { fictionNotes, readPdfItems } from '../src/pdf-text.js';
import { scriptPieces } from '../src/pdf-blocks.js';
import { newPlan, plannedSource } from '../src/reading-plan.js';

function span(str, x, y, height = 12, width = 60) {
  return { str, transform: [height, 0, 0, height, x, y], height, width };
}

function layoutOf(...items) {
  const layout = {};
  const source = [span('Обещаю написать, как только приеду.', 50, 735), ...items, span('7', 290, 30, 10)];
  layout.text = readPdfItems(source, 600, [], layout, null, 800);
  assert.equal(layout.text, readPdfItems(source, 600));
  return layout;
}

test('paired notes remove raised numbers even after punctuation and between halves of a word', () => {
  const layout = layoutOf(
    span('Вдруг показались кон-', 50, 666),
    span('37', 111, 655, 7, 7), span('38', 211, 655, 7, 7),
    span('ные толпы,', 50, 651), span('а вдали лес', 150, 651), span('и потом', 250, 651),
    span('37', 65, 110, 6, 6), span('Пояснение редактора', 73, 106, 9),
    span('на двух строках.', 50, 95, 9),
    span('38', 65, 86, 6, 6), span('Ещё одно пояснение.', 73, 82, 9),
  );
  const notes = fictionNotes(layout);
  assert.deepEqual(notes.map(range => layout.text.slice(...range)), [
    '37\nПояснение редактора\nна двух строках.', '38\nЕщё одно пояснение.',
  ]);
  const body = omitted => scriptPieces(layout, 0, notes[0][0], omitted).map(p => p.value).join('');
  assert.match(body(notes), /кон-\n\nные толпы, а вдали лес и потом\n$/u);
  assert.match(body(notes.slice(0, 1)), /лес³⁸/u);
  assert.match(body([]), /37/u);
  const digit = layout.text.indexOf('37') + 1;
  assert.deepEqual(scriptPieces(layout, digit, digit + 1, notes), []);
  assert.equal(scriptPieces(layout, digit, digit + 1)[0].value, '7');
  assert.equal(layout.text.slice(notes[1][1]), '\n7');
});

test('small type or a matching number by itself cannot erase letters, dates or author notes', () => {
  const note = [span('1', 52, 94, 6, 4), span('Слово редактора.', 57, 90, 9)];
  const word = span('Слово', 50, 610);
  const raised = span('1', 110, 614, 7, 5);
  for (const layout of [
    layoutOf(word, ...note),
    layoutOf(word, span('1', 110, 610), ...note),
    layoutOf(word, span('2', 110, 614, 7), ...note),
    layoutOf(word, raised, span('19 окт. 1836. Издатель.', 50, 92, 9)),
    layoutOf(word, raised, note[0], span('Своими глазами. (Прим. автора.)', 57, 90, 9)),
  ]) assert.deepEqual(fictionNotes(layout), []);
});

test('a detached reference between two syllables preserves both bookmark anchors and punctuation', async () => {
  const layout = layoutOf(
    span('Мне вспомнились широ-', 50, 605),
    span('12', 110, 594, 7, 7), span('кие улицы,', 50, 590),
    span('наш дом (старый, но родной).', 125, 590),
    span('12', 65, 110, 6, 6), span('Примечание редактора.', 73, 106, 9),
  );
  assert.deepEqual(layout.scripts, []);
  const plan = newPlan();
  plan.science = { fiction: true, footnotes: { 1: fictionNotes(layout) }, scripts: true, joins: {} };
  const source = plannedSource({ count: 1, getLayout: async () => layout }, plan);
  const { tokens, offsets, continuations } = await source.getWords(1);
  const word = tokens.indexOf('широкие');
  assert.ok(word >= 0);
  assert.equal(offsets[word], layout.text.indexOf('широ-'));
  assert.equal(continuations.get(layout.text.indexOf('кие улицы')), word);
  assert.equal(offsets[word + 1], layout.text.indexOf('улицы,'));
  assert.match(tokens.join(' '), /широкие улицы, наш дом \(старый, но родной\)\./u);
  assert.doesNotMatch(tokens.join(' '), /12|редактора/u);
  plan.science.footnotes = {};
  assert.match(await source.getPage(1), /12\nПримечание редактора/u);
});

test('a flattened OCR call needs a matching editorial page reference and a unique anchor', async () => {
  const make = (sentence, note, height = 9) => layoutOf(
    span(sentence, 50, 620), span('Здесь продолжается письмо.', 50, 605),
    span('2', 68, 96, height, 3), span(note, 76, 96, height), span('(см. с. 40–42).', 50, 85, height),
  );
  const layout = make('Мы приехали к морю.2', 'Другая редакция этой главы');
  const notes = fictionNotes(layout);
  assert.deepEqual(notes.map(pair => layout.text.slice(...pair)), [
    '2 Другая редакция этой главы\n(см. с. 40–42).',
  ]);
  const plan = newPlan();
  plan.science = { fiction: true, footnotes: { 1: notes }, scripts: true, joins: {} };
  const source = plannedSource({ count: 1, getLayout: async () => layout }, plan);
  assert.match(await source.getPage(1), /морю\.\nЗдесь продолжается письмо\.\s+7$/u);
  for (const other of [
    make('Мы приехали к морю. 2', 'Записи'),
    make('Мы приехали к морю.3', 'Записи'),
    make('Цена 15.2', 'Записи'),
    make('Там.2 Потом.2', 'Записи'),
    make('Мы приехали к морю.2', 'Прим. автора'),
    make('Мы приехали к морю.2', 'Текст главы', 12),
    layoutOf(span('Мы приехали к морю.2', 50, 620), span('2 Текст без отсылки к страницам.', 60, 90, 9)),
  ]) assert.deepEqual(fictionNotes(other), []);
});
