import test from 'node:test';
import assert from 'node:assert/strict';
import { fictionSections } from '../src/sections.js';
import { fictionMargins } from '../src/fiction-margins.js';
import { analyzeScience, fictionPlan } from '../src/science.js';
import { newPlan, plannedSource } from '../src/reading-plan.js';

test('playback keeps the prologue, date and next story while notes can be restored independently', async () => {
  const texts = ['Сборник рассказов', 'Аннотация: о доме.\n© Издатель, 2022',
    'Пролог\nМаме\n© Автор, 2024', 'Я получил письмо (Москва, 1912).',
    'Примечания редакции\n1. Словарь.\n2. Справка.', 'Август\n— Кто там?\n— Это я!\n— Входи!'];
  const pdf = {count: texts.length, getLayout: n => ({text: texts[n-1]})};
  const data = await analyzeScience(pdf, new AbortController().signal);
  assert.equal(data.fiction.suggested, true);
  const plan = fictionPlan(newPlan(), data);
  const src = plannedSource(pdf, plan);
  assert.equal(src.firstPage, 3);
  assert.deepEqual((await src.getWords(3)).tokens, ['Пролог','Маме']);
  assert.equal(await src.getPage(4), texts[3]);
  assert.equal(await src.getPage(5), '');
  assert.equal(await src.getPage(6), 'Август\n—Кто там?\n—Это я!\n—Входи!');
  delete plan.science.notes[5];
  assert.equal(await src.getPage(5), texts[4]);
  assert.equal(await src.getPage(3), 'Пролог\nМаме');
});

test('intermediate editorial notes never swallow the next story, even without a genre label', () => {
  const contents = 'Содержание\nСентябрь ... 3\nАвгуст ... 5';
  const notes = 'Примечания редакции\n1. Нева — река.\n2. Название пристани.';
  const first = 'Сентябрь\nСнег падал.';
  const story = 'Август\n— Кто там?\n— Это я!\n— Входи!';
  for (const index of [contents, '']) {
    const result = fictionSections(['Рассказы', index, first, notes, story]);
    assert.equal(result.end, null);
    assert.deepEqual(result.notes, {4:[[0,notes.length]]});
  }
  const together = first + '\n' + notes + '\nАвгуст\nСолнце светило.';
  const result = fictionSections(['Рассказы', contents, together, notes]);
  assert.deepEqual(result.notes, {3:[[first.length+1,first.length+1+notes.length]]});
  assert.deepEqual(result.end, {page:4,offset:0});
});

test('a story on the same page as the last note survives without a contents page', async () => {
  const notes = 'Примечания редакции\n1. Нева — река.\n2. Название пристани.';
  const story = 'Август\nИ началась вторая жизнь.';
  const texts = ['Рассказы', 'Сентябрь\nСнег падал.', notes + '\n' + story];
  const pdf = {count: texts.length, getLayout: n => ({text: texts[n-1]})};
  const data = await analyzeScience(pdf, new AbortController().signal);
  assert.equal(data.fiction.end, null);
  assert.deepEqual(data.fiction.notes, {3: [[0, notes.length]]});
  const src = plannedSource(pdf, fictionPlan(newPlan(), data));
  assert.equal(await src.getPage(3), story);
  const wrapped = notes + '\nНазвание пристани\nупоминается в письмах.';
  assert.deepEqual(fictionSections([...texts.slice(0, 2), wrapped]).end, {page: 3, offset: 0});
});

test('a lone copyright line does not turn a poem or dedication into front matter', () => {
  for (const body of ['Падает снег\nЯ узнаю твой след', 'Маме']) {
    const page = body + '\n© Автор, 2024';
    const result = fictionSections(['Строки\nСтихи',page,'Иней\nВ декабре я приду.']);
    assert.deepEqual(result.intro, {page:2,offset:0});
    assert.deepEqual(result.notes, {2:[[body.length+1,page.length]]});
  }
});

test('the first title can contain a number and the contents can span several pages', () => {
  const text = 'Оглавление\nКомната № 12 ... 2\nУтро ... 3\nКомната № 12\nВ дверь постучали.';
  assert.equal(fictionSections(['Роман', text]).intro.offset, text.lastIndexOf('Комната'));
  const toc = 'Оглавление\nГлава I 4\nГлава II 5';
  assert.deepEqual(fictionSections(['Роман',toc,'Глава III 6\nГлава IV 7','Глава I\nЛёд.']).intro, {page:4,offset:0});
  assert.deepEqual(fictionSections(['Роман',toc,'Глава I\nСегодня 17\nянваря 1820']).intro, {page:3,offset:0});
});

test('a consecutive series of sonnet titles or scenes is not a running page number', () => {
  for (const name of ['Сонет','Явление','Рассказ']) {
    const layouts = [1,2,3].map(n => ({text: name+' '+n+'\nНад морем восход',runningEnd:name.length+3}));
    assert.deepEqual(fictionMargins(layouts), {});
  }
});

test('a publisher annotation is compatible with fiction, corroborated research metadata takes priority', async () => {
  for (const [front,suggested] of [
    ['Аннотация: история о письме.',true], ['Аннотация\nистория о письме.',true],
    ['Аннотация: результаты.\nКлючевые слова: природа.',false],
  ]) {
    const texts = ['Ветер\nРоман',front+'\n© Издатель, 2022','Пролог\nМне снился дом (Москва, 1912).'];
    const data = await analyzeScience({count:3,getLayout:n=>({text:texts[n-1]})},new AbortController().signal);
    assert.equal(data.fiction.suggested,suggested);
    if (suggested) assert.deepEqual(data.fiction.intro, {page:3,offset:0});
  }
});

test('a cover, an annotation and contents with a separate number column stop before the epigraph', () => {
  const pages = [
    '', 'Книги для школы\nА. Автор\nМоре\n«Свободная книга»\n1900',
    'А. Автор\nВ повести рассказано о море.\n© Издатель, 2024',
    'Автор. Море\nСодержание\nГлава I\nГлава II\nЭпилог\n5\n8\n12\n4',
    'Автор. Море\nКому море, кому берег.\nПословица\nГлава I\n— Ты здесь?\n— Да.\n— Входи!',
    'Эпилог\nИздатель\n19 мая 1900',
  ];
  assert.deepEqual(fictionSections(pages), { suggested: true, intro: {page: 5, offset: 0}, end: null, notes: {} });
});

test('a section confirmed by manuscript variants can be longer than the novel', () => {
  const pages = [
    'ПИСАТЕЛЬ • КНИГА', 'БИБЛИОТЕКА КЛАССИКИ', '',
    'РОМАН\nИздательство «Книга»\nМосква\n1990',
    'Редакционная коллегия\n«Библиотека классики»\n01234-56 © Издательство, 1990', '',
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
  assert.deepEqual(fictionSections(pages), {suggested: false, intro: null, end: null, notes: {}});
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
