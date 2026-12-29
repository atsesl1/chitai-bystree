import { analyzeScience, endsAfter, fictionPlan, pageLayout, scienceSummary, scientificPlan, withoutScience } from './science.js';
import { includesPage, joinedAnchor, preparedText } from './reading-plan.js';
import { remainingTime } from './player.js';
import { element } from './dom.js';

const cache = new WeakMap();
const format = number => number.toLocaleString('ru-RU');
const plurals = new Intl.PluralRules('ru');
const wordCount = n => format(n) + '\u00a0' + ({ one: 'слово', few: 'слова' }[plurals.select(n)] ?? 'слов');
const count = ranges => Object.values(ranges).reduce((sum, list) => sum + list.length, 0);
const pages = (a, b = a) => 'Стр. ' + a + (b > a ? '–' + b : '');
const get = key => document.getElementById('science-' + key);

// A manual edit can change the number of words. Reuse an existing analysis without forcing a new scan.
export function updateScienceTotals(pdf, plan) {
  const data = cache.get(pdf);
  if (data && plan.science && !plan.science.totals) {
    plan.science.totals = scienceSummary(data.layouts, plan).totals;
  }
}

// Review source ranges, including restored ones, so either choice can be reversed.
export function reviewBlocks(data, plan, customStart) {
  const profile = plan.science;
  const rows = [];
  if (plan.mode !== 'book') return rows;
  const text = n => data.layouts[n - 1].text;
  function boundary(key, label, page, last, value) {
    const part = n => n !== value.page ? text(n) : key === 'intro'
      ? text(n).slice(0, value.offset) : text(n).slice(value.offset);
    const pieces = [];
    for (let n = page; n <= last; n++) if (part(n).trim()) pieces.push(part(n).trim());
    const example = pieces[0] ?? '';
    rows.push({ label, page, last, example, ending: pieces.length > 1 ? pieces.at(-1) : '',
      full: () => pieces.join('\n\n'), omitted: !!profile[key],
      toggle: () => { profile[key] = profile[key] ? null : value; } });
  }
  const intro = profile.fiction ? data.fiction.intro : data.intro;
  if (!customStart && intro) {
    const { page, offset } = intro;
    const last = page - Number(!text(page).slice(0, offset).trim() && page > 1);
    boundary('intro', page > 1 ? 'Начало книги' : 'До основного текста', 1, last, intro);
  }
  const end = profile.fiction ? data.fiction.end : data.references;
  if (endsAfter(end, plan.startPage, plan.startOffset)) {
    boundary('references', profile.fiction ? 'После произведения' : 'Список литературы',
      end.page, data.layouts.length, end);
  }
  const categories = profile.fiction ? [['illustrations', 'Подпись к иллюстрации'], ['notes', 'Примечания']]
    : [['tables', 'Таблица'], ['formulas', 'Формула']];
  for (const [key, category] of [...categories, ['footnotes', 'Сноска']]) {
    const ranges = profile[key] ??= {};
    for (const [n, blocks] of Object.entries((profile.fiction ? data.fiction : data)[key] ?? {})) {
      const page = Number(n);
      const start = profile.intro ?? { page: plan.startPage, offset: plan.startOffset };
      for (const [from, to] of blocks) {
        if (endsAfter(start, page, to - 1) || profile.references && !endsAfter(profile.references, page, from)) continue;
        const matches = ([a,b]) => a === from && b === to;
        const example = text(page).slice(from, to);
        const label = key === 'tables' && data.layouts[page - 1].diagramStarts?.includes(from) ? 'Схема' :
          key === 'notes' && /^(?:©|copyright\b)/iu.test(example) ? 'Авторские права' : category;
        rows.push({ label, page, example, omitted: !!ranges[n]?.some(matches),
          toggle() {
            if (ranges[n]?.some(matches)) {
              ranges[n] = ranges[n].filter(pair => !matches(pair));
              if (!ranges[n].length) delete ranges[n];
            } else {
              (ranges[n] ??= []).push([from, to]);
              ranges[n].sort((a,b) => a[0] - b[0]);
            }
          } });
      }
    }
  }
  return rows.sort((a,b) => a.page - b.page);
}

function showReview(rows, refresh, position, initial) {
  const list = get('skips');
  const review = get('review');
  review.hidden = !rows.length;
  get('skip-count').textContent = '· ' + rows.length;
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.page)) groups.set(row.page, []);
    groups.get(row.page).push(row);
  }
  const jump = get('jump-page');
  const current = get('current');
  get('jump').hidden = rows.length < 6;
  jump.hidden = groups.size < 2;
  jump.replaceChildren(new Option('К странице…', ''));
  const targets = new Map();
  function go(page) {
    const target = targets.get(page);
    if (!target) return;
    target.querySelector('button').focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start' });
  }
  jump.onchange = () => { go(Number(jump.value)); jump.value = ''; };
  const page = position?.page;
  const nearby = page && ([...groups.keys()].find(n => n >= page) ?? rows.at(-1)?.page);
  current.hidden = !nearby || initial || groups.size < 2;
  current.textContent = nearby ? pages(nearby) : '';
  if (nearby) current.setAttribute('aria-label', 'К пропускам на стр. ' + nearby);
  current.onclick = () => go(nearby);
  get('to-apply').textContent = initial ? 'К чтению' : 'К применению';
  get('to-apply').onclick = () => get('apply').focus();
  let i = 0;
  list.replaceChildren();
  for (const [page, group] of groups) {
    const section = element('section');
    targets.set(page, section);
    jump.add(new Option(pages(page), String(page)));
    if (group.length > 1) section.append(element('h4', '', pages(page)));
    for (const { label, last, example, ending, full, omitted, toggle } of group) {
      const row = element('div', 'skip-row');
      const head = element('div', 'skip-head');
      const number = label === 'Сноска' && /^\d{1,3}(?=\s)/u.exec(example)?.[0];
      const name = label + (number ? ' ' + number : '');
      const title = pages(page, last) + ' · ' + name;
      const button = element('button', 'text-button', '', { type: 'button', 'data-skip': i++ });
      let skipped = omitted;
      function describe() {
        button.textContent = skipped ? 'Вернуть' : 'Пропустить';
        button.setAttribute('aria-label', button.textContent + ' · ' + title);
      }
      describe();
      button.onclick = () => {
        const y = button.getBoundingClientRect().top;
        const focus = document.activeElement === button;
        toggle();
        skipped = !skipped;
        describe();
        // Only a changed book boundary can reveal or hide other rows.
        refresh(!full);
        const target = button.isConnected ? button :
          [...list.querySelectorAll('button')].find(item => item.getAttribute('aria-label') === button.getAttribute('aria-label'));
        if (target) {
          if (focus) target.focus({ preventScroll: true });
          get('scroll').scrollTop += target.getBoundingClientRect().top - y;
        }
      };
      head.append(element('strong', '', group.length === 1 || last ? title : name), button);
      const sample = example.slice(number ? number.length : 0).trim().replace(/\s+/gu, ' ');
      const long = sample.length > 160 || ending;
      const start = sample.length > 80 ? sample.slice(0, 80).replace(/\s+\S*$/u, '') : sample;
      const tail = (ending || sample).replace(/\s+/gu, ' ');
      const excerpt = long ? start + ' … ' + (tail.length > 80 ? tail.slice(-80).replace(/^\S*\s+/u, '') : tail) : sample;
      row.append(head, element('p', '', excerpt));
      if (long) {
        const details = element('details', 'skip-full');
        const summary = element('summary', '', 'Показать полностью');
        const content = element('p', '', '', { tabindex: 0 });
        details.ontoggle = () => {
          summary.textContent = details.open ? 'Свернуть' : 'Показать полностью';
          content.textContent = details.open ? (full ? full() : example) : '';
        };
        details.append(summary, content);
        row.append(details);
      }
      section.append(row);
    }
    list.append(section);
  }
}

export function missingPages(layouts, plan) {
  const missing = [];
  for (const [i, { text, headers = [] }] of layouts.entries()) {
    if (!includesPage(plan, i + 1)) continue;
    const body = headers.reduceRight((s, [a,b]) => s.slice(0, a) + s.slice(b), text);
    if (!body.trim() || /^\s*\d{1,3}\s*$/u.test(body)) missing.push(i + 1);
  }
  return missing;
}

function showScans(pagesWithoutText, pdf) {
  const select = get('scan-page');
  get('scans').hidden = !pagesWithoutText.length;
  if (!pagesWithoutText.length) return;
  const selected = select.value;
  select.hidden = pagesWithoutText.length === 1;
  select.replaceChildren(...pagesWithoutText.map(n => new Option(pages(n), String(n))));
  if (pagesWithoutText.includes(Number(selected))) select.value = selected;
  get('scan-note').textContent = (pagesWithoutText.length === 1 ? 'На стр. ' + pagesWithoutText[0] + ' нет распознанного текста.' :
    'Страниц без распознанного текста — ' + pagesWithoutText.length + '.') + ' Пропустим при чтении. Возможно, здесь скан или иллюстрация.';
  get('show-page').onclick = async () => {
    const dialog = document.getElementById('original-dialog');
    const status = dialog.querySelector('p');
    const image = document.getElementById('original-image');
    const n = Number(select.value);
    const canvas = element('canvas', '', '', { role: 'img', 'aria-label': 'Оригинал страницы ' + n });
    document.getElementById('original-title').textContent = pages(n);
    image.replaceChildren(canvas);
    status.textContent = 'Открываем страницу…';
    dialog.onclose = () => image.replaceChildren();
    dialog.showModal();
    try {
      await pdf.renderPage(n, canvas);
      if (canvas.isConnected) status.textContent = '';
    } catch {
      if (canvas.isConnected) {
        canvas.remove();
        status.textContent = 'Не удалось показать страницу. Проверьте её в исходном PDF.';
      }
    }
  };
}

export function openScience(pdf, plan, speed, initial = false, position) {
  const dialog = get('dialog');
  const controller = new AbortController();
  const { signal } = controller;
  const actions = dialog.querySelector('.science-actions');
  const editing = document.getElementById('plan-dialog').open;
  const status = get('status');
  const progress = get('progress');
  const options = get('options');
  let settle;
  const closed = new Promise(resolve => { settle = resolve; });
  function complete(result) {
    controller.abort();
    get('excerpt').textContent = '';
    get('skips').replaceChildren();
    get('show-page').onclick = get('current').onclick = get('to-apply').onclick = get('jump-page').onchange = null;
    get('scan-page').replaceChildren();
    settle(result);
  }
  dialog.addEventListener('close', () => {
    if (!dialog.open) complete(null);
  }, { signal });

  function finish(next, previewPage) {
    dialog.close();
    // Commit on this interaction, without waiting for a later dialog close event.
    complete({ plan: next, previewPage });
  }
  get('disable').hidden = !plan.science;
  get('disable').addEventListener('click', () => finish(withoutScience(plan)), { signal });
  get('original').hidden = !initial;
  get('original').addEventListener('click', () => { dialog.close(); complete({ original: true }); }, { signal });
  get('settings').open = get('review').open = false;
  actions.hidden = options.hidden = true;
  dialog.showModal();
  get('scroll').scrollTop = 0;

  async function prepare() {
    get('retry').hidden = true;
    progress.hidden = false;
    progress.max = pdf.count;
    progress.value = 0;
    status.textContent = 'Проверяем страницы на устройстве…';
    const data = cache.get(pdf) ?? await analyzeScience(pdf, signal, page => {
      progress.value = page;
      status.textContent = 'Проверяем PDF · стр. ' + page + ' из ' + pdf.count;
    });
    if (signal.aborted || !dialog.open) return;
    cache.set(pdf, data);
    progress.hidden = true;
    if (!data.original) {
      status.textContent = 'Не нашли текст для чтения. Для скана нужен PDF с распознанным текстом.';
      return;
    }
    const book = plan.mode === 'book';
    let study = scientificPlan(plan, data);
    const literature = fictionPlan(plan, data);
    let next = (plan.science ? plan.science.fiction : book && data.fiction.suggested) ? literature : study;
    const customStart = plan.startPage !== 1 || plan.startOffset !== 0;
    status.textContent = '';
    get('content').textContent = book ? 'Основной текст' : 'Выбранные фрагменты';
    const fiction = get('fiction');
    fiction.parentElement.hidden = !book;
    get('update').hidden = !plan.science || plan.science.fiction != null;
    get('update').addEventListener('click', () => {
      study = scientificPlan(withoutScience(plan), data);
      next = study;
      get('update').hidden = true;
      sync();
    }, { signal });
    function option(key, hint) {
      const field = get(key);
      field.nextElementSibling.textContent = hint;
      field.addEventListener('change', () => {
        const values = key === 'joins' && next.science.fiction ? data.fiction.joins ?? data.joins : data[key];
        next.science[key] = field.checked ? values : null;
      }, { signal });
    }
    option('chapters', format(data.chapterCount));
    option('abstracts', format(count(data.abstracts)));
    option('joins', '');
    function sync() {
      fiction.checked = !!next.science.fiction;
      for (const key of ['headers', 'captions']) get(key).checked = next[key];
      for (const key of ['chapters', 'abstracts', 'joins']) get(key).checked = !!next.science[key];
      get('chapters').parentElement.hidden = next.science.fiction || !book || !data.chapterCount;
      get('abstracts').parentElement.hidden = next.science.fiction || !book || !count(data.abstracts);
      get('brackets').value = next.brackets;
      refresh();
    }
    let firstPage;
    function refresh(keepRows = false) {
      next.brackets = get('brackets').value;
      next.captions = get('captions').checked;
      next.headers = get('headers').checked;
      get('selection').hidden = !book || !next.science.fiction;
      const stats = scienceSummary(data.layouts, next);
      next.science.totals = stats.totals;
      firstPage = stats.firstPage;
      get('summary').textContent = stats.total ?
        pages(firstPage, stats.lastPage) + ' · ' + wordCount(stats.total) + ' · ≈\u00a0' + remainingTime(stats.total, speed).replaceAll(' ', '\u00a0') :
        'Для чтения не осталось слов. Измените настройки.';
      get('excerpt').textContent = stats.excerpt;
      const rows = reviewBlocks(data, next, customStart);
      if (!keepRows) {
        showScans(missingPages(data.layouts, next), pdf);
        showReview(rows, refresh, position, initial);
      }
      const missing = rows.filter(row => row.omitted);
      const labels = [...new Set(missing.filter(row => row.label !== 'Сноска').map(row => ({
        'Начало книги': 'вводных страниц', 'До основного текста': 'вступительных сведений',
        'После произведения': 'материалов после произведения',
        'Подпись к иллюстрации': 'подписей к иллюстрациям',
        'Список литературы': 'списка литературы', 'Таблица': 'таблиц', 'Схема': 'схем',
        'Формула': 'многострочных формул', 'Авторские права': 'сведений об авторских правах', 'Примечания': 'примечаний',
      }[row.label])))];
      if (book && next.science.chapters) {
        const end = labels.indexOf('списка литературы');
        if (end < 0) labels.push('списков литературы между главами');
        else labels[end] = 'списков литературы';
      }
      const notes = rows.filter(row => row.label === 'Сноска');
      get('note').textContent = !book ? 'Сохраним только выбранные вручную фрагменты.' : [
        customStart && 'Сохраним выбранное вами начало на стр. ' + plan.startPage + '.',
        labels.length && 'Без ' + new Intl.ListFormat('ru').format(labels) + '.',
        notes.length && 'Сноски · пропустим ' + notes.filter(row => row.omitted).length + ' из ' + notes.length + '.',
      ].filter(Boolean).join(' ');
      const anchor = get('anchor');
      anchor.textContent = '';
      if (position && Number.isSafeInteger(position.offset) && stats.total) {
        const offsets = [], continuations = new Map();
        const layout = pageLayout(data.layouts, position.page);
        preparedText(layout, position.page, next, offsets, continuations);
        if (joinedAnchor(layout, position.page, next, position) !== position) {
          anchor.textContent = 'Продолжим с целого слова на предыдущей странице.';
        } else if (!offsets.includes(position.offset) && !continuations.has(position.offset)) {
          anchor.textContent = stats.lastPage > position.page || offsets.some(n => n > position.offset)
            ? 'Закладка попала в пропуск. Продолжим со следующего доступного слова.'
            : 'После закладки текста не осталось. При применении вернёмся в начало подборки.';
        }
      }
      get('apply').textContent = initial && firstPage ? 'Читать со стр. ' + firstPage : editing ? 'Готово' : 'Применить';
      get('preview').disabled = get('apply').disabled = !stats.total;
      get('hint').textContent = {
        sources: 'Ссылки [12], (Иванов, 2020) и (рис. 1) пропустим. Сокращения (СОС) и значения (10 мг/кг) оставим.',
        all: 'Пропустим всё в круглых скобках, включая данные и пояснения, а также ссылки в квадратных скобках.',
        keep: 'Сохраним ссылки на источники и пояснения в скобках.',
      }[next.brackets];
    }
    get('settings').addEventListener('change', event => {
      if (event.target !== fiction) return refresh();
      next = fiction.checked ? literature : study;
      sync();
    }, { signal });
    get('preview').addEventListener('click', () => finish(next, firstPage), { signal });
    get('apply').addEventListener('click', () => finish(next), { signal });
    sync();
    options.hidden = actions.hidden = false;
  }
  function run() {
    prepare().catch(() => {
      if (signal.aborted) return;
      progress.hidden = true;
      status.textContent = 'Не удалось подготовить PDF. Попробуйте ещё раз или выберите фрагменты вручную.';
      get('retry').hidden = false;
    });
  }
  get('retry').addEventListener('click', run, { signal });
  run();
  return closed;
}
