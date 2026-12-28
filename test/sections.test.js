import test from 'node:test';
import assert from 'node:assert/strict';
import { chapterReferences, detectSections } from '../src/sections.js';

test('bilingual article without an Abstract heading retains the original UTF-16 offsets', () => {
  const block = 'SOIL PROPERTIES IN SPRING\n1,2 1\nA. Author\nThe study describes soil properties across two seasons.';
  const page = ['🌱 Весной и осенью', 'Измеряли влажность почвы.', block, '1. ВВЕДЕНИЕ', '   Образцы собраны в мае.'].join('\r\n');
  const end = 'Заключение\nСравнили три участка.\nСписок литературы\n1. Автор, 2024.';
  const result = detectSections([page, end]);
  assert.deepEqual(result.intro, { page: 1, offset: page.indexOf('Образцы') });
  assert.deepEqual(result.references, { page: 2, offset: end.indexOf('Список') });
  assert.deepEqual(result.abstracts, { 1: [[page.indexOf(block), page.indexOf(block) + block.length]] });
  assert.equal(result.referenceCount, 1);
});

test('contents and running heads do not replace the first introduction or truncate subsequent chapters', () => {
  const pages = [
    'Оглавление\nВведение\n3\nСписок литературы\n8',
    'Введение . . . . . 3\nЛитература . . . 8',
    'Введение\nТекст книги.',
    'Введение\nДалее рассматриваются результаты.',
    'Список использованной литературы\n1. Ссылка.',
    'Глава 2\nНовые результаты.',
    'Выводы.\nСписок использованных источников\n1. Ссылка.',
    'Выходные данные.',
  ];
  const result = detectSections(pages);
  assert.deepEqual(result.intro, { page: 3, offset: pages[2].indexOf('Текст') });
  assert.deepEqual(result.references, { page: 7, offset: pages[6].indexOf('Список') });
  assert.equal(result.referenceCount, 2);
});

test('a summary in Russian text ends before the next section or page number', () => {
  const first = 'Выводы.\nAbstract: We measured potassium.\n8';
  const second = 'Другие данные.\nSummary\nThe measurements were repeated.\nМетоды исследования';
  const { abstracts } = detectSections([first, second]);
  assert.equal(first.slice(...abstracts[1][0]), 'Abstract: We measured potassium.');
  assert.equal(second.slice(...abstracts[2][0]), 'Summary\nThe measurements were repeated.');
});

test('English primary text, including an English chapter with a Russian running head, stays intact', () => {
  const pages = ['Сельское хозяйство\nAbstract: This is a new chapter.', 'Introduction\nSamples were collected.',
    'Conclusions.\nReferences\n1. Example.', 'References\n2. Another example.'];
  const found = detectSections(pages);
  assert.deepEqual(found.abstracts, {});
  assert.deepEqual(found.intro, { page: 2, offset: pages[1].indexOf('Samples') });
  assert.deepEqual(found.references, { page: 3, offset: pages[2].indexOf('References') });
  assert.equal(found.referenceCount, 1);
  assert.deepEqual(detectSections(['Abstract\nA book written in English.\nI. Introduction\nResults.']).abstracts, {});
});

test('ambiguous references in a chapter or body do not hide later text', () => {
  for (const pages of [
    ['О теории', 'Литература\n1. Ссылка', 'Глава 3. Измерения\nИтоги работы'],
    ['О теории', 'Литература\n1. Ссылка', '2.1. Новая глава\nИтоги работы'],
    ['Введение в теорию\nСм. список литературы в конце главы.'],
    ['Текст', 'Список литературы\n1. Источник', 'Текст', 'Текст'],
    ['Литература\nКниги из библиотеки.'],
  ]) assert.equal(detectSections(pages).references, null);
  assert.deepEqual(detectSections(['', '']), { intro: null, references: null, referenceCount: 0, abstracts: {} });
});

test('intermediate lists stop before credits, translated abstracts and the next numbered chapter', () => {
  const first = '🌱 Выводы.\r\n  Список литературы\r\n1. Первое издание, 2021.';
  const lastEntry = '2. Следующее издание.\nС. 12–17.';
  const second = lastEntry + '\nАвтор: А. Петров\nSoil temperatures\nA. Petrov\nAbstract: Tested in 2024.';
  const english = 'References\n[1] A. Brown, 2002.\n[2] B. White, 2020.';
  const third = '2.1. Results\nNew data.\n' + english + '\nАннотация: Сравнили два опыта.\nChapter 3. Conclusions';
  const final = 'Общие выводы.\nЛитература\n1. Книга, 2001.';
  assert.deepEqual(chapterReferences([first, second, third, final]), {
    count: 2,
    ranges: {
      1: [[first.indexOf('Список'), first.length]],
      2: [[0, lastEntry.length]],
      3: [[third.indexOf(english), third.indexOf(english) + english.length]],
    },
  });
});

test('uncertain lists without numbered entries or a clear subsequent heading stay visible', () => {
  for (const pages of [
    ['Оглавление\nЛитература\n1. Название\nГлава 3'],
    ['Литература\nКниги об истории.\n2.2. Замечания'],
    ['Обсуждение\nReferences\n1. Book, 1998.\nNotes and commentary.'],
    ['Список источников\n1. Книга, 2008.', '', 'Глава 2'],
    ['Список литературы\n1. Книга, 2008.\nТемпература выросла на 2.5. Значения проверили.'],
  ]) assert.deepEqual(chapterReferences(pages), { count: 0, ranges: {} });
});

test('front matter without an introduction stops before the first chapter only with corroboration', () => {
  const title = 'Практическое пособие';
  const credits = 'УДК 631.5\nРецензент\n© Издательство';
  const toc = 'ОГЛАВЛЕНИЕ\n1. Посев ……… 4\n2. Уборка ……… 11';
  const first = '  Глава 1. Посев\nСемена высевают весной.';
  assert.deepEqual(detectSections([title, credits, toc, first]).intro, { page: 4, offset: 2 });
  assert.deepEqual(detectSections([title, credits, 'Лабораторная работа № 1. Почва']).intro,
    { page: 3, offset: 0 });
  assert.equal(detectSections([title, first]).intro, null);
  assert.equal(detectSections([title, toc, 'Продолжение предыдущей главы']).intro, null);
  assert.equal(detectSections(['УДК 5\nСтатья о почвах', first]).intro, null);
});

test('a recommended list adjacent to the final bibliography starts the exclusion at the earlier heading', () => {
  const list = '4. СПИСОК РЕКОМЕНДУЕМОЙ ЛИТЕРАТУРЫ ДЛЯ\nСАМОСТОЯТЕЛЬНОЙ РАБОТЫ\nОсновная литература:\n1. Автор. Книга.\nМосква, 2024.';
  const bib = 'Библиографический список\n1. Автор. Книга, 2020.';
  const pages = ['Текст', 'Результаты', 'Выводы', '  ' + list, bib, 'Выходные данные'];
  assert.deepEqual(detectSections(pages).references, { page: 4, offset: 2 });
  assert.equal(detectSections(['Текст', 'Рекомендуемая литература\nВ 2024 году вышла новая книга.']).references, null);
  assert.equal(detectSections(['Текст', 'Рекомендуемая литература\n1. Какие книги вышли в 2024 году?']).references, null);
  assert.equal(detectSections(['Текст', list, 'Лабораторная работа 2. Пример']).references, null);
  assert.deepEqual(detectSections(['Текст', list, 'Глава 2. Почва', bib]).references, { page: 4, offset: 0 });
});
