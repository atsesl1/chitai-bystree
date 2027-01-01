// Only resolve internal PDF destinations. An outline may also contain external URLs or broken links.
export async function outlineEntries(doc, isCurrent = () => true) {
  const entries = [];
  async function visit(items, level) {
    for (const item of items ?? []) {
      if (!isCurrent()) return;
      const title = typeof item?.title === 'string' && item.title.trim().replace(/\s+/gu, ' ');
      let linked = false;
      if (title && item.dest) {
        try {
          const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest;
          if (!isCurrent()) return;
          if (Array.isArray(dest) && dest[0] != null) {
            const index = Number.isInteger(dest[0]) ? dest[0] : await doc.getPageIndex(dest[0]);
            if (Number.isInteger(index) && index >= 0 && index < doc.numPages) {
              entries.push({ title, page: index + 1, level });
              linked = true;
            }
          }
        } catch { /* Keep the remaining links, including this item's children. */ }
      }
      if (item?.items?.length) await visit(item.items, level + Number(linked));
    }
  }
  try { await visit(await doc.getOutline(), 0); } catch {}
  return isCurrent() ? entries : [];
}

const contents = /^(?:оглавление|содержание|(?:table of )?contents)[:.]?$/iu;
const leader = /(?:\. *\.\s*\.|[…⋯])[\s.…⋯]*\d{1,5}$/u;
const section = /^(?:предисловие|пролог|эпилог|послесловие|введение|обзор литературы|(?:объекты|материалы)(?: и методы)?(?: исследования| исследований)?|методы(?: исследования| исследований)?|результаты(?: исследования| исследований)?(?: и (?:их )?обсуждение)?|обсуждение|выводы|заключение|список (?:использованной )?литературы|библиография|приложение(?: [А-Я\d])?|prologue|epilogue|preface|introduction|(?:materials and )?methods|results(?: and discussion)?|discussion|conclusions?|references)[:.]?$/iu;
const chapter = /^(?:глава|часть|раздел|книга|chapter|part|book)\s+(?:\d+|[IVXLCDM]+|первая|вторая|третья|четв[её]ртая|пятая|шестая|седьмая|восьмая|девятая|десятая|[а-яё]+надцатая|двадцатая|последняя)(?:$|[.: —–])/iu;
const numbered = /^(\d{1,2}(?:\.\d{1,2})*)\.?\s+(?=[«“\p{Lu}])/u;
const key = s => s.toLowerCase().replaceAll('ё', 'е').replace(/[^\p{L}\d]/gu, '');
const depth = title => (numbered.exec(title)?.[1].split('.').length ?? 1) - 1;

function lines(layout) {
  const rows = [];
  for (const match of layout.text.matchAll(/\S[^\r\n]*/gu)) {
    const title = match[0].trimEnd().replace(/\s+/gu, ' ');
    const offset = match.index;
    const header = layout.headers?.some(([a, b]) => a <= offset && offset < b);
    if ([layout.tables, layout.footnotes, layout.captions].some(ranges =>
      ranges?.some(([a, b]) => a <= offset && offset < b))) continue;
    rows.push({ title, offset, header });
  }
  return rows;
}

// Printed page numbers may start after the cover. Match the actual title in the body instead.
function printedTitles(rows, titles) {
  const heading = rows.findIndex(row => contents.test(row.title));
  if (heading < 0 && rows.filter(row => leader.test(row.title)).length < 2) return -1;
  let parts = [];
  let end = heading;
  for (let i = heading + 1; i < rows.length; i++) {
    const { title, header } = rows[i];
    if (header || /^\d+$/u.test(title)) continue;
    const simple = heading >= 0 && !/^(?:глава|часть|chapter|part|книга) \d+$/iu.test(title);
    const tail = leader.exec(title) ?? (simple && /\s+\d{1,5}$/u.exec(title));
    if (numbered.test(title) || chapter.test(title)) parts = [];
    parts.push(tail ? title.slice(0, tail.index).trimEnd() : title);
    if (!tail) continue;
    const label = parts.join(' ').trim();
    if (label.length <= 280 && /\p{L}/u.test(label)) titles.set(key(label), label);
    parts = [];
    end = i;
  }
  return end;
}

function matches(rows, titles, add) {
  for (const row of rows) row.key = key(row.title);
  for (let i = 0; i < rows.length; i++) {
    if (!titles.size) break;
    if (!rows[i].key) continue;
    if (rows[i].header && rows.slice(i + 1, i + 5).some(row => row.key === rows[i].key)) continue;
    let text = '';
    for (let j = i; j < Math.min(rows.length, i + 7) && text.length < 280; j++) {
      text += rows[j].key;
      if (titles.has(text)) add(titles.get(text), rows[i].offset);
    }
  }
}

function fallback(pages, entries, unmatched) {
  const allowFallback = entries.length < 2;
  const numbers = new Map();
  for (const title of unmatched.values()) {
    const id = numbered.exec(title)?.[1];
    if (id?.includes('.')) numbers.set(id, title);
  }
  let references = false;
  for (const [page, rows] of pages) {
    for (const { title, offset, header } of rows) {
      if (header || title.length > 150 || leader.test(title)) continue;
      const id = numbered.exec(title)?.[1];
      // The book may give a translated title in its contents but use the same section number.
      if (numbers.has(id)) {
        entries.push({ title: numbers.get(id), page, offset, level: depth(title) });
        numbers.delete(id);
      }
      if (!allowFallback) continue;
      const label = title.replace(numbered, '');
      const named = section.test(label) || (chapter.test(title) && !/\p{Ll}\.$/u.test(title)) ||
        /^[IVXLCDM]{1,8}\.?$/u.test(title);
      if (named) references = /(?:литературы|библиография|references)[:.]?$/iu.test(label);
      if (named || (!references && id && (id.includes('.') || title.startsWith(id + '.')) && !/[.!?;]$/u.test(title) &&
          !/\p{Lu}\.[\s,]/u.test(title))) {
        entries.push({ title, page, offset, level: depth(title) });
      }
    }
  }
}

export async function detectChapters(pdf, isCurrent = () => true) {
  if (!isCurrent()) return [];
  const outline = new Map();
  const printed = new Map();
  const pages = new Map();
  const entries = [];
  try {
    for (const item of await pdf.getOutline?.(isCurrent) ?? []) {
      if (!outline.has(item.page)) outline.set(item.page, new Map());
      outline.get(item.page).set(key(item.title), { ...item });
    }
  } catch { /* A missing outline should not prevent text detection. */ }
  let tick = performance.now();
  const embedded = outline.size > 0;
  for (let page = 1; page <= pdf.count; page++) {
    if (!isCurrent()) return [];
    if (embedded && !outline.has(page)) continue;
    let rows = [];
    try { rows = lines(await pdf.getLayout(page, !embedded)); } catch {}
    if (!isCurrent()) return [];
    if (!embedded) rows = rows.slice(printedTitles(rows, printed) + 1);
    if (embedded) {
      const links = outline.get(page);
      matches(rows, links, (item, offset) => { item.offset ??= offset; });
      for (const item of links.values()) entries.push({ ...item, offset: item.offset ?? 0 });
    } else pages.set(page, rows);
    if (performance.now() - tick > 35) {
      await new Promise(resolve => setTimeout(resolve, 0));
      tick = performance.now();
    }
  }
  for (const [page, rows] of pages) {
    if (!printed.size) break;
    if (performance.now() - tick > 35) {
      await new Promise(resolve => setTimeout(resolve, 0));
      tick = performance.now();
    }
    if (!isCurrent()) return [];
    matches(rows, printed, (title, offset) => {
      entries.push({ title, page, offset, level: depth(title) });
      printed.delete(key(title));
    });
  }
  if (!embedded && (entries.length < 2 || printed.size)) {
    fallback(pages, entries, printed);
  }
  if (!isCurrent()) return [];
  entries.sort((a, b) => a.page - b.page || a.offset - b.offset);
  return entries.filter((entry, i) => !i || entry.page !== entries[i - 1].page || entry.offset !== entries[i - 1].offset);
}
