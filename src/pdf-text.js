import { markedCells, markTables, pageDetails, rotatedTables } from './pdf-blocks.js';

const figure = /^(?:(?:рисунок\s+)?рис\.|рисунок|fig\.|figure)\s*\d+(?:\.\s*\d+)*(?=\.?(?:\s|:|$))(?!\.\s*\d)/iu;

export function fictionNotes(layout) {
  return (layout.noteMarkers ?? []).map(({ note, end }) => [note, end]);
}

export async function readPdfPage(page, captions, info) {
  // WKWebView supports stream readers even when streams lack an async iterator.
  const reader = page.streamTextContent({ includeMarkedContent: !!info }).getReader();
  const items = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      items.push(...value.items);
    }
  } finally {
    reader.releaseLock();
  }
  let tree;
  if (info && page.getStructTree && items.some(item => item.id)) {
    // Missing or damaged optional accessibility tags must not prevent reading a page.
    try { tree = await page.getStructTree(); } catch {}
  }
  return readPdfItems(items, page.view[2], captions, info, tree, page.view[3]);
}

export function readPdfItems(items, pageWidth, captions, info, tree, pageHeight) {
  const spans = items.filter(item => item.str?.trim());
  if (spans.some(item => Math.abs(item.transform[1]) > Math.abs(item.transform[0]))) {
    const text = spans.map(item => item.str.trim()).join(' ');
    if (info) info.tables = rotatedTables(spans, pageHeight, text);
    // Keep the original extraction order and offsets on mixed-orientation pages.
    // A rotated caption can sit next to upright prose, never take that prose with it.
    if (captions) mixedCaptions(spans, text, captions);
    return text;
  }

  const cells = tree && markedCells(items, tree);
  const positioned = spans.map(item => ({
    text: item.str,
    x: item.transform[4],
    y: item.transform[5],
    end: item.transform[4] + item.width,
    height: item.height,
    tagged: cells?.has(item),
  })).sort((a, b) => b.y - a.y || a.x - b.x);

  const rows = [];
  for (const span of positioned) {
    const row = rows.at(-1);
    if (row && Math.abs(row.y - span.y) <= 2.5) {
      row.spans.push(span);
    } else {
      rows.push({ y: span.y, spans: [span] });
    }
  }

  const mid = pageWidth / 2;
  let pairedRows = 0;
  for (const row of rows) {
    row.spans.sort((a, b) => a.x - b.x);
    row.left = row.spans.filter(span => span.end < mid);
    row.right = row.spans.filter(span => span.x >= mid);
    row.crossesGutter = row.left.length + row.right.length < row.spans.length;
    if (!row.crossesGutter && row.left.length && row.right.length
      && row.right[0].x - row.left.at(-1).end >= 14) {
      pairedRows++;
    }
  }

  if (info) markTables(rows);
  // shortcut: this handles two regular columns, use layout-aware extraction for irregular documents.
  if (pairedRows < 3 || pairedRows < rows.length / 5) return joinLines(rows, captions, info, pageHeight);
  const lines = [];
  let left = [];
  let right = [];
  for (const row of rows) {
    if (row.crossesGutter) {
      lines.push(...left, ...right, row);
      left = [];
      right = [];
      continue;
    }
    if (row.left.length) left.push({ y: row.y, spans: row.left });
    if (row.right.length) right.push({ y: row.y, spans: row.right });
  }
  return joinLines([...lines, ...left, ...right], captions, info, pageHeight, rows.at(-1).y);
}

function mixedCaptions(spans, text, captions) {
  const sideways = s => Math.abs(s.transform[1]) > Math.abs(s.transform[0]);
  let pos = 0;
  const starts = spans.map(s => { const start = pos; pos += s.str.trim().length + 1; return start; });
  for (const [i, span] of spans.entries()) {
    if (!figure.test(span.str.trim())) continue;
    const rotated = sideways(span);
    let first = i, end = i + 1;
    if (!rotated) {
      // Vertical axis labels embedded in a chart can trigger stream-order extraction.
      while (first && sideways(spans[first - 1]) && /^\d{1,4}$/.test(spans[first - 1].str.trim())) first--;
      if (first > i - 3) continue;
      while (first && !sideways(spans[first - 1]) && spans[first - 1].height < span.height * .9) first--;
    }
    while (end < spans.length && sideways(spans[end]) === rotated &&
        Math.abs(spans[end].height - span.height) < .6 && !figure.test(spans[end].str.trim())) end++;
    captions.push([starts[first], end < spans.length ? starts[end] - 1 : text.length]);
  }
}

function joinLines(rows, captions, info, pageHeight, bottom) {
  let text = '';
  const lines = rows.map(({ y, spans }) => {
    if (text) text += '\n';
    const start = text.length;
    const value = joinRow(spans, start);
    text += value;
    return { y, height: spans[0].height, start, end: text.length, value, spans };
  });
  if (info) Object.assign(info, pageDetails(lines, pageHeight));
  if (info && pageHeight) {
    // Image credits can sit between two halves of the same sentence. Require
    // an isolated block under a large image, attribution and a printed year.
    for (let i = 0; i < Math.min(3, lines.length - 1); i++) {
      const gap = (lines[i - 1]?.y ?? pageHeight) - lines[i].y;
      if (gap < pageHeight * .3 || lines[i].value.length > 65 ||
          !/^\p{Lu}/u.test(lines[i].value) || !/^(?:Гравюра|Литография|Фотография|Репродукция) /u.test(lines[i + 1].value)) continue;
      let end = i + 1;
      while (lines[end + 1] && lines[end].y - lines[end + 1].y <= lines[end].height * 1.65) end++;
      const credit = text.slice(lines[i + 1].start, lines[end].end);
      if (end - i <= 4 && /\b(?:1[5-9]|20)\d{2}\b/u.test(credit) &&
          /художник|оригинала|фотографа|собрани[яе]|архив[а ]/iu.test(credit)) {
        info.illustrations = [[lines[i].start, lines[end].end]];
      }
    }
    // Repeated verse or dialogue at the top of a page need not be a running title.
    info.runningEnd = 0;
    for (let i = 0; i < Math.min(3, lines.length - 1); i++) {
      if (lines[i].y < pageHeight * .85) break;
      if (lines[i].y - lines[i + 1].y >= lines[i].height * 1.65) {
        info.runningEnd = lines[i].end + 1;
        break;
      }
    }
  }
  if (info && bottom === undefined) info.title = pageTitle(lines);
  if (info && bottom !== undefined) {
    // Two-column ordering can place a centered footer between columns. Keep the original text offsets.
    const footer = lines.filter(line => line.y === bottom);
    if (footer.length === 1 && /^\d{1,4}$/.test(footer[0].value)) info.footer = [footer[0].start, footer[0].end];
  }
  if (!captions) return text;
  const heights = lines.map(line => line.height).sort((a, b) => a - b);
  const bodyHeight = heights[Math.floor(heights.length / 2)];
  for (let i = 0; i < lines.length; i++) {
    const first = lines[i];
    if (!figure.test(first.value)) continue;
    const labels = lines[i - 1];
    let start = labels && /^(?:[а-яa-z]\)\s*)+$/iu.test(labels.value) ? labels.start : first.start;
    // Chart legends in small type occasionally precede the numbered caption.
    if (labels && labels.height < first.height && labels.y - first.y < first.height * 1.6) {
      let j = i - 1;
      while (j && Math.abs(lines[j-1].height - labels.height) < .3 &&
        lines[j-1].y - lines[j].y < labels.height * 1.5) j--;
      if (i - j <= 6 && /(?:сплошная|пунктирная) линия|цветом (?:обозначен|показан)/iu.test(text.slice(lines[j].start, first.start))) {
        start = lines[j].start;
      }
    }
    // A full-page illustration may have no body text to estimate type size from.
    // A centered, tightly spaced block after a large gap is a second signal.
    const isolated = !i || start < first.start || lines[i - 1].y - first.y > first.height * 2;
    const center = line => (line.spans[0].x + line.spans.at(-1).end) / 2;
    const small = first.height < bodyHeight * 0.95;
    while ((small || isolated) && i + 1 < lines.length) {
      const next = lines[i + 1];
      const gap = lines[i].y - next.y;
      if (figure.test(next.value) || /^\d{1,4}$/.test(next.value) || Math.abs(next.height - first.height) > 0.6 ||
          gap <= 0 || gap > first.height * 1.5) break;
      if (!small && !/^\([\w.-]+\.[a-z]+\)$/iu.test(next.value) && (gap > first.height * 1.28 || Math.abs(center(next) - center(first)) > first.height ||
          (lines[i] === first && Math.abs(next.spans[0].x - first.spans[0].x) < .5) ||
          /[.!?]$/u.test(lines[i].value))) break;
      i++;
    }
    captions.push([start, lines[i].end]);
  }
  return text;
}

function pageTitle(lines) {
  const first = lines.slice(0, 15);
  const doi = first.findIndex(line => /^doi\b/iu.test(line.value));
  const max = Math.max(...first.map(line => line.height));
  const heights = lines.map(line => line.height).sort((a, b) => a - b);
  const start = doi >= 0 ? doi + 1 : first.findIndex(line => line.height === max);
  const caps = /^[\p{Lu}\d\s«».,:–—-]+$/u;
  if (start < 0 || !first[start]) return '';
  const uppercase = caps.test(first[start].value);
  if (!uppercase && max < heights[Math.floor(heights.length / 4)] * 1.18) return '';
  const parts = [];
  for (const line of first.slice(start, start + 6)) {
    if (Math.abs(line.height - first[start].height) > 0.6 || (uppercase && !caps.test(line.value))) break;
    parts.push(line.value);
  }
  const title = parts.join(' ');
  if (!/\p{L}{4}/u.test(title) || title.length < 10 || title.length > 230) return '';
  return uppercase ? title[0] + title.slice(1).toLowerCase() : title;
}

// Exclude only matching margins. A bare year or a number within the text isn't a page label.
export function marginRanges(text, neighbours, footer) {
  const lines = text.split('\n');
  if (lines.length === 1) {
    // A sideways table flattens the header and page number into a single line.
    for (const {delta, text: other} of neighbours) {
      const rows = other.split('\n');
      if (rows.length < 3 || !/^\d{1,4}$/.test(rows.at(-1))) continue;
      for (let n = 1; n <= 3 && n < rows.length - 1; n++) {
        const head = rows.slice(0, n).join(' ');
        const prefix = head + ' ' + (Number(rows.at(-1)) - delta) + ' ';
        if (head.length >= 12 && text.startsWith(prefix)) return [[0, prefix.length]];
      }
    }
    return [];
  }
  const ranges = [];
  const last = footer ? text.slice(...footer) : lines.at(-1);
  const nearby = neighbours.map(({ delta, text }) => ({ delta, rows: text.split('\n') }));
  if (/^\d{1,4}$/.test(last) && nearby.some(({ delta, rows }) =>
    rows.at(-1) === String(Number(last) + delta))) ranges.push(footer ?? [text.length - last.length, text.length]);
  let end = 0;
  for (let i = 0; i < Math.min(3, lines.length - 2); i++) {
    if (!lines[i] || lines[i].length > 100 || /^[—–«“„"'‑-]/u.test(lines[i])) break;
    const matches = nearby.filter(({ rows }) => rows[i] === lines[i]);
    if (matches.length < 2) break;
    end += lines[i].length + 1;
  }
  if (end) ranges.unshift([0, end]);
  return ranges;
}

function joinRow(spans, start) {
  let line = '';
  let previous;
  const trim = spans[0].text.length - spans[0].text.trimStart().length;
  for (const span of spans) {
    if (previous && span.x - previous.end > Math.max(0.8, span.height * 0.12)
      && !/\s$/u.test(line) && !/^\s/u.test(span.text)) {
      line += ' ';
    }
    span.offset = start + line.length - trim + span.text.length - span.text.trimStart().length;
    line += span.text;
    previous = span;
  }
  return line.trim();
}
