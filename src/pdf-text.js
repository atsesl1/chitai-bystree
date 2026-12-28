import { markedCells, markTables, pageDetails, rotatedTables } from './pdf-blocks.js';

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
    if (!/^(?:рис(?:\.|унок)|fig(?:\.|ure))\s*\d+/iu.test(first.value)) continue;
    const labels = lines[i - 1];
    const start = labels && /^(?:[а-яa-z]\)\s*)+$/iu.test(labels.value) ? labels.start : first.start;
    // Extend into tightly spaced small print; at body size only the labelled line is certain.
    while (first.height < bodyHeight * 0.95 && i + 1 < lines.length) {
      const next = lines[i + 1];
      const gap = lines[i].y - next.y;
      if (Math.abs(next.height - first.height) > 0.6 || gap <= 0 || gap > first.height * 1.5) break;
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
  if (lines.length < 3) return [];
  const ranges = [];
  const last = footer ? text.slice(...footer) : lines.at(-1);
  const nearby = neighbours.map(({ delta, text }) => ({ delta, rows: text.split('\n') }));
  if (/^\d{1,4}$/.test(last) && nearby.some(({ delta, rows }) =>
    rows.at(-1) === String(Number(last) + delta))) ranges.push(footer ?? [text.length - last.length, text.length]);
  let end = 0;
  for (let i = 0; i < Math.min(3, lines.length - 2); i++) {
    if (!lines[i] || lines[i].length > 100) break;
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
