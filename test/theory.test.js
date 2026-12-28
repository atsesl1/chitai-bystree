import test from 'node:test';
import assert from 'node:assert/strict';
import { theoryRanges } from '../src/sections.js';

function selected(texts) {
  const ranges = theoryRanges(texts);
  return texts.flatMap((text, i) => (ranges[i + 1] ?? []).map(pair => text.slice(...pair)));
}

test('theory retains multiline titles and original character offsets across work and page boundaries', () => {
  const first = 'Лабораторная работа 1. Обмен\r\nуглерода';
  const second = 'Лабораторная работа № 2. Вода';
  const texts = [
    'ОГЛАВЛЕНИЕ\nЛабораторная работа 1. Обмен …… 2',
    '🌱 Сборник\r\n  ' + first + '\r\nЦель работы. Разобрать пример.\r\nОборудование. Теоретические сведения и материалы.',
    'Теоретические сведения. Почва содержит',
    '  углерод.\nХод работы. Заполните форму.\nКонтрольные вопросы\n' + second + '\nЗадание. Начните опыт.',
    'Краткие теоретические сведения:\n   Растения испаряют воду.  \nПорядок выполнения работы\nИнструкции.',
  ];
  assert.deepEqual(selected(texts), [first, 'Почва содержит', 'углерод.', second, 'Растения испаряют воду.']);
});

test('theory excludes menu commands and resumes on a new definition between procedures', () => {
  const heading = 'Практическая работа 1. Наблюдения';
  const introduction = 'В базе есть данные по годам.';
  const description = 'База данных осадков. В неё входят:\n– месячные суммы;\n– средние значения.';
  const texts = [
    heading + '\nЦель: изучить базу.\nТеоретическая часть\n' + introduction + ' Начните с главного меню. Осадки измеряют в миллиметрах.\nДля работы с программой откройте файл.',
    '1. Выберите строку.\n2. Нажмите кнопку. \n' + description + '\nВ состав меню входят команды.\n1. Щёлкните мышью.',
    'Ход работы\nВыводы\nКонтрольные вопросы',
  ];
  assert.deepEqual(selected(texts), [heading, introduction, 'Осадки измеряют в миллиметрах.', description]);
});

test('an empty, out-of-order or unbounded extract is never offered', () => {
  const heading = 'Лабораторная работа 1. Растения\nЦель работы. Начните опыт.\n';
  const theory = 'Теоретические сведения. Семена прорастают.\n';
  const end = 'Ход работы. Постройте график.';
  const complete = heading + theory + end;
  for (const texts of [
    [], [theory + end], [heading + end], [heading + theory],
    [heading + 'Теоретические сведения\n' + end],
    [heading + 'Теоретические сведения\nНажмите кнопку.\n' + end],
    [complete, complete], [complete, heading.replace('1.', '2.') + theory],
    [complete, complete.replace('1.', '3.')], ['Практическая работа сотрудников продолжается.'],
  ]) assert.equal(theoryRanges(texts), null);
});
