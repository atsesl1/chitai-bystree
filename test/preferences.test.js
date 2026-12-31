import test from 'node:test';
import assert from 'node:assert/strict';
import { createPreferences } from '../src/preferences.js';

const defaults = { speed: 250, rhythm: 'adaptive', groupSize: 1, ramp: true };
const personal = { speed: 100, rhythm: 'science', groupSize: 3, ramp: false };

function memory() {
  const entries = new Map();
  return {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
  };
}

test('a PDF inherits legacy defaults until edited, then keeps its own settings after a restart', () => {
  const store = memory();
  store.setItem('reading-speed', '475');
  store.setItem('chitai:rhythm', 'steady');
  store.setItem('chitai:bookmark:v1:a', 'untouched');
  const settings = createPreferences(store);
  const legacy = { ...defaults, speed: 475, rhythm: 'steady' };
  assert.deepEqual(settings.load('a'), legacy);
  assert.equal(settings.save('a', { ...personal, title: 'Private' }), true);
  assert.deepEqual(settings.load(), legacy);
  assert.deepEqual(settings.load('b'), legacy);
  assert.equal(store.getItem('chitai:bookmark:v1:a'), 'untouched');
  assert.deepEqual(JSON.parse(store.getItem('chitai:preferences:v1:a')), personal);
  const general = { ...defaults, speed: 800, groupSize: 2 };
  settings.save(null, general);
  const reopened = createPreferences(store);
  assert.deepEqual(reopened.load('a'), personal);
  assert.deepEqual(reopened.load('b'), general);
  assert.deepEqual(reopened.load(), general);
});

test('malformed preferences fall back field by field without affecting other PDFs', () => {
  const store = memory();
  const settings = createPreferences(store);
  assert.deepEqual(settings.load(), defaults);
  settings.save('a', personal);
  store.setItem('chitai:preferences:v1', 'broken');
  assert.deepEqual(settings.load('a'), personal);
  store.setItem('chitai:preferences:v1:b', 'broken');
  assert.deepEqual(settings.load('b'), defaults);
  for (const speed of [75, 110, 825, '500', {}, null]) {
    store.setItem('chitai:preferences:v1:b', JSON.stringify({ speed, groupSize: 0, rhythm: 'science', ramp: 'false' }));
    assert.deepEqual(settings.load('b'), { ...defaults, rhythm: 'science' });
  }
});

test('blocked storage keeps edits separate for the session and permits a later retry', () => {
  const store = memory();
  const write = store.setItem;
  store.setItem = () => { throw new Error('quota'); };
  const settings = createPreferences(store);
  assert.equal(settings.save('a', personal), false);
  assert.deepEqual(settings.load('a'), personal);
  assert.deepEqual(settings.load('b'), defaults);
  store.setItem = write;
  assert.equal(settings.save('a', defaults), true);
  assert.deepEqual(settings.load('a'), defaults);
  assert.deepEqual(createPreferences().load('a'), defaults);
});
