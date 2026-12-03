import { openBookmark } from './bookmark.js';
import { listBooks, removeBook } from './library.js';

export function createRecentBooks(openBook) {
  const get = id => document.getElementById(id);
  const list = get('recent-list');
  const status = get('recent-status');
  const more = get('recent-more');
  const dialog = get('remove-dialog');
  const positions = new Map();
  let books = [];
  let expanded = false;
  let removing;
  let refreshId = 0;

  function detail(pages, position) {
    if (!position) return 'Страниц: ' + pages;
    if (position.finished) return 'Чтение завершено';
    return `Стр. ${position.page} из ${pages} · слово ${position.word + 1}`;
  }

  function render() {
    const visible = expanded ? books : books.slice(0, 3);
    positions.clear();
    list.replaceChildren(...visible.map(book => {
      const row = document.createElement('li');
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'recent-open';
      const title = document.createElement('strong');
      title.textContent = book.name;
      const meta = document.createElement('span');
      let position;
      try { position = openBookmark(book.id, book.count, localStorage).position; } catch {}
      meta.textContent = detail(book.count, position);
      positions.set(book.id, { meta, count: book.count });
      open.append(title, meta);
      open.onclick = () => openBook(book);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'recent-remove';
      remove.textContent = 'Убрать';
      remove.setAttribute('aria-label', 'Убрать из последних книг: ' + book.name);
      remove.onclick = () => {
        removing = book;
        get('remove-title').textContent = 'Убрать «' + book.name + '»?';
        dialog.showModal();
      };
      row.append(open, remove);
      return row;
    }));
    more.hidden = books.length <= 3;
    more.textContent = expanded ? 'Свернуть список' : `Все книги (${books.length})`;
    more.setAttribute('aria-expanded', String(expanded));
    get('recent-empty').hidden = Boolean(books.length);
  }

  async function refresh() {
    const ticket = ++refreshId;
    try {
      const entries = await listBooks();
      if (ticket !== refreshId) return;
      books = entries;
      render();
    } catch {
      if (ticket !== refreshId) return;
      get('recent-empty').hidden = true;
      status.textContent = 'Список книг недоступен. Можно открыть PDF вручную.';
    }
  }
  more.onclick = () => { expanded = !expanded; render(); };
  get('remove-confirm').onclick = async () => {
    const book = removing;
    dialog.close();
    try {
      await removeBook(book.id);
      await refresh();
      status.textContent = 'Копия удалена из читалки. Закладка сохранена.';
      (list.querySelector('button') ?? get('file-button')).focus({ preventScroll: true });
    } catch { status.textContent = 'Не удалось убрать книгу. Попробуйте ещё раз.'; }
  };

  void refresh();
  window.addEventListener('pageshow', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
  return {
    refresh,
    message(text) { status.textContent = text; },
    progress(id, position) {
      const entry = positions.get(id);
      if (entry) entry.meta.textContent = detail(entry.count, position);
    },
  };
}
