import test from 'node:test';
import assert from 'node:assert/strict';
import { openBookmark, pdfId } from '../src/bookmark.js';
import { newPlan } from '../src/reading-plan.js';

function memory() {
  const entries = new Map();
  return {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
  };
}

test('identical bytes share a bookmark, different bytes stay separate', async () => {
  const a = await pdfId(Uint8Array.of(1, 2, 3));
  const copy = await pdfId(Uint8Array.of(1, 2, 3));
  const b = await pdfId(Uint8Array.of(1, 2, 4));
  assert.equal(a, copy);
  assert.notEqual(a, b);
  const store = memory();
  const open = id => openBookmark(id, 5, store, assert.fail);
  const book = open(a);
  const plan = { ...newPlan(), mode: 'fragments', include: { 2: [[2, 18]], 5: [[5, 22]] }, brackets: 'sources', captions: true };
  book.setPlan(plan);
  const position = { page: 5, word: 1, finished: false };
  book.savePosition(position);
  assert.deepEqual(open(copy).plan, plan);
  assert.deepEqual(open(copy).position, position);
  assert.deepEqual(open(b).plan, newPlan());
  assert.equal(open(b).position, null);
  open(copy).setPlan(newPlan());
  assert.equal(open(a).position, null);
  assert.deepEqual(open(a).plan, newPlan());
});

test('invalid ranges, unsupported data and damaged words safely recover per book', () => {
  const read = raw => openBookmark('x', 3, { getItem: () => raw }, assert.fail);
  assert.deepEqual(read('unreadable').plan, newPlan());
  for (const include of [{ 4: [[0, 1]] }, { 1: [[3, 2]] }, { 1: [null] }, {}]) {
    const raw = JSON.stringify({ plan: { ...newPlan(), mode: 'fragments', include }, position: { page: 1, word: 1, finished: false } });
    assert.deepEqual(read(raw).plan, newPlan());
    assert.equal(read(raw).position, null);
  }
  const plan = { ...newPlan(), startPage: 2 };
  const recovered = read(JSON.stringify({ plan, position: { page: 4, word: -1, finished: false } }));
  assert.deepEqual(recovered.plan, plan);
  assert.equal(recovered.position, null);
});

test('unavailable writes report once and a later checkpoint retries', () => {
  const store = memory();
  const put = store.setItem;
  store.setItem = () => { throw new Error('full'); };
  let warnings = 0;
  const book = openBookmark('a', 2, store, () => warnings++);
  const position = { page: 2, word: 0, finished: true };
  book.setPlan(newPlan());
  book.savePosition(position);
  assert.equal(warnings, 1);
  store.setItem = put;
  book.savePosition(position);
  assert.deepEqual(openBookmark('a', 2, store, assert.fail).position, position);
});

test('legacy positions gain durable PDF offsets and survive a filter edit', () => {
  const store = memory();
  const old = newPlan();
  delete old.headers;
  const position = { page: 3, word: 4, finished: false };
  store.setItem('chitai:bookmark:v1:x', JSON.stringify({ plan: old, position }));
  const book = openBookmark('x', 7, store, assert.fail);
  assert.equal(book.plan.headers, false);
  assert.deepEqual(book.position, position);
  const anchored = { ...position, offset: 31, fraction: 0.3, remainingWords: 701 };
  book.savePosition(anchored);
  book.setPlan({ ...book.plan, captions: true }, book.position);
  const reopened = openBookmark('x', 7, store, assert.fail);
  assert.equal(book.plan.captions, true);
  assert.equal(reopened.plan.captions, true);
  assert.deepEqual(reopened.position, anchored);
});
