import { newPlan } from './reading-plan.js';

export async function pdfId(buffer) {
  // Hash before PDF.js transfers the buffer to its worker.
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

const offset = value => Number.isSafeInteger(value) && value >= 0;
const pageNumber = (n, count) => Number.isInteger(n) && n >= 1 && n <= count;

function validRanges(map, count) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return false;
  return Object.entries(map).every(([key, ranges]) =>
    String(Number(key)) === key && pageNumber(Number(key), count) && Array.isArray(ranges) && ranges.length &&
    ranges.every((pair, i) => Array.isArray(pair) && pair.length === 2 && offset(pair[0]) && offset(pair[1]) &&
      pair[0] < pair[1] && (!i || ranges[i - 1][1] <= pair[0])));
}

function validScience(profile, count) {
  const point = p => p === null || (pageNumber(p?.page, count) && offset(p.offset));
  const ranges = map => map === null || validRanges(map, count);
  const { totals } = profile;
  return point(profile.intro) && point(profile.references) && ranges(profile.abstracts) && ranges(profile.joins) &&
    (profile.revision == null || profile.revision === 26) &&
    (profile.chapters == null || ranges(profile.chapters)) &&
    (profile.tables == null || ranges(profile.tables)) &&
    (profile.footnotes == null || ranges(profile.footnotes)) &&
    (profile.notes == null || ranges(profile.notes)) &&
    (profile.formulas == null || ranges(profile.formulas)) &&
    (profile.running == null || validRanges(profile.running, count)) &&
    (profile.illustrations == null || validRanges(profile.illustrations, count)) &&
    (profile.pageSplits == null || Object.entries(profile.pageSplits).every(([page, s]) =>
      pageNumber(Number(page), count - 1) && offset(s?.offset) && offset(s.from) && offset(s.until) && s.from < s.until)) &&
    (profile.citations == null || ranges(profile.citations)) &&
    (profile.scripts == null || typeof profile.scripts === 'boolean') &&
    (profile.fiction == null || typeof profile.fiction === 'boolean') &&
    (totals == null || (Array.isArray(totals) && totals.length === count + 1 && totals[0] === 0 &&
      totals.every((value, i) => offset(value) && (!i || totals[i - 1] <= value)))) &&
    ['keep', 'sources', 'all'].includes(profile.before?.brackets) &&
    typeof profile.before.captions === 'boolean' && typeof profile.before.headers === 'boolean';
}

function validPlan(plan, count) {
  return plan && ['book', 'fragments'].includes(plan.mode) && pageNumber(plan.startPage, count) &&
    offset(plan.startOffset) && ['keep', 'sources', 'all'].includes(plan.brackets) &&
    typeof plan.captions === 'boolean' && (plan.headers === undefined || typeof plan.headers === 'boolean') &&
    validRanges(plan.include, count) && validRanges(plan.omit, count) &&
    (plan.mode !== 'fragments' || Object.keys(plan.include).length > 0);
}

export function openBookmark(id, count, storage, onWriteError, onConflict) {
  const key = 'chitai:bookmark:v1:' + id;
  let plan = newPlan();
  let position = null;
  let needsRecount = false;
  let writeWarningShown = false;
  let stale = false;
  let raw = storage.getItem(key);
  let savedPlanJSON;
  if (raw) {
    let record;
    try { record = JSON.parse(raw); } catch { /* A damaged entry affects only this book. */ }
    if (validPlan(record?.plan, count)) {
      savedPlanJSON = JSON.stringify(record.plan);
      plan = { ...newPlan(), ...record.plan };
      // The old extract shared its PDF offsets with the book, but not its word counts.
      if (plan.science && typeof plan.science === 'object') {
        needsRecount = plan.mode === 'book' && !!plan.science.theory;
        delete plan.science.theory;
        if (needsRecount) delete plan.science.totals;
      }
      if (plan.science != null && !validScience(plan.science, count)) plan.science = null;
      const p = record.position;
      if (p && pageNumber(p.page, count) && offset(p.word) && typeof p.finished === 'boolean') position = p;
      if (needsRecount && position) {
        position.finished = false;
        delete position.fraction;
        delete position.remainingWords;
      }
    }
  }
  // Compare only if another window wrote since our last checkpoint. A changed
  // plan invalidates both the cached filters and the positions derived from them.
  let planJSON = JSON.stringify(plan);
  function write(next) {
    if (stale) return false;
    position = next;
    try {
      const current = storage.getItem(key);
      if (current !== raw && JSON.stringify(JSON.parse(current)?.plan) !== savedPlanJSON) {
        stale = true;
        onConflict?.();
        return false;
      }
      const value = '{"plan":' + planJSON + ',"position":' + JSON.stringify(next) + '}';
      storage.setItem(key, value);
      raw = value;
      savedPlanJSON = planJSON;
      writeWarningShown = false;
    } catch {
      if (!writeWarningShown) onWriteError?.();
      writeWarningShown = true;
    }
  }
  return {
    get existing() { return !!raw; },
    get stale() { return stale; },
    needsRecount: needsRecount && !!plan.science,
    get plan() { return plan; },
    get position() { return position; },
    setPlan(next, anchor = null) {
      if (stale) return false;
      plan = next;
      planJSON = JSON.stringify(next);
      return write(anchor);
    },
    savePosition: write,
  };
}
