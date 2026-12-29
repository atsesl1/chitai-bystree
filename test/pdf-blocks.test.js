import test from 'node:test';
import assert from 'node:assert/strict';
import { readPdfItems, readPdfPage } from '../src/pdf-text.js';
import { scriptPieces } from '../src/pdf-blocks.js';
import { newPlan, plannedSource } from '../src/reading-plan.js';
import { analyzeScience, scientificPlan } from '../src/science.js';

function span(str, x, y, height = 12, width = 46) {
  return { str, transform: [height, 0, 0, height, x, y], height, width };
}

function analyze(items, tree) {
  const layout = {};
  layout.text = readPdfItems(items, 600, [], layout, tree, 800);
  assert.equal(layout.text, readPdfItems(items, 600));
  return layout;
}

const marked = (id, item) => [{ type: 'beginMarkedContentProps', id }, item, { type: 'endMarkedContent' }];
const table = { role: 'Table', children: [1, 2, 3].map(id => ({ type: 'content', id })) };

test('a tagged table keeps adjacent body paragraphs and includes the unnumbered caption', async () => {
  const items = [
    span('🌱 Сохранить объяснение опыта.', 50, 700),
    span('План работы представлен в таблице.', 50, 680),
    span('Таблица – Показатели', 50, 660),
    ...marked(1, span('Температура', 50, 640)),
    ...marked(2, span('Влажность', 50, 620)),
    ...marked(3, span('Суммарные итоги', 50, 600)),
    span('Перейдём к следующей таблице.', 50, 580),
  ];
  const page = {
    view: [0, 0, 600, 800],
    getStructTree: async () => table,
    streamTextContent({ includeMarkedContent }) {
      assert.equal(includeMarkedContent, true);
      return new ReadableStream({ start(c) { c.enqueue({ items }); c.close(); } });
    },
  };
  const info = {};
  const text = await readPdfPage(page, [], info);
  assert.deepEqual(info.tables.map(pair => text.slice(...pair)), [
    'План работы представлен в таблице.\nТаблица – Показатели\nТемпература\nВлажность\nСуммарные итоги',
  ]);
  page.getStructTree = async () => { throw Error('Invalid tree'); };
  assert.equal(await readPdfPage(page, [], {}), text);
  const contents = analyze([1, 2, 3].flatMap(id =>
    marked(id, span('Глава ……… ' + id, 50, 700 - id * 20))), table);
  assert.deepEqual(contents.tables, []);
});

test('multiline caption, repeated table columns and a return to prose', () => {
  const { text, tables } = analyze([
    span('Таблица 1. Влияние', 30, 720, 10), span('режима освещения', 30, 705, 10),
    span('Год', 35, 690, 9), span('Опыт', 195, 690, 9), span('Контроль', 345, 690, 9),
    span('2023', 35, 675, 9), span('10', 195, 675, 9), span('12', 345, 675, 9),
    span('2024', 35, 660, 9), span('18', 195, 660, 9), span('14', 345, 660, 9),
    span('В таблице показана разница.', 30, 645, 12, 340),
  ]);
  assert.equal(tables.length, 1);
  assert.match(text.slice(...tables[0]), /^Таблица 1/u);
  assert.equal(text.slice(tables[0][1]), '\nВ таблице показана разница.');
});

test('untagged number grid is distinct from lists and two-column prose', () => {
  const grid = [['Участок', 'А', 'Б'], ['Поле', '3', '4'], ['Сад', '7', '8']];
  const items = grid.flatMap((row, i) => row.map((cell, j) => span(cell, 40 + j * 120, 600 - i * 18)));
  const layout = analyze(items);
  assert.deepEqual(layout.tables, [[0, layout.text.length]]);
  assert.deepEqual(analyze(items.filter((_, n) => n % 3 !== 2)).tables, []);
  const prose = [span('Таблица констант. Инструкция.', 40, 710), ...[1, 2, 3].flatMap(i => [
    span('Фраза слева ' + i, 40, 700 - i * 20), span('Фраза справа ' + i, 320, 700 - i * 20),
  ])];
  assert.deepEqual(analyze(prose).tables, []);
});

test('small diagram labels form a grid above a numbered figure, without consuming prose', () => {
  const paragraph = span('Сохраняем описание схемы.', 35, 715, 12, 340);
  const title = span('Классы земель', 80, 683, 8);
  const grid = ['Поле', 'Сад', 'Лес', 'Луг'].flatMap((name, i) =>
    [name, 'Высокий', 'Средний'].map((cell, j) => span(cell, 40 + j * 110, 660 - i * 18, 8)));
  const figure = span('Рис. 2.3. Факторы роста', 55, 580, 10, 340);
  const layout = analyze([paragraph, title, ...grid, figure, span('Дальше выводы.', 45, 555)]);
  assert.equal(layout.tables.length, 1);
  const [start, end] = layout.tables[0];
  assert.deepEqual(layout.diagramStarts, [start]);
  assert.equal(layout.text.slice(0, start), paragraph.str + '\n');
  assert.equal(layout.text.slice(end), '\n' + figure.str + '\nДальше выводы.');
  assert.deepEqual(analyze([paragraph, title, ...grid]).tables, []);
  assert.deepEqual(analyze([paragraph, ...grid.filter((_, n) => n % 3 !== 2), figure]).tables, []);
  assert.deepEqual(analyze([paragraph, ...grid, span('Fig. 2.3) shows results.', 50, 580, 10)]).tables, []);
});

test('rotated numeric table cells do not consume later body text', () => {
  const rotated = span('Сад', 25, 670);
  rotated.transform = [0, 9, -9, 0, 25, 670];
  const layout = analyze([
    span('Таблица 2. Итоги', 20, 700), rotated,
    ...Array.from({ length: 10 }, (_, i) => span(String(i), 50, 660 - 10 * i)),
    span('Выводы по эксперименту.', 20, 510),
  ]);
  assert.equal(layout.tables.length, 1);
  assert.equal(layout.text.slice(layout.tables[0][1]), ' Выводы по эксперименту.');
});

test('a separate raised marker starts a footnote, a running footer is not part of it', () => {
  const items = [
    span('Длинная первая строка для определения основного шрифта.', 50, 700),
    span('Посев на выделенном участке площадью', 50, 154),
    span('1 кг/м² — без внесения биоудобрений.', 50, 138),
    span('1', 50, 90, 6, 6), span('Источник приведён в', 57, 86, 9),
    span('отчёте исследователей.', 50, 76, 9), span('128', 250, 35, 11),
  ];
  const { footnotes, text } = analyze(items);
  assert.deepEqual(footnotes.map(pair => text.slice(...pair)), ['1\nИсточник приведён в\nотчёте исследователей.']);
  assert.deepEqual(analyze(items.slice(0, 3)).footnotes, []);
});

test('a tightly set note marker is recognized without treating a unit of measure as one', () => {
  const body = span('Содержание первой строки основного текста.', 40, 700);
  const layout = analyze([body, span('1', 40, 82, 6, 4), span('Подробности опыта.', 44, 80, 9)]);
  assert.deepEqual(layout.footnotes.map(pair => layout.text.slice(...pair)), ['1Подробности опыта.']);
  assert.deepEqual(analyze([body, span('1 кг/м² сохранилось в почве.', 40, 80, 9)]).footnotes, []);
});

test('script pieces preserve every digit and its original offsets even for partial selections', () => {
  const layout = analyze([
    span('СО', 40, 700, 14, 17), span('2', 57, 697, 9, 4), span('в воздухе', 66, 700, 14),
    span('13', 42, 675, 9, 8), span('C', 50, 670, 14),
    span('м', 60, 630, 14, 12), span('2', 72, 635, 9),
  ]);
  const pieces = scriptPieces(layout, 0, layout.text.length);
  assert.equal(pieces.map(p => p.value).join('').replace(/\s+/g, ' '), 'СО₂ в воздухе ¹³C м²');
  assert.equal(pieces.find(p => p.prefix).value, '¹³');
  for (const piece of pieces) assert.equal(piece.end - piece.start, piece.value.length);
  const offset = layout.text.indexOf('2');
  assert.deepEqual(scriptPieces(layout, offset, offset + 1), [{ start: offset, end: offset + 1, value: '2' }]);
  assert.equal(scriptPieces(layout, 0, 2)[0].value, 'СО');
});

test('raised minus variants and a temperature sign follow their units, not the preceding line', async () => {
  const layout = analyze([
    span('Вы-', 50, 720), span('–1', 170, 704, 8, 7),
    span('сокий пик 900–1250 см', 50, 700, 12, 120), span(',', 177, 700),
    span('−1', 170, 684, 8, 7), span('1476 см', 50, 680, 12, 120),
    span('-1', 170, 664, 8, 7), span('2846 см', 50, 660, 12, 120),
    span('в ин-', 50, 640), span('о', 170, 624, 8, 5),
    span('тервале до 800', 50, 620, 12, 120), span('С.', 175, 620),
    span('95–100 °C', 50, 600),
  ]);
  const plan = { ...newPlan(), science: { scripts: true, joins: {} } };
  const source = plannedSource({ count: 1, getLayout: async () => layout }, plan);
  const { tokens, offsets, continuations } = await source.getWords(1);
  assert.equal(tokens.join(' '), 'Высокий пик 900–1250 см⁻¹, 1476 см⁻¹ 2846 см⁻¹ в интервале до 800 °С. 95–100 °C');
  assert.equal(offsets.length, tokens.length);
  assert.equal(offsets[3], layout.text.indexOf('см'));
  assert.equal(continuations.get(layout.text.indexOf('–1')), 3);
  assert.equal(offsets[tokens.indexOf('°С.')], layout.text.indexOf('С.'));
  assert.deepEqual(analyze([
    span('слово', 50, 500, 12, 120), span('о', 170, 504, 8, 5), span('С.', 175, 500),
    span('100', 50, 480, 12, 120), span('о', 170, 484, 8, 5), span('Севере', 175, 480),
    span('–1', 170, 460, 12, 7), span('200 см', 50, 460, 12, 120),
  ]).scripts, []);
});

test('a filtered reference between a raised index and its unit preserves both source anchors', async () => {
  const layout = analyze([
    span('Осцилляция', 50, 720), span('–1', 240, 704, 8, 7),
    span('(рис. 3), пик при 3600 см', 50, 700, 12, 190),
  ]);
  const plan = { ...newPlan(), brackets: 'sources', science: { scripts: true } };
  const source = plannedSource({ count: 1, getLayout: async () => layout }, plan);
  const { tokens, offsets, continuations } = await source.getWords(1);
  assert.equal(tokens.join(' '), 'Осцилляция, пик при 3600 см⁻¹');
  assert.equal(offsets.at(-1), layout.text.indexOf('см'));
  assert.equal(continuations.get(layout.text.indexOf('–1')), tokens.length - 1);
  const index = layout.text.indexOf('–1');
  const onlyIndex = scriptPieces(layout, index, index + 2, null, [[index, index + 2]]);
  assert.equal(onlyIndex[0].value, '–1');
});

test('only broken stacked equations are marked, preserving labels in prose and simple equations', async () => {
  const layout = analyze([
    span('Берём формулу (1.2.1).', 50, 720),
    span('n', 170, 704, 7), span('m∏(q)', 160, 699), span('Q = , (1.2.1)', 150, 693),
    span('⎛ (q )⎞', 160, 687), span('∑ n', 160, 681), span('⎝ ⎠', 160, 675),
    span('где qi', 50, 670), span('определяет качество.', 50, 655),
    span('Lx(подч.)', 160, 630), span('L = ————— , (4.3.1)', 150, 623), span('Lx(авт.)', 160, 616),
    span('Уравнение на одной строке', 50, 590),
    span('KHT = KPNKKT (1.2.4)', 130, 570),
    span('a', 130, 545), span('a = 3', 130, 538), span('b', 130, 531),
    span('В опыте', 50, 500), span('A = ———', 130, 485), span('без данных', 50, 470),
  ]);
  assert.deepEqual(layout.formulas.map(pair => layout.text.slice(...pair)), [
    'n\nm∏(q)\nQ = , (1.2.1)\n⎛ (q )⎞\n∑ n\n⎝ ⎠',
    'Lx(подч.)\nL = ————— , (4.3.1)\nLx(авт.)',
  ]);
  const pdf = { count: 1, getLayout: async () => layout };
  const analysis = await analyzeScience(pdf, new AbortController().signal);
  const plan = scientificPlan(newPlan(), analysis);
  const source = plannedSource(pdf, plan);
  const prepared = await source.getPage(1);
  assert.match(prepared, /Берём формулу \(1\.2\.1\)\.\s+где qi/u);
  assert.match(prepared, /KHT = KPNKKT/u);
  assert.doesNotMatch(prepared, /⎛|—————/u);
  plan.science.formulas[1].shift();
  assert.match(await source.getPage(1), /⎛/u);
  assert.equal(analysis.formulas[1].length, 2);
});
