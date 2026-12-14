import { analyzeScience, endsAfter, scienceSummary, scientificPlan, withoutScience } from './science.js';
import { remainingTime } from './player.js';

const cache = new WeakMap();
const format = number => number.toLocaleString('ru-RU');
const count = ranges => Object.values(ranges).reduce((sum, list) => sum + list.length, 0);

// A manual edit can change the number of words. Reuse an existing analysis without forcing a new scan.
export function updateScienceTotals(pdf, plan) {
  const data = cache.get(pdf);
  if (data && plan.science && !plan.science.totals) {
    plan.science.totals = scienceSummary(data.layouts, plan).totals;
  }
}

export function openScience(pdf, plan, speed) {
  const get = key => document.getElementById('science-' + key);
  const dialog = get('dialog');
  const controller = new AbortController();
  const { signal } = controller;
  const actions = dialog.querySelector('.science-actions');
  get('apply').textContent = document.getElementById('plan-dialog').open ? 'Готово' : 'Применить';
  const status = get('status');
  const progress = get('progress');
  const options = get('options');
  const pageInfo = page => 'Стр. ' + page;
  let result = null;
  const closed = new Promise(resolve => dialog.addEventListener('close', () => {
    controller.abort();
    get('excerpt').textContent = '';
    resolve(result);
  }, { once: true }));

  function finish(next, previewPage) {
    result = { plan: next, previewPage };
    dialog.close();
  }
  get('disable').hidden = !plan.science;
  get('disable').addEventListener('click', () => finish(withoutScience(plan)), { signal });
  actions.hidden = options.hidden = true;
  progress.hidden = false;
  progress.max = pdf.count;
  progress.value = 0;
  status.textContent = 'Анализируем PDF на этом устройстве…';
  dialog.showModal();
  get('scroll').scrollTop = 0;

  async function prepare() {
    const data = cache.get(pdf) ?? await analyzeScience(pdf, signal, page => {
      progress.value = page;
      status.textContent = 'Анализируем на устройстве · стр. ' + page + ' из ' + pdf.count;
    });
    if (signal.aborted || !dialog.open) return;
    cache.set(pdf, data);
    progress.hidden = true;
    if (!data.original) {
      status.textContent = 'В PDF нет текста для чтения. Для скана нужен файл с распознанным текстом.';
      return;
    }
    const next = scientificPlan(plan, data);
    const book = plan.mode === 'book';
    const note = get('note');
    const customStart = plan.startPage !== 1 || plan.startOffset !== 0;
    const canEnd = endsAfter(data.references, plan.startPage, plan.startOffset);
    status.textContent = '';
    note.textContent = !book ? 'Сохраним только выбранные вручную фрагменты.' :
      customStart ? 'Сохраним выбранное вами начало на стр. ' + plan.startPage + '.' :
      !data.intro && !canEnd ? 'Границы не найдены. Сохраним ваш выбор страниц.' :
      data.referenceCount > 1 && canEnd ? 'Можно остановиться перед последним из ' + data.referenceCount + ' списков литературы.' : '';

    function option(key, visible, hint) {
      const field = get(key);
      field.parentElement.hidden = !visible;
      field.checked = !!next.science[key];
      field.nextElementSibling.textContent = hint;
      field.addEventListener('change', () => {
        next.science[key] = field.checked ? data[key] : null;
      }, { signal });
    }
    option('intro', book && data.intro && !customStart, pageInfo(data.intro?.page));
    option('references', book && canEnd, pageInfo(data.references?.page));
    option('chapters', book && data.chapterCount, format(data.chapterCount));
    option('abstracts', book && count(data.abstracts), format(count(data.abstracts)));
    option('joins', count(data.joins), format(count(data.joins)));
    for (const key of ['headers', 'captions']) get(key).checked = next[key];
    get('brackets').value = next.brackets;
    let firstPage;
    function refresh() {
      next.brackets = get('brackets').value;
      next.captions = get('captions').checked;
      next.headers = get('headers').checked;
      const stats = scienceSummary(data.layouts, next);
      next.science.totals = stats.totals;
      firstPage = stats.firstPage;
      get('summary').textContent = stats.total ?
        format(stats.total) + ' из ' + format(data.original) + ' слов · ≈ ' + remainingTime(stats.total, speed) :
        'Для чтения не осталось слов. Измените настройки.';
      get('excerpt').textContent = stats.excerpt;
      get('preview').disabled = get('apply').disabled = !stats.total;
      get('hint').textContent = {
        sources: 'Ссылки [12] и (Иванов, 2020) пропустим. Сокращения (СОС) и значения (10 мг/кг) оставим.',
        all: 'Пропустим всё в круглых скобках, включая данные и пояснения, а также ссылки в квадратных скобках.',
        keep: 'Сохраним ссылки на источники и пояснения в скобках.',
      }[next.brackets];
    }
    options.addEventListener('change', refresh, { signal });
    get('preview').addEventListener('click', () => finish(next, firstPage), { signal });
    get('apply').addEventListener('click', () => finish(next), { signal });
    refresh();
    options.hidden = actions.hidden = false;
  }

  prepare().catch(() => {
    if (signal.aborted) return;
    progress.hidden = true;
    status.textContent = 'Не удалось подготовить PDF. Ваш выбор сохранён. Закройте окно и попробуйте выбрать фрагменты вручную.';
  });
  return closed;
}
