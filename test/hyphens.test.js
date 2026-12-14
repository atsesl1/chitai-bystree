import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVocabulary, hyphenJoins } from '../src/hyphens.js';

function joined(text, vocabulary) {
  let result = '';
  let cursor = 0;
  for (const [from, to] of hyphenJoins(text, vocabulary)) {
    assert.ok(cursor <= from && from < to && to <= text.length);
    result += text.slice(cursor, from);
    cursor = to;
  }
  return result + text.slice(cursor);
}

test('joins line wraps at original UTF-16 offsets, including multiple breaks and soft hyphens', () => {
  const text = '🌱 Инфра- \r\n\tструктуры и ис-\nсле-\nдования, поч\u00ad\nвы.';
  assert.equal(joined(text), '🌱 Инфраструктуры и исследования, почвы.');
  assert.equal(joined('о\u00ad\nсень'), 'осень');
  assert.deepEqual(hyphenJoins('🌱 раз-\nдел'), [[6, 8]]);
  assert.equal(joined('сельско-\nхозяйственный участ-\nок'), 'сельскохозяйственный участок');
  assert.equal(joined('среднемного-\nлетних'), 'среднемноголетних');
});

test('a compound keeps its hyphen and loses only the intervening whitespace', () => {
  assert.deepEqual(hyphenJoins('научно-\nтехнический'), [[7, 8]]);
  assert.equal(joined('Научно-\nисследовательский и физико-\nхимический'), 'Научно-исследовательский и физико-химический');
  assert.equal(joined('эколого-\nэкономический'), 'эколого-экономический');
  assert.equal(joined('из-\nза, по-\nрусски, какой-\nто, Санкт-\nПетербург'), 'из-за, по-русски, какой-то, Санкт-Петербург');
  assert.equal(joined('soil-\nplant, long-\nterm, тест\u2011\nмодель'), 'soil-plant, long-term, тест\u2011модель');
});

test('preserves numbers, unit expressions, mixed scripts, dashes and incomplete words', () => {
  for (const text of [
    '2019-\n2021', '3-\nмерная', '25 мг-\nэкв/кг', 'CO2-\nэквивалент', 'pH-\nметр', 'x-\ny', 'доза –\nнорма',
    'почво-\nи водоохранные', 'микро-\nили макро-', 'земле-\n\nделие', 'агро-\nscience',
    'https://site.test/path-\nline', 'абзац-\nНовая тема', 'почво- и углерод-сберегающие',
  ]) assert.deepEqual(hyphenJoins(text), [], text);
});

test('whole words on other pages disambiguate terms without rewriting established hyphenated forms', () => {
  const vocabulary = buildVocabulary(['Фаза-переход. Erosion. Схема\u2010модель.', 'эксперт-группа и экспертгруппа']);
  const fragment = 'фаза-\nпереход, ero-\nsion, схема-\nмодель, эксперт-\nгруппа';
  assert.equal(joined(fragment, vocabulary), 'фаза-переход, erosion, схема-модель, эксперт-группа');
  assert.equal(joined('Этап-оценка и этап-\nоценка'), 'Этап-оценка и этап-оценка');
});
