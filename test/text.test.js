import test from 'node:test';
import assert from 'node:assert/strict';
import { clampSpeed, focusWord, wordsFrom } from '../src/text.js';
import { marginRanges, readPdfItems, readPdfPage } from '../src/pdf-text.js';

test('Cyrillic, punctuation and combined Unicode characters stay intact', () => {
  assert.deepEqual(wordsFrom('  Ско\u00adрость.\n Hello! '), ['Скорость.', 'Hello!']);
  assert.deepEqual(focusWord('«и\u0306»'), ['«', 'и\u0306', '»']);
  assert.deepEqual(focusWord('«чтение»'), ['«чте', 'н', 'ие»']);
  assert.equal(clampSpeed(undefined), 250);
  assert.equal(clampSpeed(825), 800);
  assert.equal(clampSpeed(82), 100);
});

test('focus stays on a middle grapheme, with a consistent tie break and no lost punctuation', () => {
  assert.deepEqual(focusWord('скорочтение'), ['скоро', 'ч', 'тение']);
  assert.deepEqual(focusWord('слово'), ['сл', 'о', 'во']);
  assert.deepEqual(focusWord('чтение'), ['чте', 'н', 'ие']);
  assert.deepEqual(focusWord('по-русски'), ['по-р', 'у', 'сски']);
  assert.deepEqual(focusWord('12,34'), ['12,', '3', '4']);
  assert.deepEqual(focusWord('я.'), ['', 'я', '.']);
  assert.deepEqual(focusWord('...'), ['.', '.', '.']);
  assert.deepEqual(focusWord(''), ['', '', '']);
  for (const token of ['дневное', 'программирование', 'осведомлённость', '«внимание»,', 'биосфера', 'чтение!']) {
    const parts = focusWord(token);
    assert.equal(parts.join(''), token);
    assert.ok(Math.abs(parts[0].length - parts[2].length) <= 1, token);
  }
});

const span = (str, x, y, width = 150) => ({ str, transform: [12, 0, 0, 12, x, y], height: 12, width });

test('a full-page figure can have a centered multiline title, while a running reference is prose', () => {
  const captions = [];
  const text = readPdfItems([
    span('Fig. 3.1) shows a change.', 40, 700),
    span('Рис. 1. Схема работы', 100, 160, 400),
    span('в разных условиях', 130, 146, 340),
    span('Пояснение к методу.', 40, 110),
  ], 600, captions);
  assert.deepEqual(captions.map(([a,b]) => text.slice(a,b)), ['Рис. 1. Схема работы\nв разных условиях']);
});

test('flattened pages retain prose beside a rotated figure and suppress a corroborated margin', () => {
  const label = {...span('Рис. 1. Карта',20,500),transform:[0,12,-12,0,20,500]};
  const captions = [];
  const text = readPdfItems([span('Заголовок книги 12',30,720),label,span('Текст главы.',10,300)],600,captions);
  assert.equal(text.slice(...captions[0]), label.str);
  assert.equal(text.slice(...marginRanges(text,[{delta:1,text:'Заголовок книги\nТекст.\n13'}])[0]),'Заголовок книги 12 ');
  assert.deepEqual(marginRanges(text,[{delta:1,text:'Заголовок книги\nТекст.\n14'}]),[]);
});

test('margin filter uses neighbouring pages and keeps numbers and unique headings in the body', () => {
  const text = 'Раздел\nЧасть вторая\nДанные\n2023\nИтог\n113';
  const neighbours = [-2, 2].map(delta => ({ delta, text: 'Раздел\nЧасть вторая\nДругие данные\n' + (113 + delta) }));
  const ranges = marginRanges(text, neighbours);
  assert.deepEqual(ranges.map(([a, b]) => text.slice(a, b)), ['Раздел\nЧасть вторая\n', '113']);
  assert.deepEqual(marginRanges('Название\nДанные\n2023', neighbours), []);
});

test('extracts a heading from large title lines without changing raw PDF text', () => {
  const info = {};
  const items = ['Университет', 'Название', 'исследования', 'Москва', '2023'].map((line, i) =>
    ({ ...span(line, 40, 750 - i * 32), height: i === 1 || i === 2 ? 19 : 12 }));
  assert.equal(readPdfItems(items, 600, [], info), items.map(item => item.str).join('\n'));
  assert.equal(info.title, 'Название исследования');
});

test('PDF page text can span chunks in WebKit streams without async iteration', async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue({ items: [span('Первая', 45, 760)] });
      controller.enqueue({ items: [span('строка', 250, 760)] });
      controller.close();
    },
  });
  Object.defineProperty(stream, Symbol.asyncIterator, { value: undefined });
  const page = { streamTextContent: () => stream, view: [0, 0, 600, 800] };
  assert.equal(await readPdfPage(page), 'Первая строка');
  assert.equal(stream.locked, false);
});

test('a regular two-column page reads down each column', () => {
  const items = [
    span('A heading that crosses the gutter', 45, 760, 340),
    span('Left 1', 45, 710), span('Right 1', 325, 710),
    span('Right 3', 325, 682), span('Left 2', 45, 696),
    span('Right 2', 325, 696), span('Left 3', 45, 682),
  ];
  assert.equal(readPdfItems(items, 600), 'A heading that crosses the gutter\nLeft 1\nLeft 2\nLeft 3\nRight 1\nRight 2\nRight 3');
});

test('a verified footer in the middle of two-column output keeps stable PDF offsets', () => {
  const items = [span('A', 45, 710), span('D', 325, 710), span('B', 45, 690), span('E', 325, 690),
    span('C', 45, 670), span('F', 325, 670), span('17', 215, 32, 24)];
  const info = {};
  const text = readPdfItems(items, 600, [], info);
  assert.equal(text, 'A\nB\nC\n17\nD\nE\nF');
  assert.deepEqual(marginRanges(text, [{ delta: 1, text: 'Заголовок\nСтраница\n18' }], info.footer), [[6, 8]]);
  assert.deepEqual(marginRanges(text, [], info.footer), []);
});

test('nearby text fragments and single-column pages preserve word boundaries', () => {
  const items = [span('скор', 45, 760, 18), span('ость', 63, 760, 19), span('чтения', 87, 760, 28), span('English', 45, 745)];
  assert.equal(readPdfItems(items, 600), 'скорость чтения\nEnglish');
  assert.equal(readPdfItems([{ str: ' ' }], 600), '');
});
