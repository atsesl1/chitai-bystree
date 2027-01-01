// Index the prepared text without changing the PDF coordinates used by bookmarks.
export async function indexPages(pdf, source, current, progress) {
  const pages = [];
  let total = 0;
  let lastYield = performance.now();
  for (let page = 1; page <= pdf.count; page++) {
    if (!current()) return null;
    const item = { page, text: '', tokens: [], offsets: [], before: total };
    try {
      item.text = (await pdf.getLayout(page)).text;
      if (!current()) return null;
      if (source.includesPage(page)) {
        const { tokens, offsets, paragraphEnds, continuations } = await source.getWords(page);
        Object.assign(item, { tokens, offsets, paragraphEnds });
        // Superscript repair can map every character on a page. Keep only
        // potential word anchors from the original, e.g. after a line wrap.
        if (continuations?.size) {
          item.continuations = new Map();
          for (const [offset, i] of continuations) {
            if (!offset || /\s/u.test(item.text[offset - 1])) item.continuations.set(offset, i);
          }
        }
      }
    } catch { item.failed = true; }
    if (!current()) return null;
    total += item.tokens.length;
    pages.push(item);
    if (performance.now() - lastYield > 18) {
      progress(page);
      await new Promise(resolve => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
  }
  return current() ? pages : null;
}

export function tableOfContents(pages, headings) {
  const total = pages.at(-1).before + pages.at(-1).tokens.length;
  const sections = [];
  for (const heading of headings) {
    const item = pages[heading.page - 1];
    if (!item) continue;
    const word = item.offsets.findIndex(o => o >= heading.offset);
    const start = item.before + (word < 0 ? item.offsets.length : word);
    if (start >= total) continue;
    // Keep a chapter whose first subsection starts on the same word. Only
    // the leaf contributes words, so selecting both never repeats the text.
    while (sections.at(-1)?.start === start && sections.at(-1).level >= heading.level) sections.pop();
    sections.push({ ...heading, start });
  }
  if (total && sections[0]?.start !== 0) {
    sections.unshift({ title: sections.length ? 'Начало текста' : 'Весь текст', level: 0, start: 0 });
  }
  let p = 0;
  for (const [i, section] of sections.entries()) {
    while (pages[p].before + pages[p].tokens.length <= section.start) p++;
    const word = section.start - pages[p].before;
    section.page = p + 1;
    section.offset = pages[p].offsets[word];
    section.end = sections[i + 1]?.start ?? total;
    let j = i + 1;
    while (j < sections.length && sections[j].level > section.level) j++;
    section.subtreeEnd = sections[j]?.start ?? total;
  }
  return sections;
}

export function locateWord(pages, { page, offset, word = 0 }) {
  const item = pages[page - 1];
  if (!item) return null;
  const index = offset == null ? word : item.continuations?.get(offset) ?? item.offsets.indexOf(offset);
  if (!Number.isInteger(index) || index < 0 || index >= item.tokens.length) return null;
  return { page, word: index, offset: item.offsets[index], index: item.before + index };
}

// Project selected chapters onto the same page numbers and offsets as the base
// plan. Closing a selection never edits the user's fragment or science filters.
export function chapterSource(source, pages, sections, selection) {
  if (!Array.isArray(selection) || !selection.length) return source;
  const selected = sections.filter(s => s.end > s.start && selection.includes(s.start));
  if (selected.length !== selection.length) return source;
  const result = new Map();
  let total = 0;
  let range = 0;
  for (const item of pages) {
    const data = { tokens: [], offsets: [], paragraphEnds: new Set(), before: total };
    for (let i = 0; i < item.tokens.length; i++) {
      const current = item.before + i;
      while (selected[range] && current >= selected[range].end) range++;
      if (!selected[range] || current < selected[range].start) continue;
      data.tokens.push(item.tokens[i]);
      data.offsets.push(item.offsets[i]);
      if (item.paragraphEnds?.has(i) || current + 1 === selected[range].end) {
        data.paragraphEnds.add(data.tokens.length - 1);
      }
    }
    if (data.tokens.length) {
      result.set(item.page, data);
      total += data.tokens.length;
    }
  }
  if (!total) return source;
  for (const data of result.values()) data.total = total;
  const numbers = [...result.keys()];
  return {
    ...source, prepared: true, firstPage: numbers[0], lastPage: numbers.at(-1),
    chapters: selected.map(s => s.start),
    includesPage: n => result.has(n),
    getWords: async n => result.get(n) ?? { tokens: [], offsets: [] },
  };
}
