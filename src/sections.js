// Offsets always refer to the unmodified PDF text; the editor can undo each proposal.
export { theoryRanges } from './theory.js';

const intro = /^(?:введение|introduction)$/iu;
const firstChapterHeading = /^(?:(?:глава|chapter)\s+(?:1|I)|(?:лабораторная|практическая) работа\s*(?:№\s*)?1|1[.)])(?:[.:\s]|$)/iu;
const references = /^(?:список (?:использованн(?:ой|ых) )?(?:литературы(?: и источников)?|источников(?: и литературы)?)|литература|библиография|библиографический список|references|bibliography|literature cited|works cited)$/iu;
const englishAbstract = /^(?:abstract|summary)(?:$|\s*[:.\-—–])/iu;
const cyrillic = /[а-яё]{3}/iu;
const bodyHeading = /^(?:заключение|результаты|обсуждение|methods|results|discussion|conclusions?|materials and methods|(?:глава|chapter)\s+\d+.*|(?:приложение|appendix)(?:\s+.{1,4})?)$/iu;

function label(line) {
  return line.trim().replace(/^(?:\d+(?:\.\d+)*|[IVX]+)[.)]?\s+/iu, '')
    .replace(/[.:]$/u, '').replace(/\s+/gu, ' ').toLowerCase();
}

function recommendedList(rows, i) {
  // A numbered, dated citation distinguishes a list from study advice about reading.
  const heading = rows[i].label;
  if (!/^(?:список рекомендуемой литературы|рекомендуемая литература)(?: для(?: .*)?)?$/iu.test(heading)) return false;
  const entries = rows.slice(i + 1, i + 10).map(row => row.value).join('\n');
  return /^(?:1[.)]|\[1\])\s+\p{Lu}/mu.test(entries) && /(?:19|20)\d{2}(?:[.,)]|$)/mu.test(entries);
}

function englishRanges(rows, nextPage) {
  const ranges = [];
  if (!rows.some(row => cyrillic.test(row.value)) ||
      rows.some(row => row.label === 'introduction') ||
      /^(?:\d+[.)]?\s+)?introduction[.:]?\s*$/imu.test(nextPage.slice(0, 400))) return ranges;

  for (let i = 0; i < rows.length; i++) {
    const marked = englishAbstract.test(rows[i].value);
    const beforeIntro = rows[i].label === 'введение';
    if (!marked && !beforeIntro) continue;

    // Unlabelled bilingual front matter can contain footnote indices between Latin lines.
    let start = i;
    let end = i;
    if (beforeIntro) {
      while (start && !cyrillic.test(rows[start - 1].value)) start--;
      while (start < end && !/[a-z]{2}/i.test(rows[start].value)) start++;
      if (start === end || !start) continue;
    } else {
      while (end < rows.length && !cyrillic.test(rows[end].value) &&
        !references.test(rows[end].label) && !bodyHeading.test(rows[end].label)) end++;
    }
    while (end > start && /^\d+$/u.test(rows[end - 1].value)) end--;
    if (start >= end) continue;
    const block = rows.slice(start, end).map(row => row.value).join(' ');
    if ((block.match(/[a-z]{2,}/ig) ?? []).length < (marked ? 3 : 8)) continue;
    if (!marked && /(?:https?:|doi:|^\d+\.)/i.test(block)) continue;
    const from = rows[start].index;
    const to = rows[end - 1].end;
    if (ranges.length && from <= ranges.at(-1)[1]) ranges[ranges.length - 1] = [Math.min(from, ranges.at(-1)[0]), to];
    else ranges.push([from, to]);
  }
  return ranges;
}

export function detectSections(texts) {
  let beginning = null;
  let frontEnd = 0;
  let firstChapter = null;
  let last = null;
  let lastHeadingPage;
  let referenceCount = 0;
  let continued = false;
  const abstracts = {};
  for (const [index, text] of texts.entries()) {
    if (!text) continue;
    const page = index + 1;
    const rows = Array.from(text.matchAll(/[^\n\r]+/gu), ({ 0: value, index }) => ({
      index: index + value.search(/\S/u), end: index + value.trimEnd().length, value: value.trim(), label: label(value),
    })).filter(row => row.value);
    const contents = rows.some(row => /^(?:содержание|оглавление|(?:table of )?contents)$/iu.test(row.label));
    const leaders = rows.filter(row => /(?:[.⋯…]\s*){3}\d+$/.test(row.value)).length >= 2;
    if (page <= Math.min(10, Math.max(4, Math.ceil(texts.length / 2))) && !firstChapter) {
      if (leaders || (contents && rows.filter(row => /\d+$/u.test(row.value)).length >= 2) ||
        (/^(?:УДК|ББК)\s+\d/imu.test(text) && /ISBN|©|Рецензент/iu.test(text))) frontEnd = page;
      else if (frontEnd && page === frontEnd + 1 && !contents && firstChapterHeading.test(rows[0]?.value)) {
        firstChapter = { page, offset: rows[0].index };
      }
    }
    if (contents || leaders) continue;
    const ranges = englishRanges(rows, texts[index + 1] ?? '');
    if (ranges.length) abstracts[page] = ranges;
    for (const [i, row] of rows.entries()) {
      if (intro.test(row.label) && !beginning && page <= Math.max(3, texts.length / 2)) {
        const next = rows[i + 1];
        if (next && !/^\d+$/.test(next.value)) {
          beginning = { page, offset: next.index };
        } else if (!next && page < texts.length) beginning = { page, offset: text.length };
      }
      if (references.test(row.label) || recommendedList(rows, i)) {
        const runningHead = !i && !continued && lastHeadingPage === page - 1;
        lastHeadingPage = page;
        if (runningHead) continue;
        last = { page, offset: row.index };
        referenceCount++;
        continued = false;
      } else if (last && (intro.test(row.label) || bodyHeading.test(row.label) ||
        /^(?:лабораторная|практическая) работа\s*(?:№\s*)?\d+/iu.test(row.label) ||
        (i < 6 && page > last.page && /^\d+\.\d+\.?\s+\p{Lu}/u.test(row.value)))) {
        continued = true;
      }
    }
  }
  beginning ??= firstChapter;
  // An isolated bibliography in a chapter is not the end of the document.
  if (last && (continued || (last.page === 1 && last.offset === 0) || lastHeadingPage < texts.length * 0.6 || (beginning &&
    (last.page < beginning.page || last.page === beginning.page && last.offset <= beginning.offset)))) last = null;
  return { intro: beginning, references: last, referenceCount, abstracts };
}

// A numbered chapter confirms that a list is intermediate. Its title is NOT the
// cut point: translated titles, author credits and abstracts can precede it.
export function chapterReferences(texts) {
  const ranges = {};
  const citationEnd = /(?:\d(?:\s*[сpр])?[.)]|\.pdf\s*\.|^doi:.*\d)$/iu;
  let count = 0;
  let list;
  for (const [index, text] of texts.entries()) {
    const page = index + 1;
    if (!text?.trim() || /^\s*(?:содержание|оглавление|(?:table of )?contents)\s*$/imu.test(text) ||
      (text.match(/(?:\.\s*){3}\d+\s*$/gmu) ?? []).length >= 2) {
      list = null;
      continue;
    }
    for (const row of text.matchAll(/[^\s][^\r\n]*/gu)) {
      const line = row[0].trimEnd();
      if (references.test(label(line))) {
        list = { page, lastPage: page, start: row.index, number: 0 };
        continue;
      }
      if (!list || page - list.lastPage > 2) continue;
      if (/^\d{1,2}(?:\.\d{1,2})+\.?\s+\p{Lu}/u.test(line) ||
        /^(?:глава|chapter)\s+\d+(?:[.:]|\s|$)/iu.test(line)) {
        if (list.number) {
          for (let p = list.page; p <= list.lastPage; p++) {
            (ranges[p] ??= []).push([p === list.page ? list.start : 0, p === list.lastPage ? list.end : texts[p - 1].length]);
          }
          count++;
        }
        list = null;
        continue;
      }
      if (list.closed) continue;
      if (/^(?:abstract|summary|аннотация|автор|authors?)(?:\s*[:.]|$)/iu.test(line)) {
        list.closed = true;
        continue;
      }
      const entry = /^(?:\[(\d{1,3})\]|(\d{1,3})[.)])\s+\S/u.exec(line);
      const number = Number(entry?.[1] ?? entry?.[2]);
      if (!list.number && number !== 1) {
        list = null;
        continue;
      }
      if (number > list.number) {
        list.number = number;
        list.lastPage = page;
      } else if (list.complete || page !== list.lastPage || !citationEnd.test(line)) continue;
      // Only extend the last numbered item to a recognizable bibliographic
      // ending (year, page count, URL). Leave an uncertain continuation visible.
      list.end = row.index + line.length;
      list.complete = citationEnd.test(line);
    }
  }
  return { ranges, count };
}
