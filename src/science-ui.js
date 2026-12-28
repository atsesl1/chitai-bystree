import { analyzeScience, endsAfter, fictionPlan, scienceSummary, scientificPlan, withoutScience } from './science.js';
import { preparedText } from './reading-plan.js';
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
function reviewBlocks(data, plan, customStart, canEnd) {
  const profile = plan.science;
  const rows = [];
  if (plan.mode !== 'book') return rows;
  const text = n => data.layouts[n - 1].text;
  function boundary(key, label, page, last, example, value = data[key]) {
    rows.push({ label, page, last, example, omitted: !!profile[key],
      toggle: () => { profile[key] = profile[key] ? null : value; } });
  }
  const intro = profile.fiction ? data.fiction.intro : data.intro;
  if (!profile.theory && !customStart && intro) {
    const { page, offset } = intro;
    const last = page - Number(!text(page).slice(0, offset).trim().replace(/^(?:введение|introduction)$/iu, '') && page > 1);
    boundary('intro', page > 1 ? 'Начало книги' : 'До основного текста', 1, last,
      page === 1 ? text(1).slice(0, offset) : text(1), intro);
  }
  if (profile.fiction) return rows;
  for (const [key, category] of [['tables', 'Таблица'], ['footnotes', 'Сноска']]) {
    const ranges = profile[key];
    for (const [n, blocks] of Object.entries(data[key])) {
      const page = Number(n);
      const start = profile.intro ?? { page: plan.startPage, offset: plan.startOffset };
      for (const [from, to] of blocks) {
        if (endsAfter(start, page, to - 1) || profile.references && !endsAfter(profile.references, page, from)) continue;
        if (profile.theory && !profile.theory[n]?.some(([a,b]) => a < to && b > from)) continue;
        const matches = ([a,b]) => a === from && b === to;
        const label = key === 'tables' && data.layouts[page - 1].diagramStarts?.includes(from) ? 'Схема' : category;
        rows.push({ label, page, example: text(page).slice(from, to), omitted: !!ranges[n]?.some(matches),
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
  if (!profile.theory && canEnd) {
    const {page, offset} = data.references;
    boundary('references', 'Список литературы', page, data.layouts.length, text(page).slice(offset));
  }
  return rows.sort((a,b) => a.page - b.page);
}

function showReview(rows, refresh) {
  const list = get('skips');
  const review = get('review');
  review.hidden = !rows.length;
  const active = document.activeElement?.dataset.skip;
  list.replaceChildren(...rows.map(({ label, page, last, example, omitted, toggle }, i) => {
    const row = element('div');
    const head = element('div', 'skip-head');
    const title = pages(page, last) + ' · ' + label;
    const action = omitted ? 'Вернуть' : 'Пропустить';
    const button = element('button', 'text-button', action, {
      type: 'button', 'aria-label': action + ' · ' + title, 'data-skip': i,
    });
    button.onclick = () => { toggle(); refresh(); };
    head.append(element('strong', '', title), button);
    const sample = example.trim().replace(/\s+/gu, ' ');
    row.append(head, element('p', '', sample.length > 100 ? sample.slice(0, 99).trimEnd() + '…' : sample));
    return row;
  }));
  if (active !== undefined) list.children[active]?.querySelector('button').focus({ preventScroll: true });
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
  get('original').addEventListener('click', () => dialog.close(), { signal });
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
    const canEnd = endsAfter(data.references, plan.startPage, plan.startOffset);
    status.textContent = '';
    get('mode').hidden = !book;
    const theory = study.science.theory ?? data.theory;
    get('theory').hidden = !theory;
    get('update').hidden = !plan.science || plan.science.fiction != null;
    get('update').addEventListener('click', () => {
      study = scientificPlan(withoutScience(plan), data);
      if (next.science.theory) study.science.theory = data.theory;
      next = study;
      get('update').hidden = true;
      sync();
    }, { signal });
    for (const id of ['body', 'theory', 'fiction']) {
      get(id).addEventListener('click', () => {
        next = id === 'fiction' ? literature : study;
        next.science.theory = id === 'theory' ? theory : null;
        sync();
      }, { signal });
    }
    function option(key, hint) {
      const field = get(key);
      field.nextElementSibling.textContent = hint;
      field.addEventListener('change', () => {
        next.science[key] = field.checked ? data[key] : null;
      }, { signal });
    }
    option('chapters', format(data.chapterCount));
    option('abstracts', format(count(data.abstracts)));
    option('joins', format(count(data.joins)));
    get('joins').parentElement.hidden = !count(data.joins);
    function sync() {
      for (const key of ['headers', 'captions']) get(key).checked = next[key];
      for (const key of ['chapters', 'abstracts', 'joins']) get(key).checked = !!next.science[key];
      get('chapters').parentElement.hidden = next.science.fiction || !book || !data.chapterCount;
      get('abstracts').parentElement.hidden = next.science.fiction || !book || !count(data.abstracts);
      get('brackets').value = next.brackets;
      refresh();
    }
    let firstPage;
    function refresh() {
      next.brackets = get('brackets').value;
      next.captions = get('captions').checked;
      next.headers = get('headers').checked;
      const selected = book && !!next.science.theory;
      const fiction = !!next.science.fiction;
      get('selection').hidden = !selected && !fiction;
      get('selection').textContent = fiction
        ? 'Сохраняем эпиграфы, диалоги, письма и стихотворные строки.'
        : 'Оставили названия работ и теорию. Задания и контрольные вопросы пропустили.';
      get('theory').setAttribute('aria-pressed', String(selected));
      get('body').setAttribute('aria-pressed', String(!selected && !fiction));
      get('fiction').setAttribute('aria-pressed', String(fiction));
      const stats = scienceSummary(data.layouts, next);
      next.science.totals = stats.totals;
      firstPage = stats.firstPage;
      get('summary').textContent = stats.total ?
        pages(firstPage, stats.lastPage) + ' · ' + wordCount(stats.total) + ' · ≈\u00a0' + remainingTime(stats.total, speed).replaceAll(' ', '\u00a0') :
        'Для чтения не осталось слов. Измените настройки.';
      get('excerpt').textContent = stats.excerpt;
      const rows = reviewBlocks(data, next, customStart, canEnd);
      showReview(rows, refresh);
      const missing = rows.filter(row => row.omitted);
      const labels = [...new Set(missing.map(row => ({
        'Начало книги': 'вводных страниц', 'До основного текста': 'вступительных сведений',
        'Список литературы': 'списка литературы', 'Таблица': 'таблиц', 'Схема': 'схем', 'Сноска': 'сносок',
      }[row.label])))];
      if (book && next.science.chapters) {
        const end = labels.indexOf('списка литературы');
        if (end < 0) labels.push('списков литературы между главами');
        else labels[end] = 'списков литературы';
      }
      get('note').textContent = !book ? 'Сохраним только выбранные вручную фрагменты.' :
        customStart ? 'Сохраним выбранное вами начало на стр. ' + plan.startPage + '.' :
        labels.length ? 'Без ' + new Intl.ListFormat('ru').format(labels) + '.' : '';
      const anchor = get('anchor');
      anchor.textContent = '';
      if (position && Number.isSafeInteger(position.offset) && stats.total) {
        const offsets = [], continuations = new Map();
        preparedText(data.layouts[position.page - 1], position.page, next, offsets, continuations);
        if (!offsets.includes(position.offset) && !continuations.has(position.offset)) {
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
    options.addEventListener('change', refresh, { signal });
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
