// Offsets always refer to the unmodified PDF text; the editor can undo each proposal.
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

const contentsHeading = /^(?:оглавление|содержание|(?:table of )?contents)[:.]?$/iu;
const chapter = /^(?:пролог|эпилог|prologue|epilogue|(?:глава|часть|chapter|part|книга) (?:\d+|[IVXLCDM]+|первая|вторая|третья|последняя))(?:[.: —–].*)?$/iu;
const dedication = /^(?:посвящ|памяти |для |[—–-]\s)|[!?…]$/iu;

function fictionRows(text) {
  const rows = [...text.matchAll(/\S[^\n\r]*/gu)];
  return { rows, lines: rows.map(row => row[0].trimEnd()) };
}

// A two-column contents page can extract as all titles followed by all numbers.
// Stop at the end of the number column, not at a chapter or date below it.
function contentsEnd(lines, titles = new Set(), continued = false) {
  const heading = lines.findIndex(line => contentsHeading.test(line));
  const found = new Set();
  let count = 0, last = -1;
  for (let i = heading + 1; i < lines.length; i++) {
    const line = lines[i];
    // A repeated title such as «Комната № 12» can itself end in a number.
    if (found.has(label(line)) || titles.has(label(line))) break;
    const leaders = /(?:(?:\.\s*){3,}|[⋯…]+\s*)\d+$/u.exec(line);
    const number = leaders ?? /(?:^| )\d{1,3}$/u.exec(line);
    const title = number && line.slice(0, number.index).trim();
    if (number && (leaders || heading >= 0 || continued && chapter.test(title)) &&
        !/^(?:глава|часть|chapter|part|книга) \d+$/iu.test(line)) {
      if (title) found.add(label(title));
      count++;
      last = i;
    } else if ((continued && heading < 0) || (count >= 2 && (chapter.test(line) || !/^\d+$/u.test(lines[i + 1] ?? '')))) break;
  }
  if (count >= 2) for (const title of found) titles.add(title);
  return count >= 2 ? last : -1;
}

function fictionStart(texts, genre, titles, notes) {
  const credit = /^(?:ISBN\b|УДК |ББК |copyright\b|издательство[ ,]|редакционная коллегия|©)|©\s*издательство/iu;
  const annotation = /^(?:аннотация|в (?:романе|повести|книге) )/imu;
  let front = false;
  let cover = false;
  let continued = false;
  for (let i = 0; i < Math.min(10, texts.length); i++) {
    const {rows, lines} = fictionRows(texts[i]);
    if (!rows.length) continue;
    const toc = contentsEnd(lines, titles, continued);
    continued = toc >= 0;
    const last = lines.findLastIndex(line => credit.test(line));
    const start = front ? {page: i + 1, offset: 0} : null;
    if (toc >= 0 || last >= 0) {
      const heading = lines.findIndex(line => contentsHeading.test(line));
      const before = lines.slice(0, toc >= 0 ? Math.max(0, heading) : last);
      if (toc < 0 && last > 0 && /^(?:©|copyright\b)/iu.test(lines[last]) &&
          !before.some(line => credit.test(line) || annotation.test(line)) && !genre.test(before.at(-1))) {
        const from = rows[last].index;
        notes[i + 1] = [[from, from + lines[last].length]];
        return start;
      }
      if (before.some(line => chapter.test(line) || dedication.test(line)) ||
          before.some(line => /\p{Ll}\.$/u.test(line)) && !annotation.test(texts[i])) return start;
      let end = toc >= 0 ? toc : last;
      if (toc < 0 && /^издательство/iu.test(lines[end])) {
        const year = lines.findIndex((line, j) => j > end && /^\d{4}$/u.test(line));
        if (year > end && year - end <= 3 &&
            !lines.slice(end + 1, year).some(line => chapter.test(line) || dedication.test(line))) end = year;
      }
      if (/^составление,/iu.test(lines[end + 1] ?? '')) {
        end++;
        if (/^\p{Ll}{1,5}[.]$/u.test(lines[end + 1] ?? '')) end++;
      }
      if (rows[end + 1]) return {page: i + 1, offset: rows[end + 1].index};
      front = true;
      continue;
    }
    // A compact cover without publishing metadata requires confirmation later.
    if (front || lines.length > 7 || texts[i].length > 220 ||
        lines.some(line => chapter.test(line) || dedication.test(line) || /\p{Ll}\.$/u.test(line))) return start;
    const title = lines.findIndex(line => genre.test(line));
    if (title >= 0) {
      if (lines.slice(title + 1).some(line => !/\d{4}$/u.test(line))) return start;
      front = true;
    } else {
      if (cover && /\p{Ll}/u.test(texts[i])) return start;
      if (!/^\d{4}$/u.test(lines.at(-1)) && (lines.some(line => /^[«“„]/u.test(line)) ||
          lines.length > 2 && /\p{Ll}/u.test(texts[i]))) return start;
      cover = true;
    }
  }
  return null;
}

// Do not truncate at "The End", the author's signature, or an unconfirmed
// appendix title. Academic editions can contain more commentary than prose.
function fictionEnd(texts, start, genre, titles, notes) {
  const appendix = /^(?:дополнения|приложения|варианты|(?:примечания|комментарии)(?: (?:редакции|издателя))?|appendices|endnotes)$/iu;
  const index = /^(?:указатель им[её]н|именной указатель|список иллюстраций)$/iu;
  const manuscript = /^(?:из )?(?:вариант(?:ы|ов) рукописей|черновы[ех] редакци[ий])$/imu;
  const print = /^(?:литературно-художественное издание|сдано в набор|подписано (?:в печать|к печати)|технический редактор|редактор издательства)/iu;
  const entry = /^(?:(?:к )?(?:с|стр)\.\s*\d+|\d+[.)] |\[\d+\] )/iu;
  let end = null;
  let editorial = false, lastNote;
  for (let i = (start?.page ?? 1) - 1; i < texts.length; i++) {
    const text = texts[i];
    if (!text) continue;
    const {rows, lines} = fictionRows(text);
    const toc = lines.length && lines.some(line => contentsHeading.test(line)) && contentsEnd(lines) === lines.length - 1;
    for (const [j, line] of lines.entries()) {
      if (end) {
        const storyTitle = editorial && titles.has(label(line));
        if (editorial && !storyTitle && entry.test(line)) {
          lastNote = {page: i + 1, offset: rows[j].index + line.length};
          continue;
        }
        // A subsequent work or epilogue overrides an intermediate notes block.
        // Commentary can itself contain chapter titles quoted mid-page.
        // A short title and a fresh sentence can follow the last note on the same page.
        const continuation = lastNote && !print.test(line) && !index.test(line) && !appendix.test(line) &&
          (i + 1 > lastNote.page && /\p{L}/u.test(line) || /^[—–-]\s+\p{Lu}/u.test(line) ||
            line.length <= 78 && /^[«“„]?\p{Lu}/u.test(line) && !/[.,:;]$/u.test(line) &&
            /^[«“„]?\p{Lu}/u.test(lines[j + 1] ?? ''));
        if (!toc && (storyTitle || continuation || genre.test(line) ||
            /^(?:пролог|эпилог|prologue|epilogue)[.:]?$/iu.test(line) ||
            (j < 2 || end.page === i + 1) && chapter.test(line))) {
          // Stop at the last confirmed note, preserving an untitled passage or dedication.
          if (lastNote) {
            for (let p = end.page; p <= lastNote.page; p++) {
              const from = p === end.page ? end.offset : 0;
              const to = p === lastNote.page ? lastNote.offset : texts[p - 1].length;
              if (to > from) (notes[p] ??= []).push([from, to]);
            }
          }
          end = null;
        }
        continue;
      }
      const offset = rows[j].index;
      if (i + 1 === (start?.page ?? 1) && offset <= (start?.offset ?? 0)) continue;
      if (appendix.test(line) || index.test(line)) {
        const sample = [text.slice(offset), ...texts.slice(i + 1, i + 4)].join('\n').slice(0, 2400);
        const entries = index.test(line) ? / \d+(?:[–-]\d+)?\)?[.]?$/gmu :
          new RegExp(entry.source, 'gimu');
        if (!manuscript.test(sample) && (sample.match(entries)?.length ?? 0) < 2) continue;
      } else if (print.test(line)) {
        if (!/тираж\s+\d/iu.test(text.slice(offset))) continue;
      } else if (toc && contentsHeading.test(line)) {
        const next = texts.slice(i + 1).find(t => t.trim());
        if (next && !/тираж\s+\d/iu.test(next)) continue;
      } else continue;
      end = {page: i + 1, offset};
      editorial = /^(?:примечания|комментарии|endnotes)/iu.test(line);
      lastNote = null;
    }
  }
  return end;
}

export function fictionSections(texts) {
  const genre = /^(?:(?:исторический|фантастический|приключенческий) )?(?:роман|повест[ьи]|рассказ(?:ы)?|сказк[аи]|стихи|стихотворения|сонеты|сборник (?:рассказов|стихов|повестей|стихотворений)|поэма|пьеса|новелл[аы]|a novel|short stories)(?: в .{1,40})?[.]?$/imu;
  const dialogue = /^[—–-]\s+[«“„]?\p{Lu}.*$/gmu;
  const date = /^\d{1,2}\s+(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)(?:\s+\d{4})?\.?$/imu;
  const sample = texts.slice(0, 20).join('\n');
  const literary = genre.test(sample) || /^(?:пролог|эпилог|prologue|epilogue)[.:]?$/imu.test(sample);
  const speech = sample.match(dialogue) ?? [];
  const suggested = literary || (speech.length >= 3 && speech.some(line => /[!?…]|[,\.]\s*[—–]/u.test(line))) ||
    texts.slice(0, 20).filter(t => date.test(t)).length >= 2;
  const titles = new Set(), notes = {};
  const intro = fictionStart(texts, genre, titles, notes);
  return {suggested, intro, end: fictionEnd(texts, intro, genre, titles, notes), notes};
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
