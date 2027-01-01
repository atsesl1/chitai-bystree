import { element } from './dom.js';
import { clampSpeed, focusWord, pageTokens, wordsFrom } from './text.js';
import { rhythmFactors, groupDelay, groupEnd } from './rhythm.js';
import { sentenceStarts, sentenceTarget } from './sentences.js';
import { showOriginal } from './original.js';
import { bindGestures } from './gestures.js';

export function remainingTime(remainingWords, speed) {
  const seconds = Math.ceil(remainingWords * 60 / clampSpeed(speed));
  if (seconds >= 3600) return [Math.floor(seconds / 3600) + ' ч', Math.floor(seconds / 60) % 60 + ' мин'].join(' ');
  if (seconds >= 60) return Math.floor(seconds / 60) + ' мин' + (seconds % 60 ? ' ' + seconds % 60 + ' с' : '');
  return seconds + ' с';
}

const rhythms = {
  steady: ['Ровный', 'На каждое слово отводится одинаковое время независимо от его длины и знаков препинания.'],
  adaptive: ['Адаптивный', 'Длинные слова видны дольше. После запятой пауза короче, чем в конце предложения.'],
  science: ['Научный', 'Числа, единицы измерения и сокращения видны дольше, чем в адаптивном режиме.'],
};

export function createPlayer(root, {
  speed = 250, rhythm, groupSize = 1, ramp = true, onPreferences, onPrepare, onPosition, onSettings, slot, navigation,
} = {}) {
  let source;
  let page = 1;
  let pageData;
  let words = [];
  let starts = new Set();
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
  let noticeTimer;
  let originalOpen = false;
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
  const original = element('button', 'focus-original', 'Оригинал PDF', { type: 'button', 'aria-haspopup': 'dialog' });
  const context = element('p', 'focus-context');
  const notice = element('div', 'focus-notice', '', { role: 'status' });
  context.hidden = original.hidden = true;
  readingView.append(pauseArea, context, notice, original, settings);
  const navRow = element('div', 'book-nav');
  const chapter = element('span', 'nav-chapter');
  const chapterName = element('span');
  const chapterTime = element('span');
  chapter.append(chapterName, chapterTime);
  function navButton(className, pin = false) {
    const button = element('button', className, '', { type: 'button' });
    const path = pin ? 'M6 4h12v17l-6-4-6 4z' : 'M3 5h2m4 0h12M3 12h2m4 0h12M3 19h2m4 0h12';
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>';
    if (pin) button.onclick = pinWord;
    else {
      button.append('По книге');
      button.setAttribute('aria-haspopup', 'dialog');
      button.onclick = () => openNav('toc');
    }
    return button;
  }
  const navPin = navButton('nav-pin', true);
  const focusPin = navButton('focus-pin', true);
  const focusNav = navButton('focus-nav');
  navRow.append(navButton('nav-open'), chapter, navPin);
  if (navigation) readingView.append(focusNav, focusPin);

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
  const groupPicker = element('div', 'rhythm-picker group-picker', '', { role: 'radiogroup', 'aria-label': 'Слов на экране' });
  const rampRow = element('label', 'ramp-row');
  const rampToggle = element('input', '', '', { type: 'checkbox' });
  rampRow.append(element('span', '', 'Плавный старт'), rampToggle);
  const bookNote = element('p', 'book-pref-note', 'Темп и число слов сохраняются для этой книги.');

  function setPreferences(next) {
    stopPreview();
    speed = clampSpeed(next.speed);
    const oldRhythm = rhythm;
    rhythm = Object.hasOwn(rhythms, next.rhythm) ? next.rhythm : 'adaptive';
    groupSize = [2, 3].includes(next.groupSize) ? next.groupSize : 1;
    ramp = next.ramp !== false;
    speedInput.value = String(speed);
    rampToggle.checked = ramp;
    picker.querySelector('input[value="' + rhythm + '"]').checked = true;
    groupPicker.querySelector('input[value="' + groupSize + '"]').checked = true;
    speedLabel.textContent = rhythm === 'steady' ? 'Скорость' : 'Средняя скорость';
    speedInput.setAttribute('aria-label', speedLabel.textContent + ' в словах в минуту');
    rhythmHint.textContent = rhythms[rhythm][1];
    if (!factors || oldRhythm !== rhythm) factors = rhythmFactors(words, rhythm, pageData?.paragraphEnds);
    render();
  }

  function changePreferences(change) {
    setPreferences({ speed, rhythm, groupSize, ramp, ...change });
    onPreferences?.({ speed, rhythm, groupSize, ramp });
    if (playing) schedule();
  }
  function optionFor(container, name, value, label) {
    const option = element('label');
    const radio = element('input', '', '', { type: 'radio', name: 'reading-' + name, value });
    radio.onchange = () => changePreferences({ [name]: value });
    option.append(radio, element('span', '', label));
    container.append(option);
  }
  for (const [mode, [label]] of Object.entries(rhythms)) optionFor(picker, 'rhythm', mode, label);
  for (const size of [1, 2, 3]) optionFor(groupPicker, 'groupSize', size, size === 1 ? '1 слово' : size + ' слова');
  rampToggle.onchange = () => changePreferences({ ramp: rampToggle.checked });
  rhythmField.append(rhythmHeader, picker, rhythmHint, element('div', 'group-heading', 'Слов на экране'), groupPicker,
    rampRow, element('p', 'ramp-hint', 'Первые восемь слов после старта и паузы сменяются медленнее.'));
  const controls = element('div', 'player-controls');
  controls.append(play, phrase);
  if (science) controls.append(science);
  const toolbar = element('div', 'player-toolbar');
  toolbar.append(pagePicker);
  if (prepare) toolbar.append(prepare);
  toolbar.append(back);
  if (slot) {
    slot.append(stage, bookNote, speedField, rhythmField);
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
  bookmarkContext.append(element('summary', '', 'Место чтения'), bookmarkExcerpt, contextToggle);
  bookmarkContext.hidden = true;
  root.classList.add('player');
  const content = element('div', 'player-content');
  if (!slot) content.append(stage);
  if (navigation) content.append(navRow);
  content.append(bookmarkContext, preview, progressRow, controls, toolbar, status);
  if (!slot) content.append(rhythmField);
  root.append(heading, content, readingView);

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
    const token = currentWord ?? ['', 'чтение', 'Читай быстрее', 'В удобном темпе'][groupSize];
    const [before, center, after] = focusWord(token);
    left.textContent = before;
    focus.textContent = center;
    right.textContent = after;
    word.setAttribute('aria-label', token);
    word.classList.toggle('word-placeholder', !currentWord);
    fitWord();
  }

  function endOfGroup() {
    return groupEnd(index, groupSize, words.length, starts);
  }

  function here() {
    return { page, offset: pageData?.offsets?.[index], word: index, finished };
  }

  function refreshNavigation() {
    navRow.hidden = !navigation || !source?.pdf;
    focusNav.hidden = focusPin.hidden = navRow.hidden || playing || settings.hidden;
    if (navRow.hidden || playing) return;
    navPin.disabled = focusPin.disabled = !words.length || loading;
    const { label, time, pinned } = navigation.status(here(), speed);
    chapterName.textContent = chapter.title = label;
    chapterTime.textContent = time;
    for (const button of [navPin, focusPin]) {
      button.setAttribute('aria-pressed', String(pinned));
      button.title = pinned ? 'Открыть закладки' : 'Добавить закладку';
      button.setAttribute('aria-label', button.title);
    }
  }

  function openNav(tab) {
    if (!navigation || !source?.pdf) return;
    pause();
    navigation.open(tab, here());
  }

  function pinWord() {
    if (!words.length || loading) return;
    const title = words.slice(index, index + 9).join(' ');
    if (navigation.status(here(), speed).pinned) return openNav('marks');
    const message = navigation.add(here(), title);
    if (readingView.open) notify(message);
    else describe(message);
    refreshNavigation();
  }

  function render() {
    if (!previewTimer) showWord(words.length ? words.slice(index, endOfGroup()).join(' ') : undefined);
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
    if (navigation) refreshNavigation();
    bookNote.hidden = !source?.pdf;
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
      starts = sentenceStarts(tokens, data.paragraphEnds);
      preview.open = false;
      summary.textContent = source?.pdf ? 'Начало страницы ' + page : 'Начало текста';
      excerpt.textContent = tokens.slice(0, 17).join(' ') + (tokens.length > 17 ? '…' : '');
    }
  }

  function showBookmarkContext(full = false) {
    let first = index;
    let last = index + 1;
    while (first && !starts.has(first)) first--;
    while (last < words.length && !starts.has(last)) last++;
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

  function pause(quiet = false) {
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
    settings.hidden = quiet;
    original.hidden = quiet || !source?.renderPage;
    render();
  }

  function exitReading() {
    gestures.cancel();
    clearTimeout(noticeTimer);
    notice.textContent = '';
    if (loading && readingView.open) {
      request++;
      loading = false;
    }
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
    onPosition?.({ ...here(), fraction, remainingWords, ...(source.chapters && { chapters: source.chapters }) });
  }

  function stopPreview() {
    if (!previewTimer) return;
    clearTimeout(previewTimer);
    previewTimer = undefined;
    tryRhythm.textContent = 'Попробовать';
    render();
  }

  // The sample uses the same display and timing, but never changes the book or its bookmark.
  tryRhythm.onclick = () => {
    if (previewTimer) return stopPreview();
    const sample = wordsFrom('Когда почва прогрелась, семена проросли. За пять дней ростки вытянулись на 2,5 см.');
    const sampleFactors = rhythmFactors(sample, rhythm);
    const sampleStarts = sentenceStarts(sample);
    tryRhythm.textContent = 'Остановить';
    stage.scrollIntoView({ block: 'nearest' });
    let i = 0;
    function advance() {
      if (i === sample.length) return stopPreview();
      const end = groupEnd(i, groupSize, sample.length, sampleStarts);
      showWord(sample.slice(i, end).join(' '));
      previewTimer = setTimeout(advance, groupDelay(sampleFactors, i, end, speed, i, ramp));
      i = end;
    }
    advance();
  };
  const preferences = slot?.closest('dialog');
  preferences?.addEventListener('close', stopPreview);

  function schedule(previousDue = performance.now()) {
    clearTimeout(timer);
    const end = endOfGroup();
    const delay = groupDelay(factors, index, end, speed, step, ramp);
    const now = performance.now();
    // Compensate for rendering time, never race through missed words after a stall.
    const due = Math.max(previousDue + delay, now + .9 * delay);
    timer = setTimeout(() => {
      step += end - index;
      if (end < words.length) {
        index = end;
        render();
        savePosition();
        schedule(due);
      } else {
        void nextPage(page + 1, true, true);
      }
    }, due - now);
  }

  function start(continuation = false) {
    if (!words.length || loading || originalOpen || document.hidden) return;
    stopPreview();
    if (!continuation) step = 0;
    pauseArea.setAttribute('aria-label', 'Пауза');
    settings.hidden = original.hidden = true;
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
        else describe(source.pdf ? '' : 'Удерживайте экран во время чтения, чтобы увидеть абзац.');
        savePosition();
        render();
        if (resumeAfterLoad && !finished) start(continuation);
        else if (!autoplay && bookmarkContext.hidden) preview.open = true;
        return;
      }
      if (continuation) {
        index = words.length - 1;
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

  function notify(message) {
    clearTimeout(noticeTimer);
    notice.textContent = message;
    noticeTimer = setTimeout(() => { notice.textContent = ''; }, 1050);
  }

  async function sentence(direction = 0, resume = true) {
    if ((loading && !playing) || !words.length) return;
    pause(resume);
    const activeRequest = ++request;
    const current = () => activeRequest === request;
    resumeAfterLoad = resume;
    loading = true;
    render();
    try {
      const target = await sentenceTarget(source, page, pageData, index, direction, pageWords, current);
      if (!current()) return;
      if (target) {
        usePage(target.number, target.data, target.start);
        finished = false;
        savePosition();
        describe();
      } else notify('Последнее предложение');
      loading = false;
      if (resumeAfterLoad) start();
    } catch {
      if (current()) {
        exitReading();
        describe('Не удалось найти начало предложения. Закладка сохранена.');
      }
    } finally {
      if (current()) {
        loading = false;
        render();
      }
    }
  }

  function showContext(visible) {
    readingView.classList.toggle('show-context', visible);
    context.hidden = !visible;
    if (!visible) return context.replaceChildren();
    // Bound a page without paragraph markup, e.g. a long pasted article.
    let first = index;
    let last = endOfGroup();
    while (first && index - first < 100 && !pageData.paragraphEnds?.has(first - 1)) first--;
    while (last < words.length && last - index < 100 && !pageData.paragraphEnds?.has(last - 1)) last++;
    const mark = element('mark', '', words.slice(index, endOfGroup()).join(' '));
    const text = element('span');
    const before = words.slice(first, index).join(' ');
    const after = words.slice(endOfGroup(), last).join(' ');
    text.append(before ? before + ' ' : '', mark, after ? ' ' + after : '');
    context.replaceChildren(text);
    const box = mark.getBoundingClientRect();
    context.scrollTop += box.top + box.height / 2 - context.getBoundingClientRect().top - context.clientHeight / 2;
  }

  function adjust(direction) {
    changePreferences({ speed: speed + direction * 25 });
    notify(speedValue.textContent);
  }

  async function viewOriginal() {
    if (!source?.renderPage || originalOpen || (loading && !playing)) return;
    pause();
    originalOpen = true;
    try {
      await showOriginal(source, page);
    } finally {
      originalOpen = false;
      if (readingView.open) pauseArea.focus({ preventScroll: true });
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
      cancelInteraction();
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

  const gestures = bindGestures(pauseArea, {
    freeze() {
      if (loading && !playing) return null;
      const resume = playing;
      pause(resume);
      return resume;
    },
    pause, start, toggle, context: showContext, move: sentence, adjust,
  });
  function cancelInteraction() {
    gestures.cancel();
    if (readingView.open) pause();
  }
  original.addEventListener('click', viewOriginal);
  settings.addEventListener('click', () => { exitReading(); onSettings?.(); });
  readingView.addEventListener('cancel', event => {
    event.preventDefault();
    exitReading();
  });
  readingView.addEventListener('keydown', event => {
    if (navigation && source?.pdf && !gestures.active && !originalOpen && !event.altKey && !event.shiftKey &&
        (event.code === 'KeyF' || (!(event.ctrlKey || event.metaKey) && ['KeyB', 'KeyN'].includes(event.code)))) {
      event.preventDefault();
      if (event.repeat) return;
      if (event.code === 'KeyB') pinWord();
      else openNav(event.code === 'KeyF' ? 'search' : 'toc');
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || gestures.active || originalOpen) return;
    if (event.shiftKey && event.key === 'ArrowLeft') {
      event.preventDefault();
      void rewind();
    } else if (event.shiftKey) return;
    else if ((event.target === readingView || event.target === pauseArea) && (event.code === 'Space' || event.key === 'Enter')) {
      event.preventDefault();
      if (!event.repeat) toggle();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      void sentence(event.key === 'ArrowLeft' ? -1 : 1, playing);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      adjust(event.key === 'ArrowUp' ? 1 : -1);
    } else if (event.code === 'KeyC' && !event.repeat) {
      event.preventDefault();
      gestures.show();
    } else if (event.code === 'KeyP' && !event.repeat) {
      event.preventDefault();
      void viewOriginal();
    }
  });
  readingView.addEventListener('keyup', event => {
    if (event.code === 'KeyC') gestures.hide();
  });
  play.addEventListener('click', toggle);
  phrase.addEventListener('click', () => sentence());
  back.addEventListener('click', rewind);
  pageInput.addEventListener('change', () => {
    const number = Math.min(source.count, Math.max(1, Math.trunc(Number(pageInput.value)) || page));
    pageInput.value = String(number);
    void nextPage(number);
  });
  pageInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') pageInput.blur();
  });
  speedInput.addEventListener('input', () => changePreferences({ speed: speedInput.value }));
  window.addEventListener('blur', cancelInteraction);
  document.addEventListener('visibilitychange', onVisibility);
  setPreferences({ speed, rhythm, groupSize, ramp });

  return {
    setSource,
    refreshNavigation,
    openNav,
    setPreferences,
    get speed() { return speed; },
    get ready() { return !play.disabled; },
    rename(name) { showTitle(source.title = name); },
    play() { if (!playing && !play.disabled) toggle(); },
    sentence,
    pause,
    shortcut,
    destroy() {
      window.removeEventListener('blur', cancelInteraction);
      sizes.disconnect();
      request++;
      exitReading();
      preferences?.removeEventListener('close', stopPreview);
      document.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
