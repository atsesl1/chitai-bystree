export async function readPdfPage(page, captions) {
  // WKWebView supports stream readers even when streams lack an async iterator.
  const reader = page.streamTextContent().getReader();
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
  return readPdfItems(items, page.view[2], captions);
}

export function readPdfItems(items, pageWidth, captions) {
  const spans = items.filter(item => item.str?.trim());
  if (spans.some(item => Math.abs(item.transform[1]) > Math.abs(item.transform[0]))) {
    return spans.map(item => item.str.trim()).join(' ');
  }

  const positioned = spans.map(item => ({
    text: item.str,
    x: item.transform[4],
    y: item.transform[5],
    end: item.transform[4] + item.width,
    height: item.height,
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

  // shortcut: this handles two regular columns, use layout-aware extraction for irregular documents.
  if (pairedRows < 3 || pairedRows < rows.length / 5) return joinLines(rows, captions);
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
  return joinLines([...lines, ...left, ...right], captions);
}

function joinLines(rows, captions) {
  let text = '';
  const lines = rows.map(({ y, spans }) => {
    if (text) text += '\n';
    const start = text.length;
    const value = joinRow(spans);
    text += value;
    return { y, height: spans[0].height, start, end: text.length, value };
  });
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

function joinRow(spans) {
  let line = '';
  let previous;
  for (const span of spans) {
    if (previous && span.x - previous.end > Math.max(0.8, span.height * 0.12)
      && !/\s$/u.test(line) && !/^\s/u.test(span.text)) {
      line += ' ';
    }
    line += span.text;
    previous = span;
  }
  return line.trim();
}
