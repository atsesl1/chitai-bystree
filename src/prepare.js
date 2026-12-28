import { element } from './dom.js';
import { remainingTime } from './player.js';
import { introEnd, mergeRanges, newPlan, plannedSource, preparedRanges, preparedText } from './reading-plan.js';
import { endsAfter } from './science.js';
import { openScience, updateScienceTotals } from './science-ui.js';
import { wordsFrom } from './text.js';

// PDF lines often wrap in mid-sentence. Keep the original offsets for precise edits.
export function paragraphRanges(text) {
  const ranges = [];
  let previous = '';
  for (const { index, 0: line } of text.matchAll(/[^\n]+/gu)) {
    const last = ranges.at(-1);
    const heading = /^(?:введение|introduction|\d+|рис\.\s*\d.*)$/iu.test(line);
    if (!last || index > last[1] + 1 || heading || /^\d+$/.test(previous) ||
      (/^[«“\p{Lu}\d]/u.test(line) && (/[.!?…»]$/u.test(previous) || previous.length < 36))) {
      ranges.push([index, index + line.length]);
    } else last[1] = index + line.length;
    previous = line;
  }
  return ranges;
}

export function changeRange(map, page, [start, end], add) {
  const current = map[page] ?? [];
  const ranges = add ? mergeRanges([...current, [start, end]]) : current.flatMap(([a, b]) =>
    [[a, Math.min(start, b)], [Math.max(a, end), b]].filter(([from, to]) => from < to));
  if (ranges.length) map[page] = ranges;
  else delete map[page];
}

export function createPreparation(apply, speed = () => 250, position = () => null) {
  const get = key => document.getElementById('plan-' + key);
  const dialog = get('dialog');
  const text = get('text');
  const paragraphs = get('paragraphs');
  const message = get('message');
  let pdf;
  let saved = newPlan();
  let draft;
  let page;
  let layout;
  let request = 0;
  let search;
  let estimate;
  let selection = [0, 0];
  let blocks = [];
  let history = [];
  let restart = false;
  let view;

  function readingSource() {
    return pdf ? plannedSource(pdf, saved) : null;
  }

  function buildParagraphs() {
    blocks = paragraphRanges(layout.text);
    paragraphs.replaceChildren(...blocks.map(range => {
      const row = element('label');
      const check = element('input', '', '', { type: 'checkbox' });
      row.append(check, element('span'));
      check.onchange = () => edit(() => {
        const fragments = draft.mode === 'fragments';
        changeRange(fragments ? draft.include : draft.omit, page, range, fragments === check.checked);
      });
      return row;
    }));
  }

  function markParagraphs() {
    const fragments = draft.mode === 'fragments';
    const visible = preparedRanges(layout, page, draft);
    const allowed = preparedRanges(layout, page, {
      ...draft, mode: 'book', omit: {},
      ...(fragments ? { startPage: 1, startOffset: 0,
        science: draft.science && { ...draft.science, intro: null, references: null, abstracts: null,
          chapters: null, theory: null, tables: null, footnotes: null } } : {}),
    });
    blocks.forEach(([start, end], i) => {
      const [check, body] = paragraphs.children[i].children;
      const overlaps = ([from, to]) => from < end && to > start;
      const kept = visible.filter(overlaps);
      check.disabled = !allowed.some(overlaps);
      check.checked = Boolean(kept.length);
      check.indeterminate = check.checked && !(kept.length === 1 && kept[0][0] <= start && kept[0][1] >= end);
      body.replaceChildren();
      let cursor = start;
      for (const [from, to] of kept) {
        if (from > cursor) body.append(element('del', '', layout.text.slice(cursor, from)));
        cursor = Math.min(end, to);
        body.append(layout.text.slice(Math.max(start, from), cursor));
      }
      if (cursor < end) body.append(element('del', '', layout.text.slice(cursor, end)));
    });
  }

  async function estimateSelection(selected) {
    const source = plannedSource(pdf, structuredClone(draft));
    estimate = source;
    get('note').textContent = 'Считаем время чтения…';
    get('apply').disabled = true;
    try {
      const { total } = await source.getWords(source.firstPage);
      if (estimate !== source) return;
      get('note').textContent = total
        ? `Фрагментов — ${selected} · Всего ≈ ${remainingTime(total, speed())}`
        : 'В подборке нет слов. Измените выделение или фильтры.';
      get('apply').disabled = !total;
    } catch {
      if (estimate === source) get('note').textContent = 'Не удалось прочитать подборку. Проверьте выбранные страницы.';
    }
  }

  function render() {
    estimate = null;
    const fragments = draft.mode === 'fragments';
    const hasSelection = layout && selection[1] > selection[0];
    get('mode').value = draft.mode;
    get('brackets').value = draft.brackets;
    get('captions').checked = draft.captions;
    get('headers').checked = !!draft.headers;
    get('science').hidden = !!draft.science;
    get('profile').hidden = !draft.science;
    get('intro').hidden = fragments || !!draft.science;
    get('intro').disabled = !layout;
    get('start').hidden = fragments;
    get('add').hidden = !fragments;
    get('omit').hidden = fragments;
    for (const action of ['start', 'add', 'omit']) get(action).disabled = !hasSelection;
    get('prev').disabled = page <= 1;
    get('next').disabled = page >= pdf.count;
    get('undo').disabled = !history.length;
    get('reset').disabled = JSON.stringify(draft) === JSON.stringify(newPlan());
    const selected = Object.values(draft.include).reduce((n, ranges) => n + ranges.length, 0);
    get('apply').disabled = !layout || (fragments && !selected);
    for (const mode of ['blocks', 'exact', 'preview']) get(mode).setAttribute('aria-pressed', String(mode === view));
    paragraphs.hidden = view !== 'blocks';
    get('selection').hidden = view !== 'exact' || !layout?.text;
    get('result').hidden = view !== 'preview' || !layout?.text;
    get('hint').textContent = !layout ? '' : !layout.text ? 'На этой странице нет текста. Выберите другую страницу.' :
      view === 'preview' ? 'Текст страницы с учётом выбранных фрагментов и фильтров.' :
      view === 'exact' ? fragments ? 'Выделите отрывок и добавьте его.' : 'Выделите первое слово или отрывок для пропуска.' :
      fragments ? 'Отметьте абзацы для чтения на одной или нескольких страницах.' :
      'Нажмите на абзац, чтобы пропустить его или вернуть.';
    if (!layout) return;
    if (view === 'blocks') markParagraphs();
    const result = preparedText(layout, page, draft);
    get('result').textContent = result || 'На этой странице ничего не выбрано для чтения.';
    if (fragments) {
      if (selected) void estimateSelection(selected);
      else get('note').textContent = 'Выберите хотя бы один фрагмент.';
    } else {
      const start = `Начало на стр. ${plannedSource(pdf, draft).firstPage}`;
      const duration = remainingTime(wordsFrom(result).length, speed());
      get('note').textContent = result ? `${start} · Стр. ${page} ≈ ${duration}` : start;
    }
  }

  function stopSearch() {
    search = null;
    get('intro').textContent = 'Начать после введения';
    message.textContent = '';
  }

  async function showPage(number) {
    stopSearch();
    const current = ++request;
    page = Math.min(pdf.count, Math.max(1, Math.trunc(number) || page || 1));
    get('page').value = page;
    layout = null;
    selection = [0, 0];
    paragraphs.replaceChildren();
    text.value = '';
    get('scroll').scrollTop = 0;
    get('note').textContent = 'Читаем страницу…';
    get('result').textContent = '';
    render();
    try {
      const loaded = await pdf.getLayout(page, true);
      if (current !== request) return;
      layout = loaded;
      text.value = layout.text;
      text.scrollTop = 0;
      buildParagraphs();
      render();
    } catch {
      if (current === request) get('note').textContent = 'Не удалось открыть страницу. Выберите другую или откройте PDF заново.';
    }
  }

  function edit(change, fromStart = false) {
    stopSearch();
    history.push({ plan: structuredClone(draft), restart });
    change();
    if (draft.science) delete draft.science.totals;
    restart ||= fromStart;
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
      changeRange(draft[key], page, selection, true);
    }));
  }
  for (const mode of ['blocks', 'exact', 'preview']) {
    get(mode).onclick = () => { view = mode; render(); };
  }
  get('filters').onclick = () => {
    get('options').hidden = !get('options').hidden;
    get('filters').setAttribute('aria-expanded', String(!get('options').hidden));
  };
  function chooseStart(number, offset) {
    draft.startPage = number;
    draft.startOffset = offset;
    if (draft.science) {
      if (draft.science.theory && !draft.science.theory[number]?.some(([a,b]) => a <= offset && offset < b)) {
        draft.science.theory = null;
        message.textContent = 'Начало вне теории. Переключились на основной текст с выбранного слова.';
      }
      draft.science.intro = null;
      if (!endsAfter(draft.science.references, number, offset)) draft.science.references = null;
    }
  }
  get('start').onclick = () => edit(() => chooseStart(page, selection[0]), true);
  get('intro').onclick = async () => {
    if (search) return stopSearch();
    const current = search = Symbol();
    get('intro').textContent = 'Остановить поиск';
    try {
      for (let n = 1; n <= pdf.count; n++) {
        message.textContent = `Ищем введение на стр. ${n} из ${pdf.count}…`;
        const { text } = await pdf.getLayout(n);
        if (current !== search || !dialog.open) return;
        const offset = introEnd(text);
        if (offset < 0) continue;
        edit(() => chooseStart(n, offset), true);
        view = 'blocks';
        await showPage(n);
        if (layout && page === n && draft.startPage === n) {
          const first = paragraphs.querySelector('input:checked');
          first?.scrollIntoView({ block: 'center' });
        }
        return;
      }
      stopSearch();
      message.textContent = 'Заголовок «Введение» не найден. Укажите начало во вкладке «Выделение».';
    } catch {
      if (current !== search) return;
      stopSearch();
      message.textContent = 'Поиск прервался. Укажите начало во вкладке «Выделение».';
    }
  };
  get('mode').onchange = event => edit(() => { draft.mode = event.target.value; });
  get('brackets').onchange = event => edit(() => { draft.brackets = event.target.value; });
  for (const key of ['captions', 'headers']) {
    get(key).onchange = event => edit(() => { draft[key] = event.target.checked; });
  }
  get('prev').onclick = () => showPage(page - 1);
  get('next').onclick = () => showPage(page + 1);
  get('page').onchange = event => showPage(Number(event.target.value));
  get('page').onkeydown = event => { if (event.key === 'Enter') event.target.blur(); };
  get('undo').onclick = () => {
    stopSearch();
    ({ plan: draft, restart } = history.pop());
    render();
  };
  get('reset').onclick = () => edit(() => { draft = newPlan(); }, true);
  function commit(autoplay = false) {
    updateScienceTotals(pdf, draft);
    if (draft.science?.totals?.at(-1) === 0) {
      message.textContent = 'Для чтения не осталось слов. Измените выделение или фильтры.';
      get('scroll').scrollTop = 0;
      return;
    }
    if (dialog.open) dialog.close();
    if (!restart && JSON.stringify(saved) === JSON.stringify(draft)) return;
    restart ||= saved.mode !== draft.mode;
    saved = draft;
    apply(readingSource(), saved, restart, autoplay);
    return true;
  }
  get('apply').onclick = async () => {
    updateScienceTotals(pdf, draft);
    // After reopening a book, the analysis cache is empty. Check the edited
    // selection before writing a plan that could leave the reader without words.
    if (draft.mode === 'book' && !draft.science?.totals) {
      const candidate = plannedSource(pdf, structuredClone(draft));
      estimate = candidate;
      get('apply').disabled = true;
      message.textContent = 'Проверяем выбор…';
      try {
        let found = false;
        for (let n = candidate.firstPage; n <= candidate.lastPage; n++) {
          if (!candidate.includesPage(n)) continue;
          const content = await candidate.getPage(n);
          if (estimate !== candidate || !dialog.open) return;
          if (/[\p{L}\p{N}]/u.test(content)) { found = true; break; }
        }
        if (!found) {
          message.textContent = 'Для чтения не осталось слов. Измените выделение или фильтры.';
          return;
        }
        message.textContent = '';
      } catch {
        if (estimate === candidate) message.textContent = 'Не удалось проверить выбор. Попробуйте ещё раз.';
        return;
      } finally {
        if (estimate === candidate) get('apply').disabled = false;
      }
    }
    commit();
  };
  async function configureScience(initial = false) {
    stopSearch();
    const source = pdf;
    const result = await openScience(source, draft, speed(), initial, position());
    if (!result || source !== pdf) return;
    history.push({ plan: structuredClone(draft), restart });
    draft = result.plan;
    if (!result.previewPage && !dialog.open) return commit(initial);
    view = 'preview';
    get('options').hidden = true;
    get('filters').setAttribute('aria-expanded', 'false');
    if (!dialog.open) dialog.showModal();
    await showPage(result.previewPage ?? page);
  }
  get('profile').onclick = get('science').onclick = () => configureScience();
  dialog.addEventListener('close', () => {
    if (!dialog.open) { request++; estimate = null; stopSearch(); }
  });

  return {
    setPdf(source, plan = newPlan()) {
      request++;
      estimate = null;
      stopSearch();
      document.getElementById('science-dialog').close();
      if (dialog.open) dialog.close();
      pdf = source;
      saved = plan;
      draft = null;
      history = [];
      layout = null;
      text.value = '';
      paragraphs.replaceChildren();
      get('result').textContent = '';
      return readingSource();
    },
    open(currentPage, scientific = false, initial = false) {
      if (!pdf) return;
      draft = structuredClone(saved);
      history = [];
      restart = false;
      view = 'blocks';
      get('count').textContent = '/ ' + pdf.count;
      get('page').max = pdf.count;
      get('options').hidden = true;
      get('filters').setAttribute('aria-expanded', 'false');
      if (scientific) return configureScience(initial);
      dialog.showModal();
      void showPage(currentPage);
    },
  };
}
