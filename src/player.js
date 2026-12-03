import { element } from './dom.js';
import { clampSpeed, focusWord, wordsFrom } from './text.js';

export function createPlayer(root, { speed = 250, onSpeed = () => {}, onPrepare, onPosition } = {}) {
  let source;
  let page = 1;
  let words = [];
  let index = 0;
  let playing = false;
  let finished = false;
  let loading = false;
  let timer;
  let request = 0;
  let resumeAfterLoad = false;
  const skipped = new Set();
  speed = clampSpeed(speed);

  const caption = element('p', 'player-caption', 'ПЛЕЕР');
  const title = element('h2', 'player-title', 'Ожидание текста');
  const pageInput = element('input', 'page-input', '', {
    type: 'number', min: 1, inputmode: 'numeric', 'aria-label': 'Номер страницы',
  });
  const pageCount = element('span');
  const pagePicker = element('label', 'page-picker', 'Стр.');
  pagePicker.append(pageInput, pageCount);
  const prepare = onPrepare && element('button', 'prepare-button', 'Выбрать фрагменты', { type: 'button' });
  const heading = element('div', 'player-heading');
  const identity = element('div', 'player-identity');
  identity.append(caption, title);
  if (prepare) {
    identity.append(prepare);
    prepare.addEventListener('click', () => { pause(); onPrepare(page); });
  }
  heading.append(identity, pagePicker);

  const left = element('span', 'word-left');
  const focus = element('span', 'word-focus');
  const right = element('span', 'word-right');
  const word = element('div', 'word', '', { role: 'img', 'aria-label': 'Готово к чтению' });
  word.append(left, focus, right);
  const guide = element('div', 'focus-guide', '', { 'aria-hidden': 'true' });
  const stage = element('div', 'reading-stage');
  stage.append(guide, word);
  const readingView = element('dialog', 'reading-focus', '', { 'aria-label': 'Чтение', autofocus: '' });
  const pauseArea = element('button', 'focus-pause', '', { type: 'button', 'aria-label': 'Пауза' });
  const settings = element('button', 'focus-settings', 'Настройки', { type: 'button' });
  readingView.append(pauseArea, settings);

  const progress = element('progress', 'progress-bar', '', {
    value: 0, max: 1, 'aria-label': 'Прогресс чтения',
  });
  const counter = element('p', 'player-counter');
  const progressRow = element('div', 'progress-row');
  progressRow.append(progress, counter);

  const back = element('button', 'player-button back-button', '−10 слов', { type: 'button' });
  const play = element('button', 'player-button play-button', 'Читать', { type: 'button' });
  const speedLabel = element('span', 'speed-label', 'Скорость');
  const speedValue = element('span', 'speed-value');
  const speedInput = element('input', 'speed-input', '', {
    type: 'range', min: 100, max: 800, step: 25, 'aria-label': 'Скорость в словах в минуту',
  });
  const speedHeader = element('div', 'speed-header');
  speedHeader.append(speedLabel, speedValue);
  const speedField = element('div', 'speed-field');
  speedField.append(speedHeader, speedInput);
  const controls = element('div', 'player-controls');
  controls.append(play, back, speedField);
  const pauseHint = element('p', 'pause-hint', 'Касание или пробел ставит чтение на паузу. Нажмите ещё раз, чтобы продолжить. На паузе доступны настройки.');
  const status = element('p', 'player-status', '', { role: 'status' });

  const preview = element('details', 'text-preview');
  const summary = element('summary', '', 'Начало текста');
  const excerpt = element('p');
  preview.append(summary, excerpt);
  const bookmarkContext = element('details', 'bookmark-context');
  const bookmarkExcerpt = element('p');
  bookmarkContext.append(element('summary', '', 'Место закладки'), bookmarkExcerpt);
  bookmarkContext.hidden = true;
  root.classList.add('player');
  root.append(heading, stage, progressRow, bookmarkContext, controls, pauseHint, status, preview, readingView);
  speedInput.value = String(speed);

  function render() {
    const currentWord = words[index];
    const token = currentWord ?? 'чтение';
    const [before, center, after] = focusWord(token);
    left.textContent = before;
    focus.textContent = center;
    right.textContent = after;
    word.setAttribute('aria-label', currentWord ?? 'Готово к чтению');
    word.classList.toggle('word-placeholder', !currentWord);
    const length = Array.from(token).length;
    word.style.setProperty('--word-scale', String(Math.min(1, 15 / length)));
    const fraction = words.length ? (index + 1) / words.length : 0;
    progress.value = finished ? 1 : source && words.length ? (page - 1 + fraction) / source.count : 0;
    counter.textContent = words.length ? `Слово ${index + 1} из ${words.length}` : '0 слов';
    play.textContent = playing ? 'Пауза' : finished ? 'Сначала' : index || !bookmarkContext.hidden ? 'Продолжить' : 'Читать';
    play.disabled = loading || !words.length;
    back.disabled = loading || !words.length || (page === (source?.firstPage ?? 1) && index === 0);
    pagePicker.hidden = !source?.pdf;
    if (prepare) prepare.hidden = !source?.pdf;
    if (document.activeElement !== pageInput && pageInput.getRootNode().activeElement !== pageInput) {
      pageInput.value = String(page);
    }
    pageInput.max = String(source?.count ?? 1);
    pageCount.textContent = `/ ${source?.count ?? 1}`;
    speedValue.textContent = `${speed} сл/мин`;
    speedInput.setAttribute('aria-valuetext', `${speed} слов в минуту`);
    preview.hidden = !words.length || !bookmarkContext.hidden;
    pauseHint.hidden = !words.length;
  }

  function describe(message = '') {
    const prefix = source?.prepared ? 'Пропущены стр.' : 'Нет текста на стр.';
    const omitted = skipped.size ? `${prefix} ${[...skipped].sort((a, b) => a - b).join(', ')}.` : '';
    status.textContent = [message, omitted].filter(Boolean).join(' ');
  }

  function usePage(number, tokens, position = 0) {
    const changed = page !== number || words !== tokens;
    bookmarkContext.hidden = true;
    page = number;
    words = tokens;
    index = position;
    if (changed) {
      preview.open = false;
      excerpt.textContent = tokens.slice(0, 42).join(' ') + (tokens.length > 42 ? '…' : '');
    }
  }

  function showBookmarkContext() {
    const start = Math.max(0, index - 8);
    const end = Math.min(words.length, index + 9);
    const before = words.slice(start, index).join(' ');
    const after = words.slice(index + 1, end).join(' ');
    bookmarkExcerpt.replaceChildren(
      (start > 0 ? '… ' : '') + (before ? before + ' ' : ''),
      element('mark', '', words[index], { 'aria-current': 'location' }),
      (after ? ' ' + after : '') + (end < words.length ? ' …' : ''),
    );
    bookmarkContext.open = true;
    bookmarkContext.hidden = false;
  }

  function pause() {
    clearTimeout(timer);
    // If the next page is still loading, pause on the word actually on screen.
    if (playing && loading) {
      request++;
      loading = false;
    }
    resumeAfterLoad = false;
    playing = false;
    pauseArea.setAttribute('aria-label', 'Продолжить чтение');
    settings.hidden = false;
    render();
  }

  function exitReading() {
    pause();
    if (readingView.open) {
      readingView.close();
      stage.append(word);
      if (!document.hidden) play.focus({ preventScroll: true });
    }
  }

  function savePosition() {
    if (source?.pdf && words.length) onPosition?.({ page, word: index, finished });
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (++index < words.length) {
        render();
        savePosition();
        schedule();
      } else {
        index = words.length - 1;
        void nextPage(page + 1, true, true);
      }
    }, 60_000 / speed);
  }

  function start() {
    if (!words.length || loading || document.hidden) return;
    pauseArea.setAttribute('aria-label', 'Пауза');
    settings.hidden = true;
    if (!readingView.open) {
      readingView.append(word);
      readingView.showModal();
    }
    playing = true;
    bookmarkContext.hidden = true;
    preview.open = false;
    describe();
    render();
    schedule();
  }

  async function pageWords(number) {
    const content = await source.getPage(number);
    return /[\p{L}\p{N}]/u.test(content) ? wordsFrom(content) : [];
  }

  async function nextPage(first, autoplay = false, continuation = false, restore = null) {
    if (!continuation) exitReading();
    const activeRequest = ++request;
    resumeAfterLoad = autoplay;
    finished = false;
    if (!continuation) usePage(first, []);
    loading = true;
    describe(source.pdf && first <= source.count ? `Читаем страницу ${first}…` : '');
    render();
    try {
      for (let number = first; number <= source.count; number++) {
        if (source.includesPage && !source.includesPage(number)) continue;
        const tokens = await pageWords(number);
        if (activeRequest !== request) return;
        if (!tokens.length) {
          skipped.add(number);
          continue;
        }
        loading = false;
        const resuming = source.pdf && restore?.page === number;
        usePage(number, tokens, resuming ? Math.min(restore.word, tokens.length - 1) : 0);
        finished = resuming && restore.finished && index === tokens.length - 1;
        if (finished) describe('Чтение завершено.');
        else if (resuming) {
          showBookmarkContext();
          describe(`Открыта закладка: стр. ${page}, слово ${index + 1}.`);
        }
        else describe();
        savePosition();
        render();
        if (resumeAfterLoad && !finished) start();
        else if (!autoplay && bookmarkContext.hidden) preview.open = true;
        return;
      }
      if (continuation) {
        finished = true;
        exitReading();
        savePosition();
        describe('Чтение завершено.');
      } else if (source.prepared) {
        describe('Дальше нет выбранного текста. Измените выбор фрагментов или номер страницы.');
      } else if (first === 1 && source.pdf) {
        describe('В этом PDF нет текстового слоя. Читалка открывает PDF с выделяемым текстом.');
      } else {
        describe(source.pdf ? 'На выбранной и следующих страницах нет текста.' : 'Вставьте текст для чтения.');
      }
    } catch {
      if (activeRequest !== request) return;
      exitReading();
      describe('Не удалось прочитать страницу. Выберите другую страницу или откройте файл заново.');
    } finally {
      if (activeRequest === request) {
        loading = false;
        render();
      }
    }
  }

  async function rewind() {
    if (back.disabled) return;
    const activeRequest = ++request;
    pause();
    bookmarkContext.hidden = true;
    finished = false;
    if (index >= 10 || page === (source.firstPage ?? 1)) {
      index = Math.max(0, index - 10);
      savePosition();
      describe();
      render();
      return;
    }
    let remaining = 10 - index;
    index = 0;
    loading = true;
    render();
    try {
      for (let number = page - 1; number >= 1; number--) {
        if (source.includesPage && !source.includesPage(number)) continue;
        const tokens = await pageWords(number);
        if (activeRequest !== request) return;
        if (!tokens.length) continue;
        const position = Math.max(0, tokens.length - remaining);
        usePage(number, tokens, position);
        if (tokens.length >= remaining) break;
        remaining -= tokens.length;
      }
      savePosition();
      describe();
    } catch {
      if (activeRequest === request) {
        exitReading();
        describe('Не удалось перейти к предыдущей странице.');
      }
    } finally {
      if (activeRequest === request) {
        loading = false;
        render();
      }
    }
  }

  function toggle() {
    if (playing) pause();
    else if (finished) void nextPage(source.firstPage ?? 1, true);
    else start();
  }

  function shortcut(event) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || event.target.closest?.('input, textarea, select, button, summary, a, [contenteditable]')) return;
    if (event.code === 'Space' && !play.disabled) {
      event.preventDefault();
      toggle();
    }
    if (event.key === 'ArrowLeft' && !back.disabled) {
      event.preventDefault();
      void rewind();
    }
  }

  const onVisibility = () => {
    if (document.hidden) {
      if (playing) pause();
      // A page that finishes loading after the tab returns should stay paused too.
      resumeAfterLoad = false;
    }
  };

  function setSource(next, restore = null) {
    request++;
    exitReading();
    source = next;
    usePage(1, []);
    finished = false;
    loading = false;
    skipped.clear();
    title.textContent = source?.title ?? 'Ожидание текста';
    caption.textContent = source?.prepared ? 'ВЫБРАННЫЙ ТЕКСТ' : source?.pdf ? 'PDF-ДОКУМЕНТ' : 'ПЛЕЕР';
    describe();
    render();
    return next ? nextPage(restore?.page ?? next.firstPage ?? 1, false, false, restore) : Promise.resolve();
  }

  pauseArea.addEventListener('click', toggle);
  settings.addEventListener('click', exitReading);
  readingView.addEventListener('cancel', event => {
    event.preventDefault();
    exitReading();
  });
  readingView.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.target !== settings && (event.code === 'Space' || event.key === 'Enter')) {
      event.preventDefault();
      if (!event.repeat) toggle();
    } else if (event.key === 'ArrowLeft' && !back.disabled) {
      event.preventDefault();
      void rewind();
    }
  });
  play.addEventListener('click', toggle);
  back.addEventListener('click', rewind);
  pageInput.addEventListener('change', () => {
    const number = Math.min(source.count, Math.max(1, Math.trunc(Number(pageInput.value)) || page));
    pageInput.value = String(number);
    void nextPage(number);
  });
  pageInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') pageInput.blur();
  });
  speedInput.addEventListener('input', () => {
    speed = clampSpeed(speedInput.value);
    onSpeed(speed);
    render();
    if (playing) schedule();
  });
  document.addEventListener('visibilitychange', onVisibility);
  render();

  return {
    setSource,
    pause,
    shortcut,
    destroy() {
      request++;
      exitReading();
      document.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
