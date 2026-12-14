import test from 'node:test';
import assert from 'node:assert/strict';
import { rhythmFactors, wordDelay } from '../src/rhythm.js';
import { pageTokens, wordsFrom } from '../src/text.js';

test('steady holds each word for the original interval, including on resume', () => {
  for (const speed of [100, 250, 800]) {
    const factors = rhythmFactors(['И', 'многообразие', '24,5%.'], 'steady');
    assert.deepEqual(Array.from(factors, (f, i) => wordDelay(f, speed, 'steady', i)), Array(3).fill(60_000 / speed));
  }
});

test('long words, short breaks and sentence ends have distinct holds', () => {
  const [short, plain, long, comma, colon, end, quote, dots, question, dash] =
    rhythmFactors(['и', 'текст', 'исследование', 'текст,', 'текст:', 'текст.', '«текст!»', 'текст…', 'текст?»', '—'], 'adaptive');
  assert.ok(short < plain && plain < long && dash > plain);
  assert.ok(plain < comma && comma < colon && colon < end);
  assert.equal(quote, end);
  assert.equal(dots, end);
  assert.equal(question, end);
});

test('decimals, abbreviations, initials and internal dots do not trigger a full stop', () => {
  const [a, b, c, d, e, f, g, h] = rhythmFactors(['3,14', '3.14', '314', 'рис.', 'И.', 'т.е.', 'да', 'да.'], 'adaptive');
  assert.equal(a, b);
  assert.equal(b, c);
  assert.equal(d, g);
  assert.equal(e, g);
  assert.equal(f, g);
  assert.ok(g < h);
});

test('science holds numbers, units and acronyms longer relative to ordinary prose', () => {
  const sample = ['слово', '12,5%', 'кг', 'СОС', 'CO₂', 'мг/кг', '±'];
  const standard = rhythmFactors(sample, 'adaptive');
  const science = rhythmFactors(sample, 'science');
  for (let i = 1; i < sample.length; i++) {
    assert.ok(science[i] / science[0] > standard[i] / standard[0], sample[i]);
  }
});

test('each page keeps its time budget and no outlier can monopolize it', () => {
  for (const mode of ['steady', 'adaptive', 'science']) {
    for (const page of [[], ['Раз.'], ['слово', 'слово'], Array(150).fill('и').concat('достопримечательность!'),
      ['а', ...Array(150).fill('2025,89%…')], ['А', 'это', 'текст', 'для', 'оценки', 'скорости.']]) {
      const factors = rhythmFactors(page, mode);
      assert.equal(factors.length, page.length);
      assert.ok(factors.every(f => f >= .659 && f <= 2.051));
      assert.ok(Math.abs(factors.reduce((a, b) => a + b, 0) - page.length) < 1e-8);
    }
  }
});

test('a brief soft start ends after the third word and scales with speed', () => {
  for (const mode of ['adaptive', 'science']) {
    const [a, b, c, d] = [0, 1, 2, 3].map(step => wordDelay(1, 300, mode, step));
    assert.ok(a > b && b > c && c > d);
    assert.equal(d, 200);
    assert.equal(wordDelay(1, 600, mode, 0), a / 2);
  }
});

test('real paragraph breaks get a longer hold without moving tokens or slowing each PDF line', () => {
  const sample = '\n\nтекст.\nтекст.\r\n \r\nтекст.\n\n\nтекст.\u2029текст.\n\n';
  const { tokens, paragraphEnds } = pageTokens(sample);
  assert.deepEqual(tokens, wordsFrom(sample));
  assert.deepEqual([...paragraphEnds], [1, 2, 3]);
  const factors = rhythmFactors(tokens, 'adaptive', paragraphEnds);
  assert.ok(factors[1] > factors[0] && factors[0] === factors[4]);
  assert.deepEqual(pageTokens('  …\n\n  '), { tokens: [] });
  assert.deepEqual(pageTokens('Пере\u00adнос\nслова'), { tokens: ['Перенос', 'слова'] });
});
