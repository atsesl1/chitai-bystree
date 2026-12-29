// Keep layout hints separate from the original text. Saved selections use its UTF-16 offsets.
export function markedCells(items, tree) {
  const ids = new Set();
  function visit(node, inTable) {
    if (inTable && node.type === 'content') ids.add(node.id);
    for (const child of node.children ?? []) visit(child, inTable || node.role === 'Table');
  }
  visit(tree, false);
  const stack = [];
  const cells = new Set();
  if (!ids.size) return cells;
  for (const item of items) {
    if (item.type?.startsWith('beginMarkedContent')) stack.push(item.id);
    else if (item.type === 'endMarkedContent') stack.pop();
    else if (stack.some(id => ids.has(id))) cells.add(item);
  }
  return cells;
}

const caption = /^(?:(?:продолжение|окончание)\s+)?(?:табл\.|таблица|таблицы|table)(?:\s*(?:№?\s*\d|[–—.:])|$)/iu;
const figure = /^(?:рис\.|рисунок|fig\.|figure)\s*\d+(?:\.\d+)*(?=\.?(?:\s|:|$))/iu;
const pointer = /^(?:(?:Тематический план|План|Данные|Результаты)[^.!?,\d]{0,45} )?(?:представлен|привед[её]н)[аыо]? в таблице\.$/u;

// On mixed-orientation pages the reader uses stream order. Only take dense
// numeric tables with a caption and stop at the last value, before prose.
export function rotatedTables(spans, height, text) {
  const sideways = s => Math.abs(s.transform[1]) > Math.abs(s.transform[0]);
  const first = spans.findIndex(s => caption.test(s.str.trim()));
  if (first < 0) return [];
  let count = 0, last;
  for (let i = first + 1; i < spans.length; i++) {
    const s = spans[i];
    if (caption.test(s.str.trim()) || (count && s.str.length > 35 && !sideways(s))) break;
    if (s.height >= spans[first].height * 0.75 && /^\s*[−+-]?\d+(?:[,.]\d+)?\s*$/u.test(s.str)) {
      count++;
      last = i;
    }
  }
  if (count < 8) return [];
  if (spans.every(s => sideways(s) || s.transform[5] < 0.1 * height || s.transform[5] > 0.9 * height)) {
    return [[0, text.length]];
  }
  let start = 0;
  for (let i = 0; i < first; i++) start += spans[i].str.trim().length + 1;
  let end = start;
  for (let i = first; i <= last; i++) end += spans[i].str.trim().length + 1;
  return [[start, end - 1]];
}

function rowInfo({ spans }) {
  const cells = [];
  for (const [i, span] of spans.entries()) {
    if (!i || span.x - spans[i - 1].end > span.height * 0.9) cells.push(span);
  }
  return {
    tagged: spans.every(s => s.tagged),
    label: spans.map(s => s.text).join('').trim(),
    height: spans.reduce((max, span) => Math.max(max, span.height), 0),
    cells,
    numeric: cells.slice(1).filter(s => /^[−–±+\-\s]*\d/.test(s.text)).length,
  };
}

// A caption may extend over several lines. Stop at the next caption, a jump
// back to body type, or a gap, and require a grid within the candidate block.
function captionEnd(rows, data, i) {
  const h = data[i].height;
  let grid = 0, numbers = 0, last = i;
  for (let j = i + 1; j < rows.length; j++) {
    const row = data[j];
    if (caption.test(row.label) || figure.test(row.label) ||
        rows[j - 1].y - rows[j].y > h * 3 || (!grid && j > i + 7)) break;
    if (!row.tagged && row.height > h * 1.05 && !row.numeric) break;
    if (row.cells.length > 1 || row.tagged) {
      grid++;
      numbers += row.numeric;
      last = j;
    } else if (grid && row.label.length > 40) break;
    else if (grid && row.height < h * 0.95 && rows[j - 1].y - rows[j].y <= row.height * 1.3) last = j;
  }
  return grid >= 2 && (numbers || grid >= 3 || data[last].tagged) ? last : i;
}

// Diagram labels can look like prose in stream order. Require a numbered
// caption directly below a tight, multi-column grid in small type.
function diagramStart(rows, data, i) {
  const h = data[i].height;
  const diagram = /схем[аы]|диаграмм[аы]|flowchart/iu.test(data[i].label);
  let start = i, grid = 0;
  while (start) {
    const { height, cells, label } = data[start - 1];
    if (height > h * 1.04 || (height >= h * 0.94 && cells.length < 3) ||
        caption.test(label) || figure.test(label) ||
        rows[start - 1].y - rows[start].y > h * (diagram ? 11 : start === i ? 3.5 : 10)) break;
    if (cells.length >= 3) grid++;
    start--;
  }
  const dense = grid >= 4 && grid * 3 >= i - start;
  const flowchart = diagram && grid >= 2 && i - start >= 18 &&
    data.slice(start, i).filter(row => row.cells.length >= 2).length >= (i - start) * .4;
  return dense || flowchart ? start : i;
}

// A tag alone can describe a page layout, such as a contents list. A column gap
// alone can separate two streams of prose. Look for an independent second signal.
export function markTables(rows) {
  const data = rows.map(rowInfo);
  for (let i = 0; i < rows.length; i++) {
    if (figure.test(data[i].label)) {
      for (let k = diagramStart(rows, data, i); k < i; k++) {
        for (const span of rows[k].spans) {
          span.table = i + 1;
          span.diagram = true;
        }
      }
      continue;
    }
    if (caption.test(data[i].label)) {
      const end = captionEnd(rows, data, i);
      if (end > i) {
        const start = i && pointer.test(data[i - 1].label) ? i - 1 : i;
        for (let k = start; k <= end; k++) for (const span of rows[k].spans) span.table = i + 1;
        i = end;
        continue;
      }
    }
    const { tagged, cells } = data[i];
    if (!tagged && cells.length < 3) continue;
    const h = cells[0].height;
    let j = i + 1;
    let numericRows = 0;
    while (j < rows.length && rows[j - 1].y - rows[j].y <= 2.5 * h) {
      const row = data[j];
      if (caption.test(row.label) || (tagged ? !row.tagged : row.tagged || row.cells.length < 3)) break;
      if (!tagged && Math.abs(cells[0].x - row.cells[0].x) > h &&
          Math.abs(cells[1].x - row.cells[1].x) > h) break;
      if (row.numeric >= 2) numericRows++;
      j++;
    }
    if (numericRows >= 2) for (let k = i; k < j; k++) for (const span of rows[k].spans) span.table = i + 1;
    i = j - 1;
  }
}

const noteLabel = /^(\d{1,3}|[*†‡]{1,3})[.)]?(?:\s+|$)/u;

function footnoteEnd(lines, i, body, left, bottom, paired = false) {
  const first = lines[i];
  if (!i || first.y > bottom || Math.abs(first.spans[0].x - left) > body * (paired ? 2 : 1) ||
      (!paired && lines[i - 1].y - first.y < 1.6 * body) || first.height >= body * 0.95) return;
  const marker = noteLabel.exec(first.spans[0].text.trim());
  if (!marker || (!paired && /^\d{3}/u.test(marker[1]))) return;
  let end = i;
  if (marker[0] === first.value) {
    const next = lines[i + 1];
    if (!next || first.height >= 0.8 * body || first.y - next.y > body ||
        next.y >= first.y || Math.abs(next.spans[0].x - first.spans[0].end) > body) return;
    end++;
  }
  const note = lines[end];
  const size = note.spans.at(-1).height;
  if (size >= body * 0.95 || !/\p{L}{2}/u.test(note.value) ||
      /^\d+\s+(?:кг|г|мг|м|мм|см|град|га|км|kg|mg|g|m)(?!\p{L})/iu.test(note.value)) return;
  while (end + 1 < lines.length) {
    const next = lines[end + 1];
    const distance = lines[end].y - next.y;
    if (distance <= 0 || distance > size * 1.65 || Math.abs(next.height - size) > 0.5 ||
        /^\d+$/.test(next.value) || (paired && noteLabel.test(next.spans[0].text.trim()))) break;
    end++;
  }
  return end;
}

// OCR can flatten a superscript onto the baseline. Require an editorial page
// reference, a separate note block and a unique number touching punctuation.
function printedMarker(lines, i, body, label, note) {
  if (!/^\d+$/u.test(label) || lines[i - 1].y - lines[i].y < body * 1.6 ||
      !/см\.\s*(?:с|стр)\.\s*\d+(?:\s*[-–—]\s*\d+)?\s*\)?\.?$/iu.test(note)) return;
  let ref;
  for (let j = 0; j < i; j++) {
    const line = lines[j];
    if (line.height < body * .95) continue;
    for (const match of line.value.matchAll(/\p{L}[.!?…»](\d{1,3})(?=\s|$)/gu)) {
      if (match[1] !== label) continue;
      if (ref) return;
      ref = { offset: line.start + match.index + match[0].length - label.length };
    }
  }
  return ref;
}

// A small block at the foot of a novel can be a letter or a dateline. Check
// for a matching reference as well as type size and position.
function pairedNotes(lines, body, left, bottom) {
  const markers = new Map();
  const pairs = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.y <= bottom) {
      const label = noteLabel.exec(line.spans[0].text.trim())?.[1];
      const end = label && footnoteEnd(lines, i, body, left, bottom, true);
      if (end != null) {
        const note = lines.slice(i, end + 1).map(l => l.value).join(' ');
        const ref = markers.has(label) ? markers.get(label) : printedMarker(lines, i, body, label, note);
        if (ref && !/(?:прим(?:ечание|еч)?\.?\s+(?:самого\s+)?авт(?:ора|\.)|от автора|author['’]s note)/iu.test(note)) {
          pairs.push({ from: ref.offset, to: ref.offset + label.length, note: line.start, end: lines[end].end });
        }
        markers.delete(label);
        i = end;
        continue;
      }
    }
    for (const span of line.spans) {
      const label = span.text.trim();
      if (span.height > body * .85 || !/^(?:\d{1,3}|[*†‡]{1,3})$/u.test(label)) continue;
      const raised = [line, lines[i + 1]].some(row => row?.spans.some(base => {
        const h = base.height;
        return h >= body * .85 && span.height <= h * .82 && Math.abs(span.x - base.end) <= h * .2 &&
          span.y - base.y >= h * .1 && span.y - base.y <= h * .6;
      }));
      if (raised) markers.set(label, markers.has(label) ? null : span);
    }
  }
  return pairs;
}

const superscript = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const subscript = '₀₁₂₃₄₅₆₇₈₉';

// A stacked equation can be extracted as a dozen short rows. Require a
// fraction bar or broken brackets in addition to the compact math block.
function fragmentedFormula(lines, i) {
  const fragment = line => line.value.length <= 48 && !/\p{L}{5}|^где(?:\s|$)/iu.test(line.value) &&
    !line.spans.some(span => span.table);
  if (!fragment(lines[i])) return;
  const close = (a, b) => a.y > b.y && a.y - b.y < Math.max(a.height, b.height);
  let first = i, last = i;
  while (first && fragment(lines[first - 1]) && close(lines[first - 1], lines[first])) first--;
  while (lines[last + 1] && fragment(lines[last + 1]) && close(lines[last], lines[last + 1])) last++;
  if (first === i || last === i) return;
  const block = lines.slice(first, last + 1);
  if (!block.some(line => /[⎛-⎭]|[—–−─_-]{3,}/u.test(line.value))) return;
  return [lines[first].start, lines[last].end];
}

// Superscripts often sort above the whole line and subscripts below it. Reattach
// short numeric spans only where the neighbouring glyphs meet in page space.
function scriptAt(lines, i, span) {
  const digits = span.text.trim();
  const degree = /^[оo°]$/u.test(digits);
  if (!degree && !/^[–−-]?\d{1,3}$/u.test(digits)) return;
  for (const row of [lines[i], lines[i - 1], lines[i + 1], lines[i + 2], lines[i - 2]]) {
    if (!row) continue;
    for (const base of row.spans) {
      const h = base.height;
      const dy = (span.y - base.y) / h;
      if (span.height > 0.82 * h || Math.abs(dy) < 0.07 || Math.abs(dy) > 0.6) continue;
      const letters = base.text.trim();
      const prefix = dy > 0 && Math.abs(base.x - span.end) <= h * 0.12 && /^\p{Lu}/u.test(letters);
      if (degree) {
        // A raised letter о is only a degree sign between a number and a temperature unit.
        if (prefix && /^[СCF](?!\p{L})/u.test(letters) && row.spans.some(s =>
          /\d$/u.test(s.text.trim()) && Math.abs(s.end - span.x) < h * 0.4)) {
          return { from: span.offset, to: span.offset + 1, prefix, at: base.offset, value: '°' };
        }
        continue;
      }
      if (!prefix && !(Math.abs(span.x - base.end) <= h * 0.12 && /[\p{L}\d]$/u.test(letters))) continue;
      const alphabet = dy > 0 ? superscript : subscript;
      const value = digits.replace(/./g, c => alphabet[c] ?? (dy > 0 ? '⁻' : '₋'));
      return { from: span.offset, to: span.offset + digits.length, prefix,
        at: prefix ? base.offset : base.offset + letters.length, value };
    }
  }
}

export function pageDetails(lines, height) {
  const tables = [], footnotes = [], formulas = [], scripts = [], diagramStarts = [];
  const bottom = (height || lines[0]?.y) / 4;
  const long = lines.filter(l => l.value.length > 24 && l.y > bottom).map(l => l.height).sort((a, b) => a - b);
  const body = long[Math.floor(long.length / 2)];
  const left = lines.reduce((min, line) => Math.min(min, line.spans[0].x), Infinity);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.spans.every(s => s.table)) {
      const previous = tables.at(-1);
      if (previous?.[1] === line.start - 1 && lines[i - 1].spans[0].table === line.spans[0].table) previous[1] = line.end;
      else {
        tables.push([line.start, line.end]);
        if (line.spans[0].diagram) diagramStarts.push(line.start);
      }
      continue;
    }
    const end = body > 0 ? footnoteEnd(lines, i, body, left, bottom) : undefined;
    if (end != null) {
      footnotes.push([line.start, lines[end].end]);
      i = end;
      continue;
    }
    if (line.value.includes('=') && line.start >= (formulas.at(-1)?.[1] ?? 0)) {
      const range = fragmentedFormula(lines, i);
      if (range) formulas.push(range);
    }
    for (const span of line.spans) {
      const script = scriptAt(lines, i, span);
      if (script) scripts.push(script);
    }
  }
  const noteMarkers = body > 0 ? pairedNotes(lines, body, left, bottom) : [];
  return { tables, footnotes, formulas, scripts, diagramStarts, noteMarkers };
}

export function scriptPieces(layout, start, end, omittedNotes, visible) {
  const events = [];
  // PDF extraction can put several raised references on their own row.
  // Drop only the markers of omitted notes, preserving all original offsets.
  const hidden = omittedNotes?.length ? new Set() : null;
  if (hidden) {
    for (const marker of layout.noteMarkers ?? []) {
      const from = Math.max(start, marker.from);
      const to = Math.min(end, marker.to);
      if (from >= to || !omittedNotes.some(([a]) => a === marker.note)) continue;
      hidden.add(marker.from);
      const previous = events.at(-1);
      if (previous && previous.skipTo < from && /^[ \t]+$/.test(layout.text.slice(previous.skipTo, from))) {
        previous.skipTo = to;
      } else events.push({ index: from, skipTo: to });
    }
    for (const event of events) {
      if (event.index > start && event.skipTo < end && layout.text[event.index - 1] === '\n' &&
          layout.text[event.skipTo] === '\n' && layout.text[event.index - 2] !== '-') event.skipTo++;
    }
  }
  for (const { from, to, at, prefix, value } of layout.scripts ?? []) {
    if (hidden?.has(from)) continue;
    const anchor = prefix ? at : at - 1;
    const here = from >= start && to <= end;
    const base = anchor >= start && anchor < end;
    // A hidden citation may separate the index from its unit in stream order.
    // Reattach it only when both survive within the same selection.
    if (here && (base || visible?.some(([a,b]) => a <= anchor && anchor < b))) {
      events.push({ index: from, skipTo: to });
    }
    if (base && (here || visible?.some(([a,b]) => a <= from && to <= b))) {
      events.push({ index: at, piece: { start: from, end: to, value, prefix } });
    }
  }
  const pieces = [];
  let cursor = start;
  for (const event of events.sort((a, b) => a.index - b.index)) {
    if (cursor < event.index) pieces.push({ start: cursor, end: event.index, value: layout.text.slice(cursor, event.index) });
    if (event.piece) pieces.push(event.piece);
    cursor = Math.max(cursor, event.skipTo ?? event.index);
  }
  if (cursor < end) pieces.push({ start: cursor, end, value: layout.text.slice(cursor, end) });
  return pieces;
}
