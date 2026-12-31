import { pageTokens, wordsFrom } from './text.js';
import { scriptPieces } from './pdf-blocks.js';
import { hyphenJoins } from './hyphens.js';

export function newPlan() {
  return { mode: 'book', startPage: 1, startOffset: 0, include: {}, omit: {}, brackets: 'keep', captions: false, headers: false, science: null };
}

export function introEnd(text) {
  const heading = /(?:^|\n)[ \t]*(?:введение|introduction)[ \t]*\r?\n\s*/iu.exec(text);
  return heading ? heading.index + heading[0].length : -1;
}

export function mergeRanges(ranges) {
  const merged = [];
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else if (end > start) merged.push([start, end]);
  }
  return merged;
}

function illustrationPointer(inner) {
  const ref = /^(?:(?:см\.|see)\s*)?(рис\.|рисунок|табл\.|таблица|figs?\.|figures?|tables?)(.*)$/isu.exec(inner.trim());
  if (!ref) return false;
  if (!ref[2]) return /^табл\.$/iu.test(ref[1]);
  // Only a list of labels, never an observation, measurement or date.
  return ref[2].split(/[,;–—-]|\s(?:и|and)\s/iu).every(part => /^\d{1,3}(?:\.\d{1,3})*[а-яёa-z]?$/iu.test(part.trim()));
}

const measurement = /[%°=±]|\d\s*(?:мм|см|кг|нм|мг|мл|м|г\/кг|mm|cm|kg|nm|mg|ml|m|g\/kg)(?!\p{L})/iu;

export function bracketRanges(text, mode, scientific = false) {
  const ranges = [];
  if (mode === 'keep') return ranges;
  if (scientific) {
    // Restrict numeric citations to positive reference numbers, not measurements or chemical notation.
    for (const match of text.matchAll(/\[([^\[\]]{1,600})\]/gu)) {
      const inner = match[1].trim();
      const before = text.slice(Math.max(0, match.index - 55), match.index);
      const named = /^\p{Lu}[\p{L}\s.,'’…–-]+(?:(?:\(\p{Lu}{2,8}\))?,\s*|(?:et\s+al|и\s+др)\.?\s+)(?:18|19|20)\d{2}[a-zа-я]?(?:$|[;,:])/u.test(inner);
      const year = /^(?:18|19|20)\d{2}$/.test(inner) && /\p{Lu}\p{Ll}{2,}\s+$/u.test(before);
      const numeric = /^[1-9]\d{0,2}(?:\s*[,;–—-]\s*[1-9]\d{0,2})*(?:,\s*[сp]\.\s*\d+(?:[–-]\d+)?)?$/iu.test(inner);
      if ((!named && !year && !numeric) || measurement.test(inner)) continue;
      if (/(?:[=<>±+*/]|(?:интервал|отрезок|диапазон|массив|вектор)\p{L}*)\s*$/iu.test(before)) continue;
      if (/\p{N}$/u.test(before) || /^\s*(?:%|°|(?:мм|см|кг|нм|мг|мл|м|г)(?!\p{L}))/iu.test(text.slice(match.index + match[0].length))) continue;
      ranges.push([match.index, match.index + match[0].length]);
    }
  }
  const stack = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') stack.push(i);
    if (text[i] !== ')' || !stack.length) continue;
    const start = stack.pop();
    const inner = text.slice(start + 1, i);
    const citation = scientific
      ? /\p{Lu}[\p{Ll}’'-]+(?:\s+(?:et\s+al\.?|и\s+др\.?|(?:\p{Lu}\.\s*){1,2}))?,?\s*(?:18|19|20)\d{2}(?:[a-zа-я]?)(?=$|[,;:\s])/u.test(inner)
      : /\p{Lu}[\p{L}’'-]+(?:\s+(?:et\s+al\.?|и\s+др\.?))?,?\s+(?:18|19|20)\d{2}(?!\d)/u.test(inner);
    if (mode === 'all' || (scientific && illustrationPointer(inner)) || (citation && !(scientific && measurement.test(inner)))) {
      ranges.push([start, i + 1]);
    }
  }
  return ranges;
}

export function bookStart(plan) {
  return plan.science?.intro ?? { page: plan.startPage, offset: plan.startOffset };
}

// Recognize a single author/year citation broken precisely at a page edge.
// Store only the two source ranges so the same bookmark works after reopening.
export function splitCitations(layouts) {
  const ranges = {};
  for (let i = 1; i < layouts.length; i++) {
    const left = layouts[i - 1], right = layouts[i];
    const end = left.headers?.find(([,b]) => b === left.text.length)?.[0] ?? left.text.length;
    const start = right.headers?.find(([a]) => !a)?.[1] ?? 0;
    const head = /\[\p{Lu}[\p{L}’'-]{1,60}\s*$/u.exec(left.text.slice(0, end));
    if (!head) continue;
    const tail = /^(?:et al|и др)\.?,?\s+(?:18|19|20)\d{2}[a-zа-я]?\][,.;:]?/iu.exec(right.text.slice(start));
    if (tail) {
      (ranges[i] ??= []).push([head.index, head.index + head[0].trimEnd().length]);
      (ranges[i + 1] ??= []).push([start, start + tail[0].length]);
    }
  }
  return ranges;
}

export function includesPage(plan, page) {
  if (plan.mode === 'fragments') return Boolean(plan.include[page]?.length);
  const end = plan.science?.references;
  return page >= bookStart(plan).page && (!end || page < end.page || (page === end.page && end.offset > 0));
}

function preparedGroups({ text, captions = [], headers = [], runningEnd = 0 }, page, plan) {
  if (!includesPage(plan, page)) return [];
  const first = bookStart(plan);
  const last = plan.science?.references;
  const start = page === first.page ? first.offset : 0;
  const end = page === last?.page ? last.offset : text.length;
  const chosen = plan.mode === 'fragments' ? plan.include[page] : [[start, end]];
  const gaps = mergeRanges([
    ...(plan.mode === 'book' ? plan.omit[page] ?? [] : []),
    ...(plan.captions ? captions : []),
    ...(plan.headers ? headers.filter(([a,b]) => !plan.science?.fiction ||
      (a === 0 ? b <= runningEnd : /^\d{1,3}$/.test(text.slice(a,b)))) : []),
    ...(plan.headers && plan.science?.fiction ? plan.science.running?.[page] ?? [] : []),
    ...(plan.mode === 'book' ? plan.science?.abstracts?.[page] ?? [] : []),
    ...(plan.mode === 'book' ? plan.science?.chapters?.[page] ?? [] : []),
    ...(plan.mode === 'book' ? plan.science?.tables?.[page] ?? [] : []),
    ...(plan.mode === 'book' ? plan.science?.formulas?.[page] ?? [] : []),
    ...(plan.mode === 'book' ? plan.science?.notes?.[page] ?? [] : []),
    ...(plan.mode === 'book' ? plan.science?.footnotes?.[page] ?? [] : []),
    ...(plan.mode === 'book' ? plan.science?.illustrations?.[page] ?? [] : []),
    ...(plan.mode === 'book' && plan.brackets !== 'keep' ? plan.science?.citations?.[page] ?? [] : []),
    ...bracketRanges(text, plan.brackets, !!plan.science),
  ]);
  return chosen.map(([start, end]) => {
    const parts = [];
    let cursor = start;
    end = Math.min(end, text.length);
    for (const [from, to] of gaps) {
      if (to <= cursor) continue;
      if (from >= end) break;
      if (from > cursor) parts.push([cursor, from]);
      cursor = Math.max(cursor, to);
    }
    if (cursor < end) parts.push([cursor, end]);
    return parts;
  });
}

export function preparedRanges(layout, page, plan) {
  return preparedGroups(layout, page, plan).flat();
}

// Attach the second half of a split word to its first PDF offset. Both
// pages derive the same decision from the visible ranges, even after undo.
export function pageJoin(left, right, page, plan, confirm) {
  if (!left || !right || !plan.science?.joins || plan.mode !== 'book') return;
  const end = preparedRanges(left, page, plan).findLast(range => /\S/u.test(left.text.slice(...range)));
  if (!end) return;
  const a = /([\p{L}]+)([-‐‑\u00ad]?)\s*$/u.exec(left.text.slice(...end));
  if (!a || plan.omit[page]?.some(([, to]) => to > end[0] + a.index)) return;
  const offset = end[0] + a.index;
  const verified = plan.science.pageSplits?.[page];
  if ((confirm && a[2]) || (!a[2] && !confirm && verified?.offset !== offset)) return;
  const start = preparedRanges(right, page + 1, plan).find(range => /\S/u.test(right.text.slice(...range)));
  if (!start) return;
  const b = /^\s*((\p{Ll}+)[,.;:!?»”…)"]*)(?=\s|$)/u.exec(right.text.slice(...start));
  if (!b || plan.omit[page + 1]?.some(([from]) => from < start[0] + b[0].length)) return;
  const until = start[0] + b[0].length;
  const from = until - b[1].length;
  // A note or a running title may interrupt a word. Never bridge substantive omissions.
  for (const ranges of [plan.science.tables, plan.science.formulas, plan.science.chapters,
    plan.science.abstracts, plan.science.notes, plan.captions && { [page]: left.captions, [page + 1]: right.captions }]) {
    if (ranges?.[page]?.some(([i]) => i >= offset) || ranges?.[page + 1]?.some(([,j]) => j <= from)) return;
  }
  let cut = offset + a[1].length;
  if (a[2]) {
    const [join] = hyphenJoins(a[0].trim() + '\n' + b[1]);
    if (!join) return;
    cut = offset + join[0];
  } else if (confirm ? !confirm(a[1], b[2]) : verified.until !== until || verified.from !== from) return;
  return { offset, cut, tail: b[1], from, until };
}

export async function readingLayout(pdf, page, plan, headers = !!plan.headers) {
  const layout = await pdf.getLayout(page, headers);
  if (!plan.science?.joins || plan.mode !== 'book') return layout;
  const nearby = async n => {
    if (n > 0 && n <= pdf.count) {
      try { return await pdf.getLayout(n, headers); } catch { /* Let the player report errors on that page. */ }
    }
  };
  const [previous, next] = await Promise.all([nearby(page - 1), nearby(page + 1)]);
  return { ...layout, previous, next };
}

export function preparedText(layout, page, plan, offsets, continuations) {
  // Keep the PDF coordinates. A decorative line becomes a paragraph pause in the player.
  if (plan.science?.fiction && plan.mode === 'book' && /[….*]/u.test(layout.text)) {
    const text = layout.text.replace(/^[ \t]*(?:(?:\*[ \t]*){3}|(?:[.…][ \t]*){5,})$/gmu, s => ' '.repeat(s.length));
    if (text !== layout.text) layout = { ...layout, text };
  }
  const joins = plan.science?.joins?.[page] ?? [];
  const before = pageJoin(layout.previous, layout, page - 1, plan);
  const after = pageJoin(layout, layout.next, page, plan);
  const notes = plan.science?.fiction && plan.mode === 'book' ? plan.science.footnotes?.[page] : undefined;
  return preparedGroups(layout, page, plan).map(parts => {
    // Only join inside a continuous selection. Neither a manual omission nor a filter may glue two words.
    const positions = [];
    const prefixes = new Set();
    const joined = new Set();
    function piece(from, to) {
      const scripted = plan.science?.scripts && (layout.scripts?.length || notes?.length && layout.noteMarkers?.length);
      const spans = scripted ? scriptPieces(layout, from, to, notes, parts) :
        [{ start: from, value: layout.text.slice(from, to) }];
      let text = spans.map(span => span.value).join('');
      // Reattaching an index can uncover a line break previously split by a stray digit.
      const breaks = scripted && plan.science.joins && text.includes('-\n\n')
        ? hyphenJoins(text.replace(/-\n\n/gu, '- \n')).filter(([a,b]) => text.slice(a,b).includes('\n\n')) : [];
      if (offsets) {
        let pos = 0;
        for (const {start, value, prefix} of spans) {
          for (let k = 0; k < value.length; k++, pos++) {
            if (/[\s\u00ad]/.test(value[k]) || breaks.some(([a]) => a === pos)) continue;
            if (prefix) prefixes.add(start + k);
            positions.push(start + k);
          }
        }
      }
      for (const [a,b] of breaks.reverse()) text = text.slice(0, a) + text.slice(b);
      return text;
    }
    let result = parts.map(([start, end]) => {
      if (before) start = Math.max(start, before.until);
      if (after) end = Math.min(end, after.cut);
      if (start >= end) return '';
      let cursor = start;
      let value = '';
      for (const [a, b] of joins) {
        if (a <= cursor || b >= end || !/^[-\u2010\u2011\u00ad]?[ \t\u00a0]*\r?\n[ \t\u00a0]*$/.test(layout.text.slice(a, b))) continue;
        value += piece(cursor, a);
        joined.add(b);
        cursor = b;
      }
      return value + piece(cursor, end);
    })
      .join(' ').replace(plan.science ? /\s+([,.;:!?])/gu : /[^\S\n]+([,.;:!?])/gu, '$1').trim();
    // Keep operators and units with the terms they qualify instead of flashing a lone sign.
    if (plan.science?.scripts) {
      result = result.replace(/[\u0002\u0003]/gu, '•').replace(/([«([])\s+(?=\S)/gu, '$1')
        .replace(/(\d)\s+([%‰])/gu, '$1$2')
        .replace(/(\S)[ \t]+([–—])(?=\s)/gu, '$1$2')
        .replace(/^([–—•▪])[ \t]+(?=\S)/gmu, '$1')
        .replace(/(\S)[ \t]+([/<>])[ \t]+(?=\S)/gu, '$1$2')
        .replace(/([<>№])[ \t]+(?=\d)/gu, '$1');
    }
    if (offsets) {
      // The base letter anchors a word even when a superscript moves in front of it.
      let i = 0;
      for (const word of wordsFrom(result)) {
        let anchor = i;
        if (continuations && (joined.size || plan.science?.scripts)) {
          for (let j = i; j < i + word.length; j++) {
            if (prefixes.has(positions[j]) && anchor === j && j + 1 < i + word.length) anchor++;
            if (joined.has(positions[j]) || plan.science?.scripts && (j > i || prefixes.has(positions[j]))) {
              continuations.set(positions[j], offsets.length);
            }
          }
        }
        offsets.push(positions[anchor]);
        i += word.length;
      }
    }
    return after ? result + after.tail : result;
  }).filter(Boolean).join('\n');
}

export function joinedAnchor(layout, page, plan, position) {
  if (!position || page <= 1 || !Number.isSafeInteger(position.offset)) return position;
  const join = pageJoin(layout.previous, layout, page - 1, plan);
  return join && position.offset >= join.from && position.offset < join.until
    ? { ...position, page: page - 1, offset: join.offset } : position;
}

export function plannedSource(pdf, plan) {
  const selected = plan.mode === 'fragments' ? Object.keys(plan.include).map(Number) : null;
  const firstPage = selected ? selected[0] : bookStart(plan).page;
  const end = !selected && plan.science?.references;
  const lastPage = end ? end.page - Number(!end.offset) : pdf.count;
  const prepared = Boolean(plan.science || selected || firstPage !== 1 || plan.startOffset || plan.headers ||
    plan.captions || plan.brackets !== 'keep' || Object.keys(plan.omit).length);

  async function getPage(page, offsets, continuations) {
    if (!includesPage(plan, page)) return '';
    const layout = await readingLayout(pdf, page, plan);
    if (prepared) return preparedText(layout, page, plan, offsets, continuations);
    // Preserve the exact tokenization of unfiltered 1.x bookmarks.
    if (offsets) {
      for (const match of layout.text.matchAll(/\S+/gu)) {
        if (/[^\u00ad]/u.test(match[0])) offsets.push(match.index);
      }
    }
    return layout.text;
  }

  async function readWords(page) {
    const offsets = [];
    const continuations = new Map();
    const content = await getPage(page, offsets, continuations);
    return { ...pageTokens(content), offsets, continuations };
  }

  // Sample the body once, so a sparse title page doesn't set the pace for a long book.
  async function typicalPage() {
    const counts = [];
    for (const part of [0.25, 0.5, 0.75]) {
      const number = firstPage + Math.floor((lastPage - firstPage) * part);
      const data = await readWords(number).catch(() => null);
      if (data?.tokens.length) counts.push(data.tokens.length);
    }
    return counts.sort((a, b) => a - b)[Math.floor(counts.length / 2)];
  }
  let typical;
  let selection;
  async function measureSelection() {
    const pages = new Map();
    let total = 0;
    for (const number of selected) {
      // Bad pages should surface at their own position, not block the rest of the selection.
      const data = await readWords(number).catch(error => ({ tokens: [], error }));
      data.before = total;
      total += data.tokens.length;
      pages.set(number, data);
    }
    for (const data of pages.values()) data.total = total;
    return pages;
  }
  return {
    title: pdf.title, count: pdf.count, pdf: true, prepared, firstPage, lastPage, getPage, scientific: !!plan.science,
    renderPage: pdf.renderPage,
    async anchor(position) {
      if (!plan.science?.joins || plan.mode !== 'book' || !(position?.page > 1)) return position;
      try {
        return joinedAnchor(await readingLayout(pdf, position.page, plan), position.page, plan, position);
      } catch {
        return position; // Let the player report an unreadable page.
      }
    },
    includesPage: page => includesPage(plan, page),
    async getWords(page) {
      if (!selected) {
        const data = await readWords(page);
        const totals = plan.science?.totals;
        if (totals && totals[page] - totals[page - 1] === data.tokens.length) {
          return { ...data, before: totals[page - 1], total: totals.at(-1) };
        }
        if (lastPage - firstPage > 10 && data.tokens.length && page < lastPage) {
          typical ??= typicalPage();
          data.typical = await typical;
        }
        return data;
      }
      selection ??= measureSelection();
      const data = (await selection).get(page);
      if (data.error) {
        selection = null;
        throw data.error;
      }
      return data;
    },
  };
}
