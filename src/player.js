import { element } from './dom.js';
import { clampSpeed, focusWord, pageTokens, wordsFrom } from './text.js';
import { rhythmFactors, wordDelay } from './rhythm.js';

export function remainingTime(remainingWords, speed) {
  const seconds = Math.ceil(remainingWords * 60 / clampSpeed(speed));
  if (seconds >= 3600) return [Math.floor(seconds / 3600) + ' ч', Math.floor(seconds / 60) % 60 + ' мин'].join(' ');
  if (seconds >= 60) return Math.floor(seconds / 60) + ' мин' + (seconds % 60 ? ' ' + seconds % 60 + ' с' : '');
  return seconds + ' с';
}

const sentences = new Intl.Segmenter('ru', { granularity: 'sentence' });
const rhythms = {
  steady: ['Ровный', 'Все слова остаются на экране одинаковое время.'],
  adaptive: ['Адаптивный', 'Длинные слова видны дольше. После запятой пауза короче, чем в конце предложения.'],
  science: ['Научный', 'Числа, единицы измерения и сокращения видны дольше, чем в адаптивном режиме.'],
};

export function createPlayer(root, { speed = 250, onSpeed = () => {}, rhythm, onRhythm, onPrepare, onPosition, onSettings, slot } = {}) {
  let source;
  let page = 1;
  let pageData;
  let words = [];
  let index = 0;
  let playing = false;
  let finished = false;
  let loading = false;
  let timer;
  let factors;
  let step = 0;
  let previewTimer;
  let request = 0;
  let resumeAfterLoad = false;
  const skipped = new Set();
  speed = clampSpeed(speed);
  if (!Object.hasOwn(rhythms, rhythm)) rhythm = 'adaptive';

  const title = element('h2', 'player-title', 'Ожидание текста');
  const pageInput = element('input', 'page-input', '', {
    type: 'number', min: 1, inputmode: 'numeric', 'aria-label': 'Номер страницы',
  });
  const pageCount = element('span');
  const pagePicker = element('label', 'page-picker', 'Стр.');
  pagePicker.append(pageInput, pageCount);
  const prepare = onPrepare && element('button', 'prepare-button', 'Выбрать фрагменты', { type: 'button' });
  const science = onPrepare && element('button', 'player-button science-button', 'Подготовка PDF', {
    type: 'button', 'aria-haspopup': 'dialog',
  });
  const heading = element('div', 'player-heading');
  const expand = element('button', 'title-toggle', '', { type: 'button', 'aria-label': 'Показать полное название', 'aria-expanded': 'false' });
  function showTitle(name) {
    title.textContent = name;
    expand.hidden = name.length < 54;
    expand.setAttribute('aria-expanded', 'false');
    expand.setAttribute('aria-label', 'Показать полное название');
  }
  expand.onclick = () => {
    const expanded = expand.getAttribute('aria-expanded') === 'true';
    expand.setAttribute('aria-expanded', String(!expanded));
    expand.setAttribute('aria-label', expanded ? 'Показать полное название' : 'Свернуть название');
  };
  if (prepare) {
    prepare.addEventListener('click', () => { pause(); onPrepare(page); });
    science.onclick = () => { pause(); onPrepare(page, true); };
  }
  heading.append(title, expand);

  const left = element('span', 'word-left');
  const focus = element('span', 'word-focus');
  const right = element('span', 'word-right');
  const word = element('div', 'word', '', { role: 'img', 'aria-label': 'Готово к чтению' });
  word.append(left, focus, right);
  const stage = element('div', 'reading-stage');
  stage.append(word);
  const readingView = element('dialog', 'reading-focus', '', { 'aria-label': 'Чтение', autofocus: '' });
  const pauseArea = element('button', 'focus-pause', '', { type: 'button', 'aria-label': 'Пауза' });
  const settings = element('button', 'focus-settings', 'Настройки', { type: 'button' });
  readingView.append(pauseArea, settings);

  const progress = element('progress', 'progress-bar', '', {
    value: 0, max: 1, 'aria-label': 'Прогресс чтения',
  });
  const counter = element('p', 'player-counter');
  const percent = element('span', 'player-percent');
  const progressRow = element('div', 'progress-row');
  progressRow.append(progress, percent, counter);

  const back = element('button', 'player-button back-button', '−10 слов', { type: 'button' });
  const play = element('button', 'player-button play-button', 'Читать', { type: 'button' });
  const phrase = element('button', 'player-button phrase-button', 'С начала предложения', { type: 'button' });
  const quickSpeed = element('button', 'quick-speed', '', { type: 'button', title: 'Настроить скорость' });
  const speedLabel = element('span', 'speed-label', 'Скорость');
  const speedValue = element('span', 'speed-value');
  const speedInput = element('input', 'speed-input', '', {
    type: 'range', min: 100, max: 800, step: 25, 'aria-label': 'Скорость в словах в минуту',
  });
  const speedHeader = element('div', 'speed-header');
  speedHeader.append(speedLabel, speedValue);
  const speedField = element('div', 'speed-field');
  speedField.append(speedHeader, speedInput);
  const rhythmField = element('div', 'rhythm-field');
  const rhythmHeader = element('div', 'speed-header');
  const tryRhythm = element('button', 'rhythm-preview', 'Попробовать', { type: 'button' });
  rhythmHeader.append(element('span', '', 'Ритм'), tryRhythm);
  const picker = element('div', 'rhythm-picker', '', { role: 'radiogroup', 'aria-label': 'Ритм чтения' });
  const rhythmHint = element('p', 'rhythm-hint', rhythms[rhythm][1], { 'aria-live': 'polite' });
  function updateSpeedLabel() {
    speedLabel.textContent = rhythm === 'steady' ? 'Скорость' : 'Средняя скорость';
    speedInput.setAttribute('aria-label', speedLabel.textContent + ' в словах в минуту');
  }
  updateSpeedLabel();
  for (const [mode, [label, hint]] of Object.entries(rhythms)) {
    const option = element('label');
    const radio = element('input', '', '', { type: 'radio', name: 'reading-rhythm', value: mode });
    radio.checked = mode === rhythm;
    radio.onchange = () => {
      stopPreview();
      rhythm = mode;
      updateSpeedLabel();
      factors = rhythmFactors(words, rhythm, pageData?.paragraphEnds);
      rhythmHint.textContent = hint;
      onRhythm?.(mode);
      render();
    };
    option.append(radio, element('span', '', label));
    picker.append(option);
  }
  rhythmField.append(rhythmHeader, picker, rhythmHint);
  const controls = element('div', 'player-controls');
  controls.append(play, phrase);
  if (science) controls.append(science);
  const toolbar = element('div', 'player-toolbar');
  toolbar.append(pagePicker);
  if (prepare) toolbar.append(prepare);
  toolbar.append(back);
  if (slot) {
    slot.append(stage, speedField, rhythmField);
    toolbar.append(quickSpeed);
    quickSpeed.onclick = onSettings;
  } else toolbar.append(speedField);
  const status = element('p', 'player-status', '', { role: 'status' });

  const preview = element('details', 'text-preview');
  const summary = element('summary', '', 'Начало текста');
  const excerpt = element('p');
  preview.append(summary, excerpt);
  const bookmarkContext = element('details', 'bookmark-context');
  const bookmarkExcerpt = element('p');
  const contextToggle = element('button', 'context-toggle', 'Вся фраза', { type: 'button', 'aria-expanded': 'false' });
  bookmarkContext.append(element('summary', '', 'Место закладки'), bookmarkExcerpt, contextToggle);
  bookmarkContext.hidden = true;
  root.classList.add('player');
  const content = element('div', 'player-content');
  if (!slot) content.append(stage);
  content.append(bookmarkContext, preview, progressRow, controls, toolbar, status);
  if (!slot) content.append(rhythmField);
  root.append(heading, content, readingView);
  speedInput.value = String(speed);

  // The focus letter is fixed. Each side must fit its own half, including wide glyphs.
  function fitWord() {
    const available = word.clientWidth / 2 - 3;
    if (available <= 0) return;
    const needed = Math.max(left.offsetWidth, right.offsetWidth) + focus.offsetWidth / 2;
    word.style.transform = 'scale(' + Math.min(1, available / needed) + ')';
  }
  const sizes = new ResizeObserver(fitWord);
  for (const node of [word, left, focus, right]) sizes.observe(node);

  function progressInfo() {
    if (!words.length) return { fraction: 0 };
    const first = source.firstPage ?? 1;
    const last = source.lastPage ?? source.count;
    const selected = pageData.total !== undefined;
    const current = selected ? pageData.before + index : index;
    const count = selected ? pageData.total : words.length;
    const fraction = finished ? 1 : selected ? current / count :
      (page - first + index / count) / (last - first + 1);
    const remainingWords = finished ? 0 : count - current + (selected ? 0 : (last - page) * (pageData.typical ?? count));
    return { current, count, fraction, remainingWords, perPage: !selected && last > first };
  }

  function showWord(currentWord) {
    const token = currentWord ?? 'чтение';
    const [before, center, after] = focusWord(token);
    left.textContent = before;
    focus.textContent = center;
    right.textContent = after;
    word.setAttribute('aria-label', currentWord ?? 'Готово к чтению');
    word.classList.toggle('word-placeholder', !currentWord);
    fitWord();
  }

  function render() {
    if (!previewTimer) showWord(words[index]);
    const info = progressInfo();
    progress.value = info.fraction;
    percent.textContent = Math.floor(info.fraction * 100) + '%';
    counter.textContent = words.length ? `Слово ${info.current + 1} из ${info.count}${info.perPage ? ' на стр.' : ''}` +
      (finished ? '' : ' · ≈ ' + remainingTime(info.remainingWords, speed)) : '0 слов';
    play.textContent = playing ? 'Пауза' : finished ? 'Сначала' : index || !bookmarkContext.hidden ? 'Продолжить' : 'Читать';
    play.disabled = loading || !words.length;
    phrase.disabled = play.disabled;
    phrase.hidden = !index && page === (source?.firstPage ?? 1) || finished;
    back.disabled = loading || !words.length || (page === (source?.firstPage ?? 1) && index === 0);
    pagePicker.hidden = !source?.pdf;
    if (prepare) {
      science.hidden = prepare.hidden = !source?.pdf;
      science.setAttribute('aria-pressed', String(!!source?.scientific));
    }
    if (document.activeElement !== pageInput && pageInput.getRootNode().activeElement !== pageInput) {
      pageInput.value = String(page);
    }
    pageInput.max = String(source?.count ?? 1);
    pageCount.textContent = `/ ${source?.count ?? 1}`;
    speedValue.textContent = `${speed} сл/мин`;
    quickSpeed.textContent = speedValue.textContent;
    quickSpeed.setAttribute('aria-label', 'Скорость чтения, ' + speed + ' слов в минуту. Ритм — ' + rhythms[rhythm][0]);
    speedInput.setAttribute('aria-valuetext', `${speed} слов в минуту`);
    preview.hidden = !words.length || !bookmarkContext.hidden;
  }

  function describe(message = '') {
    const prefix = source?.prepared ? 'Пропущены стр.' : 'Нет текста на стр.';
    const omitted = skipped.size && !words.length ? `${prefix} ${[...skipped].slice(0, 5).join(', ')}${skipped.size > 5 ? '…' : '.'}` : '';
    status.textContent = [message, omitted].filter(Boolean).join(' ');
  }

  function usePage(number, data = { tokens: [] }, position = 0) {
    const { tokens } = data;
    pageData = data;
    const changed = page !== number || words !== tokens;
    bookmarkContext.hidden = true;
    page = number;
    words = tokens;
    if (changed) factors = rhythmFactors(words, rhythm, data.paragraphEnds);
    index = position;
    if (changed) {
      preview.open = false;
      summary.textContent = source?.pdf ? 'Начало страницы ' + page : 'Начало текста';
      excerpt.textContent = tokens.slice(0, 17).join(' ') + (tokens.length > 17 ? '…' : '');
    }
  }

  function showBookmarkContext(full = false) {
    const text = words.join(' ');
    const segment = sentences.segment(text).containing(words.slice(0, index + 1).join(' ').length - 1);
    const first = wordsFrom(text.slice(0, segment.index)).length;
    const last = first + wordsFrom(segment.segment).length;
    const start = full ? first : Math.max(first, index - 8);
    const end = full ? last : Math.min(last, index + 9);
    const before = words.slice(start, index).join(' ');
    const after = words.slice(index + 1, end).join(' ');
    bookmarkExcerpt.replaceChildren(
      (start > first ? '… ' : '') + (before ? before + ' ' : ''),
      element('mark', '', words[index], { 'aria-current': 'location' }),
      (after ? ' ' + after : '') + (end < last ? '\u00a0…' : ''),
    );
    contextToggle.hidden = !full && start === first && end === last;
    contextToggle.textContent = full ? 'Свернуть' : 'Развернуть';
    contextToggle.setAttribute('aria-expanded', String(full));
    contextToggle.onclick = () => showBookmarkContext(!full);
    bookmarkContext.open = true;
    bookmarkContext.hidden = false;
  }

  function pause() {
    stopPreview();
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
      if (words.length && !finished) showBookmarkContext();
      render();
      if (!document.hidden) play.focus({ preventScroll: true });
    }
  }

  function savePosition() {
    if (!source?.pdf || !words.length) return;
    const { fraction, remainingWords } = progressInfo();
    onPosition?.({ page, word: index, finished, offset: pageData.offsets?.[index], fraction, remainingWords });
  }

  function stopPreview() {
    if (!previewTimer) return;
    clearTimeout(previewTimer);
    previewTimer = undefined;
    tryRhythm.textContent = 'Попробовать';
    showWord(words[index]);
  }

  // The sample uses the same display and timing, but never changes the book or its bookmark.
  tryRhythm.onclick = () => {
    if (previewTimer) return stopPreview();
    const sample = wordsFrom('Когда почва прогрелась, семена проросли. За пять дней ростки вытянулись на 2,5 см.');
    const sampleFactors = rhythmFactors(sample, rhythm);
    tryRhythm.textContent = 'Остановить';
    stage.scrollIntoView({ block: 'nearest' });
    let i = 0;
    function advance() {
      if (i === sample.length) return stopPreview();
      showWord(sample[i]);
      previewTimer = setTimeout(advance, wordDelay(sampleFactors[i], speed, rhythm, i));
      i++;
    }
    advance();
  };
  const preferences = slot?.closest('dialog');
  preferences?.addEventListener('close', stopPreview);

  function schedule(previousDue = performance.now()) {
    clearTimeout(timer);
    const delay = wordDelay(factors[index], speed, rhythm, step);
    const now = performance.now();
    // Compensate for rendering time, never race through missed words after a stall.
    const due = Math.max(previousDue + delay, now + .9 * delay);
    timer = setTimeout(() => {
      step++;
      if (++index < words.length) {
        render();
        savePosition();
        schedule(due);
      } else {
        index = words.length - 1;
        void nextPage(page + 1, true, true);
      }
    }, due - now);
  }

  function start(continuation = false) {
    if (!words.length || loading || document.hidden) return;
    stopPreview();
    if (!continuation) step = 0;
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
    if (source.getWords) return source.getWords(number);
    return pageTokens(await source.getPage(number));
  }

  async function nextPage(first, autoplay = false, continuation = false, restore = null, restarted = false) {
    if (!continuation) exitReading();
    const activeRequest = ++request;
    resumeAfterLoad = autoplay;
    finished = false;
    if (!continuation) usePage(first);
    loading = true;
    describe(source.pdf && first <= source.count ? `Читаем страницу ${first}…` : '');
    render();
    try {
      for (let number = first; number <= source.count; number++) {
        if (source.includesPage && !source.includesPage(number)) continue;
        const data = await pageWords(number);
        if (activeRequest !== request) return;
        const { tokens, offsets } = data;
        if (!tokens.length) {
          skipped.add(number);
          continue;
        }
        const samePage = restore?.page === number;
        const anchored = samePage && offsets && Number.isSafeInteger(restore.offset) && restore.offset >= 0;
        const joined = anchored ? data.continuations?.get(restore.offset) : undefined;
        const position = anchored ? joined ?? offsets.findIndex(offset => offset >= restore.offset)
          : samePage ? Math.min(restore.word, tokens.length - 1) : 0;
        if (position === -1) continue;
        const moved = restore && (!samePage || (anchored && joined === undefined && offsets[position] !== restore.offset));
        loading = false;
        usePage(number, data, position);
        finished = Boolean(restore?.finished && !moved && index === tokens.length - 1);
        if (finished) describe('Чтение завершено.');
        else if (restore || restarted) {
          showBookmarkContext();
          if (restarted) describe('Закладка за пределами выбранного текста. Открыто начало подборки.');
          else if (moved && source.scientific && !index && data.before === 0) describe('Открыто начало подготовленного текста.');
          else if (moved) describe('Слово закладки исключено. Открыто следующее доступное слово.');
          else describe();
        }
        else describe();
        savePosition();
        render();
        if (resumeAfterLoad && !finished) start(continuation);
        else if (!autoplay && bookmarkContext.hidden) preview.open = true;
        return;
      }
      if (continuation) {
        finished = true;
        exitReading();
        savePosition();
        describe('Чтение завершено.');
      } else if (restore && source.prepared) {
        return nextPage(source.firstPage, false, false, null, true);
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
      if (!readingView.open) showBookmarkContext();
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
        const data = await pageWords(number);
        if (activeRequest !== request) return;
        const { tokens } = data;
        if (!tokens.length) continue;
        const position = Math.max(0, tokens.length - remaining);
        usePage(number, data, position);
        if (tokens.length >= remaining) break;
        remaining -= tokens.length;
      }
      if (!readingView.open) showBookmarkContext();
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

  async function sentence() {
    if (loading || !words.length) return;
    pause();
    const activeRequest = ++request;
    resumeAfterLoad = true;
    loading = true;
    render();
    let target;
    let nextWord;
    try {
      for (let number = page; number >= (source.firstPage ?? 1); number--) {
        if (source.includesPage && !source.includesPage(number)) continue;
        const data = number === page ? pageData : await pageWords(number);
        if (activeRequest !== request) return;
        if (!data.tokens.length) continue;
        // Include the first word on the next page to test a sentence break at the page edge.
        const sample = number === page ? words.slice(0, index + 1) : [...data.tokens, nextWord];
        const text = sample.join(' ');
        const boundary = sentences.segment(text).containing(text.length - 1).index;
        const start = boundary ? wordsFrom(text.slice(0, boundary)).length : 0;
        if (start < data.tokens.length) target = { number, data, start };
        if (start) break;
        nextWord = data.tokens[0];
      }
      usePage(target.number, target.data, target.start);
      finished = false;
      savePosition();
      describe();
      loading = false;
      if (resumeAfterLoad) start();
    } catch {
      if (activeRequest === request) {
        exitReading();
        describe('Не удалось найти начало предложения. Закладка сохранена.');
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
      stopPreview();
      if (playing) pause();
      // A page that finishes loading after the tab returns should stay paused too.
      resumeAfterLoad = false;
    }
  };

  function setSource(next, restore = null) {
    request++;
    exitReading();
    source = next;
    usePage(1);
    finished = false;
    loading = false;
    skipped.clear();
    showTitle(source?.title ?? 'Ожидание текста');
    describe();
    render();
    return next ? nextPage(restore?.page ?? next.firstPage ?? 1, false, false, restore) : Promise.resolve();
  }

  pauseArea.addEventListener('click', toggle);
  settings.addEventListener('click', () => { exitReading(); onSettings?.(); });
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
  phrase.addEventListener('click', sentence);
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
    stopPreview();
    speed = clampSpeed(speedInput.value);
    onSpeed(speed);
    render();
    if (playing) schedule();
  });
  document.addEventListener('visibilitychange', onVisibility);
  render();

  return {
    setSource,
    get speed() { return speed; },
    get ready() { return !play.disabled; },
    rename(name) { showTitle(source.title = name); },
    play() { if (!playing && !play.disabled) toggle(); },
    sentence,
    pause,
    shortcut,
    destroy() {
      sizes.disconnect();
      request++;
      exitReading();
      preferences?.removeEventListener('close', stopPreview);
      document.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
