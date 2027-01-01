import test from 'node:test';
import assert from 'node:assert/strict';
import { searchBook } from '../src/search.js';
import { newPlan, plannedSource } from '../src/reading-plan.js';

async function indexed(text, plan = newPlan(), page = 1) {
  const pdf = { count: page, getLayout: async () => ({ text }) };
  return { page, text, ...await plannedSource(pdf, plan).getWords(page) };
}

test('book search returns exact reading anchors through Unicode, spacing, hyphens and case', async () => {
  const text = '🌿 Изучение черно-\nзёма и   поч\u00adвы.\nЧернозём.';
  const page = await indexed(text);
  const hits = [...searchBook([page], '  ЧЕРНОЗЕМА  И ПОЧВЫ  ')];
  assert.equal(hits.length, 1);
  assert.deepEqual(hits[0], { page: 1, offset: text.indexOf('черно'), included: true,
    before: '🌿 Изучение ', match: 'чернозёма и почвы', after: '. Чернозём.' });
  assert.equal([...searchBook([page], 'зем')].length, 2);
});

test('removed passages remain searchable and prepared phrases can span them', async () => {
  const text = 'Лес (лес) и лес.';
  const page = await indexed(text, { ...newPlan(), brackets: 'all' });
  assert.deepEqual([...searchBook([page], 'лес')].map(h => [h.offset, h.included]),
    [[0, true], [4, false], [12, true]]);
  assert.equal([...searchBook([page], 'лес и лес')][0].included, true);
  assert.equal([...searchBook([page], 'лес (лес)')][0].included, false);
});

test('results preserve page order, repeated substrings, literal queries and excluded pages', async () => {
  const pages = [await indexed('Тото.* [x]'), { page: 2, text: '' }, { page: 3, text: 'То' }];
  assert.deepEqual([...searchBook(pages, 'то')].map(h => [h.page, h.included]), [[1,true], [1,true], [3,false]]);
  assert.equal([...searchBook(pages, '.* [x]')].length, 1);
  assert.deepEqual([...searchBook(pages, ' \t ')], []);
});
