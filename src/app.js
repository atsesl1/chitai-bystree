import { readBook, saveBook, touchBook } from './library.js';
import { createRecentBooks } from './recent.js';
import { openBookmark } from './bookmark.js';
import { createPlayer } from './player.js';
import { createPreparation } from './prepare.js';
import { textSource } from './text.js';

const get = id => document.getElementById(id);
const reader = get('player');
const speedKey = 'reading-speed';
let bookmark;
let activeId;
let savedSpeed;
try { savedSpeed = localStorage.getItem(speedKey); } catch {}
const player = createPlayer(reader, {
  speed: savedSpeed,
  onPosition(position) {
    bookmark?.savePosition(position);
    recent.progress(activeId, position);
  },
  onPrepare: page => preparation.open(page),
  onSpeed(speed) {
    try { localStorage.setItem(speedKey, speed); } catch {}
  },
});
const preparation = createPreparation((source, plan) => {
  bookmark?.setPlan(plan);
  void player.setSource(source);
  toPlayer();
});
const recent = createRecentBooks(book => importPdf(null, book));
const input = get('pdf-file');
const dropZone = get('drop-zone');
const importStatus = get('import-status');
const setup = get('setup-dialog');
let currentImport;
let generation = 0;

function showImportStatus(message) {
  importStatus.textContent = message;
}

function clearImport() {
  generation++;
  bookmark = null;
  activeId = null;
  preparation.setPdf(null);
  currentImport?.cancel();
  currentImport = null;
  return generation;
}

function toPlayer() {
  reader.focus({ preventScroll: true });
  if (matchMedia('(max-width: 760px)').matches) reader.scrollIntoView({ block: 'start' });
}

async function importPdf(file, book) {
  if (!file && !book) return;
  if (file && !/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    showImportStatus('Выберите файл в формате PDF.');
    return;
  }
  const activeGeneration = clearImport();
  const opened = Date.now();
  recent.message('');
  void player.setSource(null);
  showImportStatus('Открываем PDF…');
  try {
    const [{ openPdf }, bytes] = await Promise.all([import('./pdf.js'), book ? readBook(book.id) : file.arrayBuffer()]);
    if (activeGeneration !== generation) return;
    // PDF.js can transfer its buffer. Keep the imported bytes for the durable copy.
    currentImport = openPdf(book?.name ?? file.name, book ? bytes : bytes.slice(0), book?.id);
    const source = await currentImport.source;
    if (activeGeneration !== generation) return;
    if (source.id) {
      try {
        if (book) await touchBook(source.id, opened);
        else {
          showImportStatus('Сохраняем PDF на устройстве…');
          await saveBook({ id: source.id, name: file.name, count: source.count, opened }, bytes);
        }
      } catch (error) {
        if (activeGeneration === generation) recent.message(error.name === 'QuotaExceededError'
          ? 'Для копии PDF не хватило места. Уберите ненужную книгу и откройте файл снова.'
          : 'Не удалось сохранить запись в последних книгах. Этот PDF можно читать сейчас.');
      }
      void recent.refresh();
    }
    if (activeGeneration !== generation) return;
    activeId = source.id;
    showImportStatus('');
    const storageWarning = () => showImportStatus('Читалке недоступно сохранение закладки на этом устройстве.');
    try {
      if (source.id) bookmark = openBookmark(source.id, source.count, localStorage, storageWarning);
      else storageWarning();
    } catch { storageWarning(); }
    const reading = preparation.setPdf(source, bookmark?.plan);
    const ready = player.setSource(reading, bookmark?.position);
    toPlayer();
    if (book) reader.scrollIntoView({ block: 'nearest' });
    await ready;
  } catch (error) {
    if (activeGeneration !== generation) return;
    currentImport?.cancel();
    currentImport = null;
    if (book) {
      recent.message(error?.name === 'NotFoundError' ? 'Копия больше недоступна. Откройте исходный PDF ещё раз.' :
        'Не удалось открыть сохранённую копию. Попробуйте открыть исходный PDF.');
      void recent.refresh();
      showImportStatus('');
      return;
    }
    showImportStatus(error?.name === 'PasswordException'
      ? 'Этот PDF защищён паролем. Откройте копию без пароля.'
      : 'Не удалось открыть PDF. Проверьте, что файл открывается в обычном просмотрщике.');
  }
}

function loadText(text, title) {
  clearImport();
  showImportStatus('');
  void player.setSource(textSource(text, title));
  toPlayer();
}

get('file-button').addEventListener('click', () => input.click());
input.addEventListener('change', () => {
  const file = input.files[0];
  input.value = '';
  void importPdf(file);
});
for (const type of ['dragover', 'drop']) {
  window.addEventListener(type, event => {
    if (event.dataTransfer.types.includes('Files')) event.preventDefault();
  });
}
dropZone.addEventListener('dragover', event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.dataTransfer.dropEffect = 'copy';
  dropZone.classList.add('dragging');
});
dropZone.addEventListener('dragleave', event => {
  if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove('dragging');
});
dropZone.addEventListener('drop', event => {
  dropZone.classList.remove('dragging');
  void importPdf(event.dataTransfer.files[0]);
});
get('paste-form').addEventListener('submit', event => {
  event.preventDefault();
  const field = get('pasted-text');
  const text = field.value.trim();
  if (!/[\p{L}\p{N}]/u.test(text)) {
    field.setAttribute('aria-invalid', 'true');
    field.focus();
    showImportStatus('Вставьте текст, чтобы начать чтение.');
    return;
  }
  loadText(text, 'Вставленный текст');
});
get('pasted-text').addEventListener('input', event => {
  event.currentTarget.removeAttribute('aria-invalid');
});
get('demo-button').addEventListener('click', () => {
  loadText('Попробуйте читать в удобном темпе. Смотрите на выделенную букву в центре экрана. Слова будут сменять друг друга. Если мысль требует внимания, поставьте чтение на паузу или вернитесь на десять слов назад. Когда будете готовы, откройте свой документ.', 'Пример');
});
document.addEventListener('keydown', event => {
  if (!document.querySelector('dialog[open]')) player.shortcut(event);
});
get('setup-open').addEventListener('click', () => {
  player.pause();
  setup.showModal();
});

let shortcutCode;
const copy = get('copy-shortcut');
const copyStatus = get('copy-status');
const bundledShortcut = typeof READER_SHORTCUT === 'string' ? READER_SHORTCUT : null;

function loadShortcut() {
  if (bundledShortcut) return Promise.resolve(bundledShortcut);
  return fetch('./safari-shortcut.txt').then(response => {
    if (!response.ok) throw new Error('Shortcut unavailable');
    return response.text();
  }).then(code => {
    if (!code.startsWith('/* Читай быстрее */')) throw new Error('Invalid shortcut');
    return code;
  });
}

setup.addEventListener('close', () => { copyStatus.textContent = ''; });
copy.addEventListener('click', async () => {
  try {
    const nativeCopy = bundledShortcut && window.webkit?.messageHandlers?.readerCopy;
    if (nativeCopy) {
      nativeCopy.postMessage(null);
      copyStatus.textContent = 'Скрипт скопирован.';
      return;
    }
    shortcutCode ??= loadShortcut();
    await navigator.clipboard.write([new ClipboardItem({
      'text/plain': shortcutCode.then(code => new Blob([code], { type: 'text/plain' })),
    })]);
    copyStatus.textContent = 'Скрипт скопирован.';
  } catch {
    shortcutCode = undefined;
    if (bundledShortcut) {
      const field = get('shortcut-fallback');
      field.value = bundledShortcut;
      field.hidden = false;
      field.focus();
      field.select();
      copyStatus.textContent = 'Скопируйте выделенный скрипт.';
    } else {
      copyStatus.textContent = 'Не удалось скопировать. Скачайте скрипт и скопируйте его содержимое.';
    }
  }
});

if (!bundledShortcut && 'serviceWorker' in navigator) {
  const offlineStatus = get('offline-status');
  navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready).then(() => {
    offlineStatus.textContent = 'Можно читать офлайн';
    offlineStatus.hidden = false;
  }).catch(() => {
    offlineStatus.textContent = 'Офлайн-режим недоступен';
    offlineStatus.hidden = false;
  });
}
