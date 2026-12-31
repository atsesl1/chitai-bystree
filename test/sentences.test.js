import test from 'node:test';
import assert from 'node:assert/strict';
import { sentenceStarts, sentenceTarget } from '../src/sentences.js';
import { pageTokens } from '../src/text.js';

test('starts keep initials, decimal values and abbreviated references together', () => {
  const { tokens } = pageTokens('См. рис. 2 и табл. 4. Проф. Д. И. Менделеев записал 3.14 и 3,14. Затем… «Готово!» Дальше.');
  assert.deepEqual([...sentenceStarts(tokens)], [0, 6, 14, 15, 16]);
  assert.deepEqual([...sentenceStarts([])], []);
});

test('a paragraph starts after a heading even without a stop, a wrapped line does not', () => {
  const { tokens, paragraphEnds } = pageTokens('Глава первая\n\nНочь была\nтихой. Луна светила.');
  assert.deepEqual([...sentenceStarts(tokens, paragraphEnds)], [0, 2, 5]);
});

test('each new line of dialogue remains reachable, without breaking wrapped initials or prose', () => {
  const { tokens, paragraphEnds } = pageTokens('Август\n—Кто там?\n—Это я!\n—Входи!\nИ началась вторая жизнь.');
  assert.deepEqual([...sentenceStarts(tokens, paragraphEnds)], [0, 1, 3, 5, 6]);
  assert.deepEqual([...paragraphEnds], [0, 2, 4, 5]);
  const wrapped = pageTokens('Как показал Д.\nИ. Менделеев, вода\nпрозрачна.\nДалее пример.');
  assert.deepEqual([...wrapped.paragraphEnds], [wrapped.tokens.indexOf('прозрачна.')]);
});

function book(texts, options = {}) {
  const pages = texts.map(pageTokens);
  const source = { count: pages.length, ...options };
  const loaded = [];
  async function getPage(number) {
    loaded.push(number);
    return pages[number - 1];
  }
  function target(page, index, direction, current = () => true) {
    return sentenceTarget(source, page, pages[page - 1], index, direction, getPage, current);
  }
  return { pages, target, loaded };
}

test('previous, restart and next target distinct starts without fetching other pages', async () => {
  const { target, pages, loaded } = book(['До.', 'Вступление. Первое предложение. Второе здесь. Третье.', 'После.']);
  const data = pages[1];
  assert.deepEqual(await target(2, 4, -1), { number: 2, data, start: 1 });
  assert.deepEqual(await target(2, 4, 0), { number: 2, data, start: 3 });
  assert.deepEqual(await target(2, 3, 1), { number: 2, data, start: 5 });
  assert.deepEqual(loaded, []);
});

test('a sentence can span filtered and empty pages in either direction', async () => {
  const { target, pages, loaded } = book(
    ['Запрещено.', 'Перед этим. Измерения', 'Таблица.', '', 'проходили в дневное время.', 'Следом ещё одно.', 'За пределами.'],
    { firstPage: 2, lastPage: 6, includesPage: n => n !== 3 },
  );
  const middle = { number: 2, data: pages[1], start: 2 };
  assert.deepEqual(await target(5, 0, 0), middle);
  assert.deepEqual(loaded, [4, 2]);
  assert.deepEqual(await target(6, 0, -1), middle);
  assert.deepEqual(await target(6, 0, 0), { number: 6, data: pages[5], start: 0 });
  assert.deepEqual(await target(2, 2, 1), { number: 6, data: pages[5], start: 0 });
  assert.deepEqual(await target(5, 2, -1), { number: 2, data: pages[1], start: 0 });
  assert.equal(await target(6, 0, 1), null);
  assert.ok(loaded.every(n => [2, 4, 5, 6].includes(n)));
});

test('the first sentence clamps to the first readable word, including across page breaks', async () => {
  const { target, pages } = book(['', 'По данным проф.', 'Иванова всё верно. Далее текст.']);
  pages[1].offsets = [15, 18, 25];
  const first = { number: 2, data: pages[1], start: 0 };
  assert.deepEqual(await target(3, 1, -1), first);
  assert.deepEqual(await target(3, 3, -1), first);
  assert.deepEqual(await target(2, 2, 1), { number: 3, data: pages[2], start: 3 });
});

test('a page-ending paragraph forces a boundary, and stale requests never continue scanning', async () => {
  const { target, pages, loaded } = book(['Заголовок', 'Введение в тему', 'с продолжением']);
  pages[0].paragraphEnds = new Set([0]);
  assert.deepEqual(await target(1, 0, 1), { number: 2, data: pages[1], start: 0 });
  assert.deepEqual(loaded, [2]);
  assert.equal(await target(3, 0, 0, () => loaded.length < 2), null);
  assert.deepEqual(loaded, [2, 2]);
});
