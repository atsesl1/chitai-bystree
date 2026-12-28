import test from 'node:test';
import assert from 'node:assert/strict';
import { fictionSections } from '../src/sections.js';

test('a cover, an annotation and contents with a separate number column stop before the epigraph', () => {
  const pages = [
    '', 'Книги для школы\nА. Автор\nМоре\n«Свободная книга»\n1900',
    'А. Автор\nВ повести рассказано о море.\n© Издатель, 2024',
    'Автор. Море\nСодержание\nГлава I\nГлава II\nЭпилог\n5\n8\n12\n4',
    'Автор. Море\nКому море, кому берег.\nПословица\nГлава I\n— Ты здесь?\n— Да.\n— Входи!',
    'Эпилог\nИздатель\n19 мая 1900',
  ];
  assert.deepEqual(fictionSections(pages), { suggested: true, intro: {page: 5, offset: 0}, end: null });
});

test('a section confirmed by manuscript variants can be longer than the novel', () => {
  const pages = [
    'ПИСАТЕЛЬ • КНИГА', 'БИБЛИОТЕКА КЛАССИКИ', '',
    'РОМАН\nИздательство «Книга»\nМосква\n1990',
    'Редакционная коллегия\n«Библиотека классики»\n© Издательство, 1990', '',
    'Эпиграф\nНа юг летят журавли', '', 'Глава I\nТекст.\nЭпилог\nАвтор, 1877.', '',
    'ДОПОЛНЕНИЯ', '', 'Из вариантов рукописей\nОтрывок', ...Array(25).fill('Разбор произведения.'),
    'Содержание\nРоман ... 7\nПриложения ... 11', 'Подписано в печать 1990\nТираж 1000',
  ];
  const found = fictionSections(pages);
  assert.deepEqual(found.intro, {page: 7, offset: 0});
  assert.deepEqual(found.end, {page: 11, offset: 0});
});

test('both boundaries on a shared page keep original offsets and the author’s final note', () => {
  const body = 'Для мамы\r\nГлава 1\r\nСнег.\r\nЭпилог\r\nОт автора\r\n17 июня 1999';
  const page = '🌱 Сборник\r\nОглавление\r\nГлава 1 ... 2\r\nЭпилог ... 3\r\n   ' + body +
    '\r\n  Комментарии редакции\r\nК стр. 3 — имя героя.\r\nК стр. 5 — цитата.';
  const {intro, end} = fictionSections([page]);
  assert.deepEqual(intro, {page: 1, offset: page.indexOf('Для')});
  assert.deepEqual(end, {page: 1, offset: page.indexOf('Комментарии')});
  assert.equal(page.slice(intro.offset, end.offset).trim(), body);
});

test('front matter never becomes an end cut when it follows an uncertain epigraph', () => {
  const contents = 'Оглавление\nГлава I 3\nГлава II 5';
  const pages = ['«Стой!»\nТак он сказал.', contents, 'Я остановился.'];
  assert.deepEqual(fictionSections(pages), {suggested: false, intro: null, end: null});
  assert.deepEqual(fictionSections(['Роман', contents, 'Началось.']).intro, {page: 3, offset: 0});
  const shared = '© 2020\nСоставление, вступление\nЯ ждал.';
  assert.deepEqual(fictionSections([shared, 'И дождался.']).intro, {page: 1, offset: shared.indexOf('Я')});
  assert.equal(fictionSections(['Сборник', 'На юг летят журавли\nБелым клином', shared]).intro, null);
});

test('an unconfirmed appendix, author’s notes and continuing stories cannot truncate fiction', () => {
  const notes = 'Примечания\n1. Заметка.\n2. Заметка.';
  for (const tail of [
    ['Дополнения', 'Мой рассказ продолжается.'],
    ['Примечания автора\n1. Мой дом.\n2. Мой сад.'],
    ['Указатель имён', 'Его я так и не нашёл.'],
    [notes, 'Эпилог\nМы встретились.'],
    [notes, 'Вторая история\nРассказ\nЯ вышел на улицу.'],
    [notes + '\nГлава IV\nСнова вместе.'],
    ['Послесловие\nАвтор\n1903'],
    ['Подписано в печать\n— Вот что они мне написали.'],
  ]) assert.equal(fictionSections(['Глава I\nТекст.', ...tail]).end, null, tail.join('\n'));
});

test('confirmed end matter on the last page does not hide the preceding ending', () => {
  for (const tail of [
    'Именной указатель\nБелов 23, 45\nСмирнов 11, 57, 78',
    'Оглавление\nЗима …… 1\nВесна …… 2',
    'Подписано в печать 16.03.24\nТираж 100 экземпляров.',
  ]) {
    const text = 'И всё началось сначала.\n' + tail;
    assert.deepEqual(fictionSections(['Глава I\nРассказ.', text]).end, {page: 2, offset: text.indexOf(tail)});
  }
});
