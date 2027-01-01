import test from 'node:test';
import assert from 'node:assert/strict';
import { detectChapters, outlineEntries } from '../src/chapters.js';

function book(...pages) {
  return {
    count: pages.length,
    getLayout(page) {
      const value = pages[page - 1];
      return typeof value === 'string' ? { text: value } : value;
    },
  };
}

test('outline resolves nested named and explicit destinations, skipping broken and external links', async () => {
  const ref = { num: 33, gen: 0 };
  const doc = {
    numPages: 4,
    getOutline: () => [
      { title: 'Внешняя ссылка', url: 'https://example.com' },
      { title: 'Ошибка', dest: 'broken' },
      { title: 'За пределами', dest: [4] },
      { title: 'Первая', dest: 'start', items: [{ title: 'Горы', dest: [1] }] },
      { title: 'Вторая', dest: [3] },
    ],
    getDestination(name) {
      if (name !== 'start') throw new Error();
      return [ref];
    },
    getPageIndex(obj) { return obj === ref ? 1 : -1; },
  };
  const source = book('', '☀️\nПервая\nТекст.\nГоры\nДругой абзац.', '', 'Текст последней главы.');
  source.getOutline = () => outlineEntries(doc);
  assert.deepEqual(await detectChapters(source), [
    { title: 'Первая', page: 2, offset: 3, level: 0 },
    { title: 'Горы', page: 2, offset: source.getLayout(2).text.indexOf('Горы'), level: 1 },
    { title: 'Вторая', page: 4, offset: 0, level: 0 },
  ]);
});

test('printed contents use verified headings on the physical page, including translated subheadings', async () => {
  const text = '1. Полевые опыты\nВводный текст.\n1.1. Field investigations\nSummary';
  const pdf = book('Обложка', 'Содержание\nВведение … 3\n1. Полевые\nопыты . . . 4\n1.1. Полевые исследования … 4',
    'Условные обозначения', 'Введение\nТекст.', text);
  assert.deepEqual(await detectChapters(pdf), [
    { title: 'Введение', page: 4, offset: 0, level: 0 },
    { title: '1. Полевые опыты', page: 5, offset: 0, level: 0 },
    { title: '1.1. Полевые исследования', page: 5, offset: text.indexOf('1.1.'), level: 1 },
  ]);
});

test('recognizes collection titles and ignores contents and duplicated running headers', async () => {
  const pdf = book('Сборник', 'Содержание\nСентябрь ... 2\nАвгуст ... 3',
    'Сентябрь\nТекст.', { text: 'Сентябрь\nЕщё текст.', headers: [[0, 9]] }, 'Август\nДождь.');
  assert.deepEqual((await detectChapters(pdf)).map(e => [e.title,e.page]), [['Сентябрь',3], ['Август',5]]);
});

test('text fallback preserves original UTF-16 offsets, skips margins, captions and citations', async () => {
  const pdf = book('Книга\n Введение\nТекст.', {text: 'Введение\nОбъекты и методы исследования\nПроба.', headers:[[0,9]]},
    { text: 'Методы\nРезультаты и обсуждение', captions:[[0,6]] },
    'Заключение\nТекст.\nСписок литературы\n1. Название публикации\nМосква, 2025.');
  pdf.getOutline = () => { throw new Error(); };
  const results = await detectChapters(pdf);
  assert.deepEqual(results.map(e=>e.title), [
    'Введение', 'Объекты и методы исследования', 'Результаты и обсуждение', 'Заключение', 'Список литературы',
  ]);
  for (const {title,page,offset} of results) assert.ok(pdf.getLayout(page).text.startsWith(title, offset));
});

test('fiction, empty text, cancellation and unreadable pages', async () => {
  const pdf = book(null, 'Пролог\nНочь.', 'Глава первая\nУтро.\nЭпилог');
  assert.deepEqual((await detectChapters(pdf)).map(e=>e.title), ['Пролог','Глава первая','Эпилог']);
  assert.deepEqual(await detectChapters(book('Текст о главе номер два.', '')), []);
  let active = true;
  pdf.getLayout = n => { assert.equal(n,1); active = false; return {text:'Глава 1'}; };
  assert.deepEqual(await detectChapters(pdf, () => active), []);
});
