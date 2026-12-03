import { introEnd, mergeRanges, newPlan, plannedSource, preparedText } from './reading-plan.js';

export function createPreparation(apply) {
  const get = key => document.getElementById('plan-' + key);
  const dialog = get('dialog');
  const text = get('text');
  let pdf;
  let saved = newPlan();
  let draft;
  let page;
  let layout;
  let request = 0;
  let selection = [0, 0];
  let history = [];

  function readingSource() {
    return JSON.stringify(saved) === JSON.stringify(newPlan()) ? pdf : plannedSource(pdf, saved);
  }

  function render() {
    const fragments = draft.mode === 'fragments';
    const hasSelection = layout && selection[1] > selection[0];
    get('mode').value = draft.mode;
    get('brackets').value = draft.brackets;
    get('captions').checked = draft.captions;
    get('intro').hidden = fragments || !layout || introEnd(layout.text) < 0;
    get('start').hidden = fragments;
    get('add').hidden = !fragments;
    get('omit').hidden = fragments;
    for (const action of ['start', 'add', 'omit']) get(action).disabled = !hasSelection;
    get('prev').disabled = page <= 1;
    get('next').disabled = page >= pdf.count;
    get('undo').hidden = !history.length;
    get('reset').hidden = JSON.stringify(draft) === JSON.stringify(newPlan());
    const selected = Object.values(draft.include).reduce((n, ranges) => n + ranges.length, 0);
    get('apply').disabled = !layout || (fragments && !selected);
    get('hint').textContent = fragments
      ? 'Выделите отрывок и добавьте его. Можно выбрать несколько страниц.'
      : 'Выделите слово для начала чтения или отрывок для пропуска.';
    if (layout) {
      get('result').textContent = preparedText(layout, page, draft) || 'На этой странице ничего не выбрано для чтения.';
      const omitted = Object.values(draft.omit).reduce((n, ranges) => n + ranges.length, 0);
      const firstWords = page === draft.startPage && draft.startOffset
        ? layout.text.slice(draft.startOffset).trim().split(/\s+/u).slice(0, 4).join(' ') : '';
      const start = firstWords ? ' с «' + firstWords + '…»' : '';
      get('note').textContent = fragments ? 'Добавлено фрагментов: ' + selected :
        'Начало на стр. ' + draft.startPage + start + '.' + (omitted ? ' Пропусков вручную: ' + omitted + '.' : '');
    }
  }

  async function showPage(number) {
    const current = ++request;
    page = Math.min(pdf.count, Math.max(1, Math.trunc(number) || page || 1));
    get('page').value = page;
    layout = null;
    selection = [0, 0];
    text.value = '';
    get('note').textContent = 'Читаем страницу…';
    get('result').textContent = '';
    render();
    try {
      const loaded = await pdf.getLayout(page);
      if (current !== request) return;
      layout = loaded;
      text.value = layout.text;
      text.scrollTop = 0;
      text.placeholder = layout.text ? '' : 'На этой странице нет текстового слоя.';
      render();
    } catch {
      if (current === request) get('note').textContent = 'Не удалось открыть страницу. Выберите другую или откройте PDF заново.';
    }
  }

  function edit(change) {
    history.push(structuredClone(draft));
    change();
    render();
  }

  function rememberSelection() {
    if (!dialog.open || document.activeElement !== text) return;
    selection = [text.selectionStart, text.selectionEnd];
    const disabled = selection[0] === selection[1] || !layout;
    for (const action of ['start', 'add', 'omit']) get(action).disabled = disabled;
  }
  for (const event of ['select', 'keyup', 'pointerup', 'selectionchange']) text.addEventListener(event, rememberSelection);
  document.addEventListener('selectionchange', rememberSelection);
  for (const [id, key] of [['add', 'include'], ['omit', 'omit']]) {
    get(id).addEventListener('click', () => edit(() => {
      draft[key][page] = mergeRanges([...(draft[key][page] ?? []), selection]);
    }));
  }
  for (const id of ['start', 'intro']) {
    get(id).addEventListener('click', () => edit(() => {
      draft.startPage = page;
      draft.startOffset = id === 'intro' ? introEnd(layout.text) : selection[0];
    }));
  }
  get('mode').onchange = event => edit(() => { draft.mode = event.target.value; });
  get('brackets').onchange = event => edit(() => { draft.brackets = event.target.value; });
  get('captions').onchange = event => edit(() => { draft.captions = event.target.checked; });
  get('prev').onclick = () => showPage(page - 1);
  get('next').onclick = () => showPage(page + 1);
  get('page').onchange = event => showPage(Number(event.target.value));
  get('page').onkeydown = event => { if (event.key === 'Enter') event.target.blur(); };
  get('undo').onclick = () => { draft = history.pop(); render(); };
  get('reset').onclick = () => edit(() => { draft = newPlan(); });
  get('apply').onclick = () => {
    dialog.close();
    if (JSON.stringify(saved) === JSON.stringify(draft)) return;
    saved = draft;
    apply(readingSource(), saved);
  };
  dialog.addEventListener('close', () => { if (!dialog.open) request++; });

  return {
    setPdf(source, plan = newPlan()) {
      request++;
      if (dialog.open) dialog.close();
      pdf = source;
      saved = plan;
      draft = null;
      history = [];
      layout = null;
      text.value = '';
      get('result').textContent = '';
      return readingSource();
    },
    open(currentPage) {
      if (!pdf) return;
      draft = structuredClone(saved);
      history = [];
      get('count').textContent = '/ ' + pdf.count;
      get('page').max = pdf.count;
      get('preview').open = false;
      dialog.showModal();
      void showPage(currentPage);
    },
  };
}
