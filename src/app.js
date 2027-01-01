import { readBook, saveBook, updateBook } from './library.js';
import { cover, createRecentBooks, displayTitle } from './recent.js';
import { openBookmark } from './bookmark.js';
import { createPlayer } from './player.js';
import { createNavigation } from './navigation.js';
import { createPreferences } from './preferences.js';
import { createPreparation } from './prepare.js';
import { analyzeScience, scienceSummary, upgradePlan } from './science.js';
import { textSource } from './text.js';

const get = id => document.getElementById(id);
const reader = get('player');
const welcome = get('welcome');
const prefs = get('prefs');
const input = get('pdf-file');
const paste = get('paste-dialog');
const importStatus = get('import-status');
const dropZone = get('drop-zone');
const setup = get('setup-dialog');
let bookmark;
let activeId;
let currentImport;
let upgrading;
let generation = 0;
let restoring;
let position;
let pdf;
let storage;
try { storage = localStorage; } catch {}
const preferences = createPreferences(storage);
const navigation = createNavigation(storage, () => player);
const player = createPlayer(reader, {
  navigation,
  ...preferences.load(),
  onPreferences(settings) {
    if ((pdf && !activeId) || !preferences.save(activeId, settings)) {
      showImportStatus('Не удалось сохранить настройки чтения на устройстве.');
    }
  },
  slot: get('preview-slot'),
  onSettings: openSettings,
  onPosition(next) {
    // Loading the original behind an unconfirmed preview isn't a reading choice.
    const preview = !position && bookmark && !bookmark.existing;
    position = next;
    if (preview || bookmark?.savePosition(next) === false) return;
    recent.progress(activeId, next);
  },
  onPrepare: (page, science) => preparation.open(page, science),
});
const preparation = createPreparation(async (source, plan, restart, autoplay) => {
  const ticket = generation;
  const atStart = plan.science?.intro && position?.page === 1 && position.word === 0 && !position.offset;
  const anchor = restart || atStart || !position ? null : { ...await source.anchor(position), finished: false };
  // A new plan changes the chapter word counts. Keep the PDF anchor only.
  if (anchor) delete anchor.chapters;
  if (ticket !== generation || bookmark?.setPlan(plan, anchor) === false) return;
  await navigation.load(pdf, source, anchor);
  if (ticket !== generation) return;
  focusPlayer();
  if (autoplay && !document.querySelector('dialog[open]')) player.play();
}, () => player.speed, () => position);
const recent = createRecentBooks({
  openBook(book) {
    if (activeId === book.id && player.ready && !bookmark?.stale) focusPlayer();
    else void importPdf(null, book);
  },
  restoreBook(book) { restoring = book; input.click(); },
  renamed(name) {
    pdf.title = name;
    player.rename(name);
    showCover(name);
  },
  removed(first) {
    if (first) void importPdf(null, first, true);
    else { clearImport(); showWelcome(); }
  },
});

document.querySelector('.sample-art').append(cover('2', ' '), cover('0', 'Читай быстрее'));
recent.refresh().then(book => {
  if (generation !== 0) return;
  if (book) void importPdf(null, book, true);
  else showWelcome();
});

function showImportStatus(message, busy = false) {
  importStatus.textContent = message;
  importStatus.toggleAttribute('data-busy', busy);
}

function showCover(name) {
  reader.querySelector('.cover')?.remove();
  reader.prepend(cover(activeId, name));
}

function showWelcome() {
  reader.hidden = true;
  welcome.hidden = false;
}

function clearImport() {
  generation++;
  upgrading?.abort();
  navigation.clear();
  void player.setSource(null);
  bookmark = position = activeId = pdf = null;
  player.setPreferences(preferences.load());
  preparation.setPdf(null);
  currentImport?.cancel();
  currentImport = null;
  reader.hidden = welcome.hidden = true;
  recent.select(null);
  return generation;
}

function focusPlayer() {
  reader.focus({ preventScroll: true });
  reader.scrollIntoView({ block: 'nearest' });
}

async function importPdf(file, book, automatic = false, repair) {
  if (!file && !book) return;
  if (file && !/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    showImportStatus('Выберите файл в формате PDF.');
    return;
  }
  const ticket = clearImport();
  const opened = Date.now();
  if (!automatic) recent.message('');
  showImportStatus('Открываем PDF…', true);
  try {
    const [{ openPdf }, bytes] = await Promise.all([import('./pdf.js'), book ? readBook(book.id) : file.arrayBuffer()]);
    if (ticket !== generation) return;
    currentImport = openPdf(book?.name ?? file.name, book ? bytes : bytes.slice(0), book?.id);
    const source = await currentImport.source;
    if (ticket !== generation) return;
    if (repair && source.id !== repair.id) {
      clearImport();
      showWelcome();
      showImportStatus('Выбран другой PDF. Нажмите на книгу ещё раз и выберите исходный файл.');
      return;
    }
    const known = book ?? recent.find(source.id);
    const title = known?.title || await source.suggestTitle().catch(() => '') || '';
    if (ticket !== generation) return;
    const name = source.title;
    source.title = displayTitle({ name, title, customTitle: known?.customTitle });
    if (source.id) {
      try {
        if (book) {
          if (!automatic || book.title !== title) await updateBook(source.id, automatic ? { title } : { title, opened });
        } else {
          showImportStatus('Сохраняем PDF на устройстве…', true);
          await saveBook({ id: source.id, name, title, count: source.count, opened }, bytes);
        }
      } catch (error) {
        if (ticket === generation) recent.message(error.name === 'QuotaExceededError'
          ? 'Не хватает места для копии. Уберите ненужную книгу и откройте файл снова.'
          : 'Не удалось сохранить книгу на устройстве. PDF можно читать сейчас.');
      }
      void recent.refresh();
    }
    if (ticket !== generation) return;
    pdf = source;
    activeId = source.id;
    if (activeId) player.setPreferences(preferences.load(activeId));
    recent.select(activeId);
    showImportStatus('');
    const storageWarning = () => showImportStatus('Не удалось сохранить закладку на этом устройстве.');
    const conflict = () => showImportStatus('Выбор фрагментов изменён в другом окне. Откройте книгу заново из библиотеки.');
    try {
      if (source.id) bookmark = openBookmark(source.id, source.count, localStorage, storageWarning, conflict);
      else storageWarning();
    } catch { storageWarning(); }
    const old = bookmark?.plan;
    if (old?.mode === 'book' && old.science && old.science.revision !== 26) {
      showImportStatus('Обновляем подготовку книги…', true);
      upgrading = new AbortController();
      try {
        const data = await analyzeScience(source, upgrading.signal);
        if (ticket !== generation) return;
        const updated = upgradePlan(old, bookmark.position, data);
        if (updated) bookmark.setPlan(updated.plan, updated.position);
      } catch {
        if (ticket !== generation) return;
        showImportStatus('Не удалось обновить разметку. Открываем книгу с прежними настройками.');
      }
      upgrading = null;
      if (importStatus.hasAttribute('data-busy')) showImportStatus('');
    } else if (bookmark?.needsRecount) {
      showImportStatus('Пересчитываем основной текст…', true);
      const { plan } = bookmark;
      const layouts = [];
      try {
        for (let n = 1; n <= source.count; n++) {
          layouts.push(await source.getLayout(n, plan.headers));
          if (ticket !== generation) return;
        }
        plan.science.totals = scienceSummary(layouts, plan).totals;
        bookmark.setPlan(plan, bookmark.position);
      } catch {
        // A bad page should not prevent resuming on a good one with approximate progress.
        if (ticket !== generation) return;
      }
      showImportStatus('');
    }
    const reading = preparation.setPdf(source, bookmark?.plan);
    showCover(source.title);
    reader.hidden = false;
    // The local PDF copy may have been saved just before preparation was interrupted.
    if (bookmark ? !bookmark.existing : !automatic && !known) {
      const applied = await preparation.open(1, true, true);
      if (applied === true || ticket !== generation) return;
      if (applied === 'original' && bookmark) bookmark.setPlan(bookmark.plan);
    }
    await navigation.load(source, reading, bookmark?.position);
    if (!automatic && ticket === generation && !document.querySelector('dialog[open]')) focusPlayer();
  } catch (error) {
    if (ticket !== generation) return;
    clearImport();
    showWelcome();
    if (book) {
      recent.message(error?.name === 'NotFoundError' ? 'Копии нет на устройстве. Нажмите на книгу и выберите исходный PDF.' :
        'Не удалось открыть сохранённую копию. Откройте исходный PDF ещё раз.');
      void recent.refresh();
      showImportStatus('');
      return;
    }
    showImportStatus(error?.name === 'PasswordException'
      ? 'Этот PDF защищён паролем. Откройте копию без пароля.'
      : 'Не удалось открыть PDF. Проверьте файл в обычном просмотрщике.');
  }
}

function loadText(text, title) {
  clearImport();
  showImportStatus('');
  recent.message('');
  showCover(title);
  reader.hidden = false;
  void player.setSource(textSource(text, title));
  focusPlayer();
}

function openSettings() {
  get('prefs-play').hidden = !player.ready;
  get('prefs-play').textContent = reader.querySelector('.play-button').textContent;
  prefs.showModal();
  get('prefs-body').scrollTop = 0;
}
get('prefs-open').onclick = openSettings;
get('prefs-done').onclick = () => prefs.close();
get('prefs-play').onclick = () => { prefs.close(); player.play(); };
for (const key of ['theme', 'font-size', 'tint', 'guide']) {
  const field = get(key);
  // Start with the new centered guide visible, then remember the reader's choice.
  const preference = key === 'guide' ? 'chitai:guide:v2' : 'chitai:' + key;
  const root = document.documentElement;
  function apply() {
    if (key === 'theme') {
      root.dataset.theme = field.value;
      document.querySelector('meta[name=theme-color]').content = getComputedStyle(root).getPropertyValue('--paper').trim();
    } else if (key === 'font-size') root.style.setProperty('--reading-size', field.value);
    else if (key === 'tint') root.dataset.tint = field.value;
    else root.toggleAttribute('data-no-guide', !field.checked);
  }
  try {
    const value = localStorage.getItem(preference);
    if (key === 'guide') field.checked = value !== 'false';
    else if (Array.from(field.options).some(option => option.value === value)) field.value = value;
  } catch {}
  apply();
  field.onchange = () => {
    apply();
    try { localStorage.setItem(preference, key === 'guide' ? field.checked : field.value); } catch {}
  };
}
get('first-file').onclick = get('file-button').onclick = () => { restoring = null; input.click(); };
get('first-paste').onclick = get('paste-open').onclick = () => paste.showModal();
input.addEventListener('cancel', () => { restoring = null; });
input.addEventListener('change', () => {
  const file = input.files[0];
  input.value = '';
  void importPdf(file, null, false, restoring);
  restoring = null;
});
window.addEventListener('dragover', event => {
  if (!event.dataTransfer.types.includes('Files') || document.querySelector('dialog[open]')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  dropZone.classList.add('dragging');
});
window.addEventListener('dragleave', event => {
  if (!event.relatedTarget) dropZone.classList.remove('dragging');
});
window.addEventListener('drop', event => {
  dropZone.classList.remove('dragging');
  if (!event.dataTransfer.files.length) return;
  event.preventDefault();
  if (!document.querySelector('dialog[open]')) void importPdf(event.dataTransfer.files[0]);
});
get('paste-form').addEventListener('submit', event => {
  event.preventDefault();
  const field = get('pasted-text');
  const text = field.value.trim();
  if (!/[\p{L}\p{N}]/u.test(text)) {
    field.setAttribute('aria-invalid', 'true');
    field.focus();
    get('paste-status').textContent = 'Вставьте текст, чтобы начать чтение.';
    return;
  }
  paste.close();
  loadText(text, 'Вставленный текст');
});
get('pasted-text').addEventListener('input', event => {
  event.currentTarget.removeAttribute('aria-invalid');
});
get('demo-button').addEventListener('click', () => {
  loadText('Смотрите на выделенную букву. Удерживайте экран, чтобы увидеть абзац. Отпустите, и чтение продолжится. Попробуйте провести вверх, чтобы ускориться, или вниз, чтобы замедлиться. Проведите влево, чтобы вернуться к предыдущему предложению. Одно касание ставит чтение на паузу. Коснитесь экрана ещё раз, чтобы продолжить.', 'Пример');
});
document.addEventListener('keydown', event => {
  if (document.querySelector('dialog[open]')) return;
  if (pdf && player.ready && (event.ctrlKey || event.metaKey) && event.code === 'KeyF') {
    event.preventDefault();
    player.openNav('search');
  } else player.shortcut(event);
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
