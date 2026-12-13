import test from 'node:test';
import assert from 'node:assert/strict';
import { changeRange, paragraphRanges } from '../src/prepare.js';
import { newPlan, preparedText } from '../src/reading-plan.js';

test('paragraph selection keeps the original PDF offsets, wrapped lines and the final page number separate', () => {
  const text = 'Введение\nПервый абзац продолжается\nна новой строке.\nЕщё абзац.\n113';
  const ranges = paragraphRanges(text);
  assert.deepEqual(ranges.map(pair => text.slice(...pair)), [
    'Введение', 'Первый абзац продолжается\nна новой строке.', 'Ещё абзац.', '113',
  ]);
  const plan = newPlan();
  changeRange(plan.omit, 1, ranges[1], true);
  assert.deepEqual(preparedText({ text }, 1, plan).split(/\s+/u), ['Введение', 'Ещё', 'абзац.', '113']);
  changeRange(plan.omit, 1, ranges[1], false);
  assert.deepEqual(plan.omit, {});
  assert.equal(preparedText({ text }, 1, plan), text);
});

test('removing a paragraph inside a precise selection keeps its neighbours and other pages', () => {
  const pages = { 1: [[1, 21]], 2: [[3, 5]] };
  changeRange(pages, 1, [5, 16], false);
  assert.deepEqual(pages, { 1: [[1, 5], [16, 21]], 2: [[3, 5]] });
  changeRange(pages, 1, [5, 16], true);
  changeRange(pages, 2, [0, 7], false);
  assert.deepEqual(pages, { 1: [[1, 21]] });
});
