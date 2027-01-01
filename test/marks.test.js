import test from 'node:test';
import assert from 'node:assert/strict';
import { createMarks } from '../src/marks.js';

function memory() {
  const entries = new Map();
  return {
    get length() { return entries.size; },
    key: i => [...entries.keys()][i] ?? null,
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
  };
}

const first = { page: 1, offset: 0, word: 0, title: 'Введение' };
const second = { page: 1, offset: 50, word: 7, title: 'Наблюдения' };
const third = { page: 3, offset: 0, word: 0, title: 'Итоги' };

test('marks are ordered by PDF position, isolated from other books and independent of autosave', () => {
  const storage = memory();
  storage.setItem('chitai:bookmark:v1:a', 'autosave');
  const a = createMarks(storage, 'a', 3);
  assert.ok(a.add(third));
  assert.ok(a.add({ ...first, title: ' Введение ', content: 'private' }));
  assert.ok(a.add(second));
  assert.equal(a.add({ ...second, word: 1, title: 'Дубль' }), false);
  a.list()[0].title = 'mutated';
  assert.deepEqual(createMarks(storage, 'a', 3).list(), [first, second, third]);
  assert.deepEqual(createMarks(storage, 'b', 3).list(), []);
  assert.ok(a.rename(first, 'Начало'));
  assert.ok(a.remove(second));
  assert.deepEqual(createMarks(storage, 'a', 3).list(), [{ ...first, title: 'Начало' }, third]);
  assert.equal(storage.getItem('chitai:bookmark:v1:a'), 'autosave');
  assert.ok(!storage.getItem('chitai:marks:v1:a:1:0').includes('private'));
});

test('stale windows cannot replace a different title, recreate a removed mark or lose unrelated edits', () => {
  const storage = memory(), warnings = [];
  const a = createMarks(storage, 'book', 3);
  const b = createMarks(storage, 'book', 3, msg => warnings.push(msg));
  a.add(first);
  const [before] = b.list();
  a.rename(first, 'В другом окне');
  assert.equal(b.rename(before, 'Правка'), false);
  assert.equal(b.remove(before), false);
  assert.ok(b.add(second));
  assert.ok(a.remove(second));
  assert.equal(b.rename(second, 'Не восстановить'), false);
  assert.deepEqual(b.list(), [{ ...first, title: 'В другом окне' }]);
  assert.equal(warnings.length, 3);
});

test('invalid inputs and damaged records never overwrite good data or move the anchor', () => {
  const storage = memory(), warnings = [];
  const a = createMarks(storage, 'a', 3, msg => warnings.push(msg));
  for (const bad of [{ page: 4 }, { page: 0 }, { offset: -1 }, { word: 1.5 }, { word: '2' },
    { title: '' }, { title: {} }, { title: 'я'.repeat(161) }]) assert.equal(a.add({ ...first, ...bad }), false);
  a.add(first);
  assert.equal(a.rename(first, '  '), false);
  const key = 'chitai:marks:v1:a:1:50';
  for (const raw of ['broken', JSON.stringify(third), 'null']) {
    storage.setItem(key, raw);
    assert.deepEqual(a.list(), [first]);
    assert.equal(a.add(second), false);
    assert.equal(storage.getItem(key), raw);
  }
  assert.ok(warnings.length > 0);
});

test('temporary changes survive quota errors and never silently replace a concurrent edit', () => {
  const storage = memory(), warnings = [];
  const a = createMarks(storage, 'a', 3, msg => warnings.push(msg));
  a.add(first);
  const write = storage.setItem;
  storage.setItem = () => { throw Error('quota'); };
  assert.equal(a.rename(first, 'Черновик'), false);
  assert.equal(a.list()[0].title, 'Черновик');
  storage.setItem = write;
  const b = createMarks(storage, 'a', 3);
  assert.deepEqual(b.list(), [first]);
  b.rename(first, 'Правка');
  assert.equal(a.remove(a.list()[0]), false);
  assert.equal(a.list()[0].title, 'Правка');
  assert.equal(warnings.length, 2);
  storage.getItem = () => { throw Error('blocked'); };
  assert.equal(a.add(second), false);
  assert.deepEqual(a.list(), [{ ...first, title: 'Правка' }, second]);
});

test('no file identity or storage means in-memory marks only', () => {
  const storage = memory();
  for (const a of [createMarks(storage, null, 3), createMarks(null, 'a', 3)]) {
    assert.equal(a.add(first), false);
    assert.deepEqual(a.list(), [first]);
    assert.equal(a.remove(first), false);
    assert.deepEqual(a.list(), []);
  }
  assert.equal(storage.length, 0);
});
