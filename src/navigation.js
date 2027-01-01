import { element } from './dom.js';
import { remainingTime } from './player.js';
import { showOriginal } from './original.js';
import { createMarks } from './marks.js';
import { detectChapters } from './chapters.js';
import { chapterSource, indexPages, locateWord, tableOfContents } from './book-map.js';
import { searchBook } from './search.js';

const get = id => document.getElementById('nav-' + id);
const button = (text, action, style = 'text-button') => {
  const b = element('button', style, text, { type: 'button' });
  b.onclick = action;
  return b;
};
const same = (a, b) => a.page === b.page && a.offset === b.offset;

export function createNavigation(storage, player) {
  const dialog = get('dialog');
  const body = get('body');
  const state = get('state');
  const input = get('search');
  const pageInput = get('page');
  const read = get('read');
  const save = get('save');
  const all = get('all');
  let book, actual, target, tab, warning;
  let selecting = false;
  let chosen = new Set();
  let queryTimer, searchId = 0;

  function clear() {
    book = null;
    actual = target = null;
    searchId++;
    clearTimeout(queryTimer);
    dialog.close();
    body.replaceChildren();
    input.value = '';
  }

  function index() {
    if (book.task) return book.task;
    const owner = book;
    const current = () => owner === book;
    const progress = page => {
      if (current() && dialog.open) state.textContent = 'Готовим навигацию · ' + page + ' из ' + owner.pdf.count;
    };
    owner.task = (async () => {
      const pages = await indexPages(owner.pdf, owner.base, current, progress);
      if (!current()) return;
      const headings = await detectChapters(owner.pdf, current).catch(() => []);
      if (!current()) return;
      owner.sections = tableOfContents(pages, headings);
      owner.pages = pages;
      owner.failed = pages.filter(p => p.failed).length;
      player().refreshNavigation();
      if (dialog.open) show(tab);
    })().catch(() => {
      if (!current()) return;
      owner.task = null;
      state.textContent = 'Не удалось подготовить навигацию. Откройте её ещё раз.';
    });
    return owner.task;
  }

  async function load(pdf, source, position) {
    const marks = book?.pdf === pdf ? book.marks :
      createMarks(storage, pdf.id, pdf.count, message => { warning = message; });
    clear();
    const owner = book = { pdf, base: source, marks, pins: marks.list(), queue: [] };
    if (Array.isArray(position?.chapters) && position.chapters.length) {
      await index();
      if (book !== owner) return;
      if (book.pages && !book.failed) {
        source = chapterSource(source, book.pages, book.sections, position.chapters);
        book.queue = source.chapters ?? [];
      }
      if (!book.queue.length) position = { ...position, finished: false };
    }
    await player().setSource(source, position);
    // Keep reopening a large unprepared book cheap. Build its index on demand.
    if (book === owner && (source.scientific || pdf.count <= 30)) void index();
  }

  function sectionAt(index) {
    return book.sections.findLast(s => s.start <= index);
  }

  function status(position, speed) {
    const pinned = !!book?.pins.some(m => same(m, position));
    const at = book?.pages && locateWord(book.pages, position);
    const section = at && sectionAt(at.index);
    let label = '', time = '';
    if (section) {
      const count = position.finished ? 0 : section.subtreeEnd - at.index;
      label = (book.queue.length ? 'Выборка · ' : '') + section.title;
      if (count) time = 'Осталось ≈ ' + remainingTime(count, speed);
    }
    return { label, time, pinned };
  }

  function add(position, title) {
    warning = '';
    book.marks.add({ ...position, title: title.slice(0, 160) });
    book.pins = book.marks.list();
    player().refreshNavigation();
    return warning || 'Закладка добавлена';
  }

  function saveAt(at) {
    const tokens = book.pages[at.page - 1].tokens;
    const message = add(at, tokens.slice(at.word, at.word + 9).join(' '));
    if (tab === 'marks') renderMarks();
    else updateTarget();
    state.textContent = message;
  }

  function open(which, position) {
    if (!book) return;
    actual = position;
    target = position;
    selecting = false;
    warning = '';
    book.pins = book.marks.list();
    dialog.showModal();
    show(which);
    if (!book.pages) void index();
    if (which === 'search') input.focus();
  }

  function show(which) {
    tab = which;
    searchId++;
    clearTimeout(queryTimer);
    body.replaceChildren();
    body.scrollTop = 0;
    state.textContent = '';
    for (const b of get('tabs').children) {
      b.setAttribute('aria-pressed', String(b.dataset.tab === tab));
      get(b.dataset.tab).hidden = b.dataset.tab !== tab;
    }
    read.hidden = save.hidden = all.hidden = true;
    get('actions').hidden = true;
    for (const control of get('text').querySelectorAll('button,input')) control.disabled = !book.pages;
    if (!book.pages) {
      state.textContent = 'Готовим навигацию…';
      get('select').disabled = get('add').disabled = true;
      return;
    }
    if (tab === 'toc') renderContents();
    if (tab === 'search') renderSearch();
    if (tab === 'marks') renderMarks();
    if (tab === 'text') renderText();
    get('actions').hidden = read.hidden && save.hidden && all.hidden;
    if (!state.textContent && book.failed) state.textContent = 'Не удалось прочитать страниц: ' + book.failed + '.';
  }

  function preview(position) {
    target = position;
    show('text');
  }

  async function start(at, selection) {
    if (!at) return;
    const owner = book;
    const source = chapterSource(book.base, book.pages, book.sections, selection);
    book.queue = source.chapters ?? [];
    dialog.close();
    await player().setSource(source, { page: at.page, offset: at.offset, word: at.word ?? 0, finished: false });
    if (owner === book && !document.querySelector('dialog[open]')) player().play();
  }

  function row(title, meta, action) {
    const line = element('div', 'nav-row');
    const item = button('', action, 'nav-item');
    item.append(typeof title === 'string' ? element('span', 'nav-name', title) : title,
      element('span', 'nav-meta', meta));
    line.append(item);
    body.append(line);
    return line;
  }
  function empty(message) { body.append(element('p', 'nav-empty', message)); }

  function renderContents() {
    const at = locateWord(book.pages, actual);
    const current = at && sectionAt(at.index);
    const sections = book.sections;
    const select = get('select');
    select.disabled = sections.length < 2;
    select.hidden = sections.length < 2;
    select.textContent = selecting ? 'Отмена' : 'Выбрать главы';
    get('here').textContent = selecting ? 'Отметьте главы для чтения' :
      book.queue.length ? 'В выборке: ' + book.queue.length : 'Вы на стр. ' + actual.page;
    if (!sections.length) empty('В выбранном тексте нет слов. Измените подготовку PDF или откройте оригинал.');
    if (sections.length === 1 && sections[0].title === 'Весь текст') {
      empty('Заголовки не найдены. Выберите страницу во вкладке «Текст» или найдите фразу через поиск.');
    }
    for (const s of sections) {
      const duration = remainingTime(current === s && actual.finished ? 0 :
        s.subtreeEnd - (current === s ? at.index : s.start), player().speed);
      const meta = 'Стр. ' + s.page + (current === s ? ' · Вы здесь · осталось ≈ ' : ' · ≈ ') + duration;
      const line = row(s.title, meta + (!selecting && book.queue.includes(s.start) ? ' · В выборке' : ''), () => preview(s));
      line.dataset.level = Math.min(2, s.level);
      if (current === s) line.setAttribute('aria-current', 'true');
      if (selecting) {
        const check = element('input', '', '', { type: 'checkbox', 'aria-label': s.title });
        check.checked = chosen.has(s.start);
        line.prepend(check);
        line.querySelector('button').onclick = () => check.click();
        check.onchange = () => {
          for (const child of sections) {
            if (child.start >= s.start && child.start < s.subtreeEnd) {
              if (check.checked) chosen.add(child.start);
              else chosen.delete(child.start);
            }
          }
          syncSelection();
        };
      }
    }
    all.hidden = !book.queue.length || !at;
    all.onclick = () => start(at, []);
    read.hidden = !selecting;
    if (selecting) syncSelection();
    else body.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }

  function syncSelection() {
    const readable = book.sections.filter(s => s.end > s.start);
    const parts = readable.filter(s => chosen.has(s.start));
    body.querySelectorAll('input').forEach((box, i) => {
      const item = book.sections[i];
      const children = readable.filter(s => s.start >= item.start && s.start < item.subtreeEnd);
      box.checked = children.every(s => chosen.has(s.start));
      box.indeterminate = !box.checked && children.some(s => chosen.has(s.start));
    });
    read.disabled = !parts.length;
    read.textContent = parts.length ? 'Читать выбранные (' + parts.length + ')' : 'Читать выбранные';
    read.onclick = () => start(parts[0], parts.map(s => s.start));
    state.textContent = parts.length ? 'По порядку книги · ≈ ' +
      remainingTime(parts.reduce((sum, s) => sum + s.end - s.start, 0), player().speed) : '';
  }

  function renderSearch() {
    const query = input.value.trim();
    const id = ++searchId;
    body.replaceChildren();
    state.textContent = '';
    if (!query) return empty('Ищем по всему PDF, включая пропущенные фрагменты. Совпадения вне текста для чтения откроются в оригинале.');
    const hits = searchBook(book.pages, query);
    let count = 0;
    function more() {
      if (id !== searchId) return;
      get('more')?.remove();
      for (let i = 0; i < 40; i++) {
        const { value: hit, done } = hits.next();
        if (done) {
          state.textContent = count ? 'Совпадений: ' + count : 'Совпадений нет. Попробуйте другое слово.';
          if (book.failed) state.textContent += ' Не удалось проверить страниц: ' + book.failed + '.';
          return;
        }
        count++;
        const snippet = element('span', 'nav-snippet');
        snippet.append(hit.before, element('mark', '', hit.match), hit.after);
        row(snippet, 'Стр. ' + hit.page + (hit.included ? '' : ' · В оригинале PDF'),
          () => hit.included ? preview(hit) : showOriginal(book.pdf, hit.page));
      }
      state.textContent = 'Показано совпадений: ' + count;
      const next = button('Показать ещё', more);
      next.id = 'nav-more';
      body.append(next);
    }
    more();
  }

  function renderMarks() {
    body.replaceChildren();
    const at = locateWord(book.pages, actual);
    const exists = at && book.pins.some(m => same(m, at));
    get('add').textContent = exists ? 'Место уже сохранено' : 'Добавить закладку';
    get('add').disabled = !at || !!exists;
    get('add').onclick = () => saveAt(at);
    get('count').textContent = 'Стр. ' + actual.page;
    if (!book.pins.length) empty('Здесь будут ваши закладки. Нажмите значок закладки на паузе, чтобы сохранить слово. Последнее место чтения запоминается автоматически.');
    for (const mark of book.pins) {
      const point = locateWord(book.pages, mark);
      const section = point && sectionAt(point.index);
      const line = row(mark.title, 'Стр. ' + mark.page + ' · ' + (section?.title ?? 'В оригинале PDF'),
        () => point ? preview(point) : showOriginal(book.pdf, mark.page));
      const edit = button('Изменить', () => editMark(line, mark));
      edit.setAttribute('aria-label', 'Изменить закладку «' + mark.title + '»');
      line.append(edit);
    }
    if (warning) state.textContent = warning;
  }

  function editMark(line, mark) {
    const form = element('form', 'nav-edit');
    const field = element('input', '', '', { type: 'text', maxlength: 160, required: '', 'aria-label': 'Название закладки' });
    field.value = mark.title;
    function apply(remove) {
      warning = '';
      if (remove) book.marks.remove(mark);
      else book.marks.rename(mark, field.value);
      book.pins = book.marks.list();
      player().refreshNavigation();
      renderMarks();
      state.textContent = warning || (remove ? 'Закладка удалена' : 'Название сохранено');
      get('tabs').querySelector('[aria-pressed=true]').focus();
    }
    const remove = button('Удалить', () => {
      remove.textContent = 'Подтвердить удаление';
      remove.onclick = () => apply(true);
    }, 'text-button nav-delete');
    form.onsubmit = event => { event.preventDefault(); apply(false); };
    form.append(field, element('button', 'text-button', 'Сохранить', { type: 'submit' }),
      button('Отмена', renderMarks), remove);
    line.replaceChildren(form);
    field.select();
  }

  function updateTarget() {
    const at = locateWord(book.pages, target);
    read.hidden = save.hidden = !at;
    get('actions').hidden = !at;
    if (!at) return;
    const pinned = book.pins.some(m => same(m, at));
    save.disabled = pinned;
    save.textContent = pinned ? 'В закладках' : 'В закладки';
    save.onclick = () => saveAt(at);
    const section = sectionAt(at.index);
    const outside = book.queue.length && !book.queue.includes(section.start);
    read.disabled = false;
    read.textContent = 'Читать отсюда';
    read.onclick = () => start(at, outside ? [] : book.queue);
    state.textContent = outside ? 'Слово вне выбранных глав. Чтение продолжится по всей книге.' :
      'Нажмите на слово, с которого хотите начать.';
  }

  function renderText() {
    const data = book.pages[target.page - 1];
    pageInput.max = book.pdf.count;
    pageInput.value = target.page;
    get('pages').textContent = 'из ' + book.pdf.count;
    get('prev').disabled = target.page === 1;
    get('next').disabled = target.page === book.pdf.count;
    if (!data.tokens.length) {
      empty(data.failed ? 'Не удалось прочитать страницу. Откройте оригинал PDF.' :
        'На этой странице нет выбранного текста. Её можно посмотреть в оригинале PDF.');
      return;
    }
    const word = locateWord(book.pages, target)?.word ?? 0;
    let paragraph;
    const spans = data.tokens.map((token, i) => {
      if (!i || data.paragraphEnds?.has(i - 1)) {
        paragraph = element('p', 'nav-paragraph');
        body.append(paragraph);
      } else paragraph.append(' ');
      const node = element('span', 'nav-word', token, { role: 'button', tabindex: '-1' });
      node.onclick = () => choose(i, false);
      node.onkeydown = event => {
        let next = i;
        if (event.key === 'ArrowRight') next++;
        else if (event.key === 'ArrowLeft') next--;
        else if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        if (spans[next]) choose(next, true);
      };
      paragraph.append(node);
      return node;
    });
    function choose(i, focus) {
      const old = body.querySelector('[aria-current]');
      if (old) { old.removeAttribute('aria-current'); old.tabIndex = -1; }
      const node = spans[i];
      node.setAttribute('aria-current', 'true');
      node.tabIndex = 0;
      if (focus) node.focus();
      target = { page: data.page, offset: data.offsets[i], word: i };
      updateTarget();
    }
    choose(word, false);
    spans[word].scrollIntoView({ block: 'center' });
  }

  for (const b of get('tabs').children) b.onclick = () => {
    selecting = false;
    show(b.dataset.tab);
    if (tab === 'search') input.focus();
  };
  get('select').onclick = () => {
    selecting = !selecting;
    chosen = new Set(book.queue);
    show('toc');
  };
  input.oninput = () => {
    if (!book.pages) return;
    clearTimeout(queryTimer);
    searchId++;
    body.replaceChildren();
    state.textContent = 'Ищем…';
    queryTimer = setTimeout(renderSearch, 150);
  };
  get('text').onsubmit = event => { event.preventDefault(); if (book.pages && pageInput.checkValidity()) preview({ page: pageInput.valueAsNumber }); };
  pageInput.onchange = () => {
    if (book.pages && pageInput.checkValidity()) preview({ page: pageInput.valueAsNumber });
    else pageInput.value = target.page;
  };
  get('prev').onclick = () => preview({ page: target.page - 1 });
  get('next').onclick = () => preview({ page: target.page + 1 });
  get('pdf').onclick = () => showOriginal(book.pdf, target.page);
  dialog.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.code === 'KeyF') {
      event.preventDefault();
      show('search');
      input.select();
    }
  });
  dialog.addEventListener('close', () => {
    clearTimeout(queryTimer);
    searchId++;
    body.replaceChildren();
    player().refreshNavigation();
  });
  return { load, clear, open, status, add };
}
