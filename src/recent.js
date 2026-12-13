import { openBookmark } from './bookmark.js';
import { listBooks, removeBook, updateBook } from './library.js';
import { element } from './dom.js';

const get = id => document.getElementById(id);
export function displayTitle(book) {
  return book.customTitle || book.title || book.name.replace(/\.pdf$/i, '').replace(/_+/g, ' ').trim() || 'Документ';
}

// The same locally typeset cover identifies a book in the list and at its bookmark.
export function cover(id, title) {
  const block = element('span', 'cover', '', { 'aria-hidden': 'true' });
  const seed = parseInt(id?.slice(0, 6), 16) || 0;
  block.dataset.tone = String(seed % 5);
  const x = 25 + seed % 56;
  const wave = Array.from({ length: 14 }, (_, i) =>
    '<path d="M-5 ' + (22 + i * 3.2) + ' Q' + x + ' ' + (48 - i * 2.4) + ' 105 ' + (5 + i * 4.1) + '"/>'
  ).join('');
  block.innerHTML = '<svg viewBox="0 0 100 48" fill="none" stroke="currentColor" stroke-width=".45">' +
    '<circle cx="' + x + '" cy="14" r="7" fill="currentColor"/>' + wave + '</svg>';
  block.append(element('span', '', title));
  return block;
}

export function createRecentBooks({ openBook, restoreBook, renamed, removed }) {
  const list = get('recent-list');
  const status = get('recent-status');
  const more = get('recent-more');
  const dialog = get('book-dialog');
  const confirm = get('remove-dialog');
  const positions = new Map();
  let active;
  let books = [];
  let expanded = false;
  let editing;
  let refreshId = 0;

  function detail(book, position) {
    if (book.missing) return 'Копии нет · Восстановить из файла';
    if (position?.finished) return 'Прочитано';
    const current = book.id === active ? 'Сейчас открыта · ' : '';
    if (!position) return current + 'Страниц — ' + book.count;
    const percent = Number.isFinite(position.fraction) ? ' · ' + Math.floor(position.fraction * 100) + '%' : '';
    return current + 'Стр. ' + position.page + ' из ' + book.count + percent;
  }

  function render() {
    const visible = expanded ? books : books.slice(0, 4);
    positions.clear();
    list.replaceChildren(...visible.map(book => {
      const row = element('li');
      const open = element('button', 'recent-open', '', { type: 'button' });
      const name = displayTitle(book);
      const info = element('span');
      let position;
      try { position = openBookmark(book.id, book.count, localStorage).position; } catch {}
      const meta = element('small', '', detail(book, position));
      info.append(element('strong', '', name), meta);
      positions.set(book.id, { meta, book });
      open.append(cover(book.id, name), info);
      if (book.missing) open.classList.add('missing');
      else if (book.id === active) open.setAttribute('aria-current', 'true');
      open.onclick = () => book.missing ? restoreBook(book) : openBook(book);
      const edit = element('button', 'icon-button', '', {
        type: 'button', 'aria-label': 'О книге «' + name + '»', title: 'Переименовать или убрать',
      });
      edit.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path stroke-width="3.6" d="M5 12h.01M12 12h.01M19 12h.01"/></svg>';
      edit.onclick = () => {
        editing = book;
        get('book-name').value = name;
        get('book-file').textContent = book.name;
        dialog.showModal();
      };
      row.append(open, edit);
      return row;
    }));
    get('shelf').hidden = !books.length;
    more.hidden = books.length <= 4;
    more.textContent = expanded ? 'Свернуть' : 'Все книги (' + books.length + ')';
    more.setAttribute('aria-expanded', String(expanded));
  }

  async function refresh() {
    const ticket = ++refreshId;
    try {
      const entries = await listBooks();
      if (ticket !== refreshId) return;
      books = entries;
      render();
      return books.find(book => !book.missing);
    } catch {
      if (ticket !== refreshId) return;
      status.textContent = 'Библиотека недоступна. Можно открыть PDF вручную.';
    }
  }

  more.onclick = () => { expanded = !expanded; render(); };
  get('rename-form').onsubmit = async event => {
    event.preventDefault();
    const customTitle = get('book-name').value.trim();
    if (!customTitle) { get('book-name').focus(); return; }
    const book = editing;
    dialog.close();
    try {
      await updateBook(book.id, { customTitle });
      if (book.id === active) renamed(customTitle);
      await refresh();
    } catch { status.textContent = 'Не удалось сохранить название. Попробуйте ещё раз.'; }
  };
  get('remove-open').onclick = () => {
    get('remove-title').textContent = 'Убрать «' + displayTitle(editing) + '»?';
    confirm.showModal();
  };
  get('remove-confirm').onclick = async () => {
    const book = editing;
    confirm.close();
    dialog.close();
    try {
      await removeBook(book.id);
      const first = await refresh();
      if (book.id === active) removed(first);
      status.textContent = 'Копия удалена из читалки. Закладка сохранена.';
      (list.querySelector('button') ?? get('first-file')).focus({ preventScroll: true });
    } catch { status.textContent = 'Не удалось убрать книгу. Попробуйте ещё раз.'; }
  };

  window.addEventListener('pageshow', event => { if (event.persisted) void refresh(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
  return {
    refresh,
    select(id) { active = id; render(); },
    find(id) { return books.find(book => book.id === id); },
    message(text) { status.textContent = text; },
    progress(id, position) {
      const entry = positions.get(id);
      if (entry) entry.meta.textContent = detail(entry.book, position);
    },
  };
}
