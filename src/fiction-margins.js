// Scanned books often put the printed page number and the running title on
// the same line. Require a gap and a series of matching printed page offsets.
export function fictionMargins(layouts) {
  const ranges = {};
  const headings = new Map();
  const signatures = [];
  for (const [i, { text, runningEnd }] of layouts.entries()) {
    const line = text.split('\n', 1)[0];
    if (line && runningEnd === line.length + 1 && line.length <= 78) {
      const m = /^(?:(\d{1,3})\s+(.+)|(.+?)\s+(\d{1,3})[-.]?)$/u.exec(line);
      if (m) {
        const label = (m[2] ?? m[3]).replace(/[^\p{L}]/gu, '').toLowerCase();
        if (label.length >= 5 && !/^(?:глава|часть|chapter|книга|письмо|сцена|сонет|соната|стихотворение|рассказ|сказка|действие|явление|песня|картина|sonnet|scene)$/u.test(label)) {
          // OCR can distort one or both initials in a byline. Match the
          // byline format only when its numbering and margin gap also match.
          const byline = /^\d{1,3} \p{Lu}[.,] \p{Lu}[.,] \p{Lu}\p{Ll}{3,}$/u.test(line);
          const key = [byline ? 'initials' : label, Number(m[1] ?? m[4]) - i, !!m[1]].join(':');
          if (!headings.has(key)) headings.set(key, []);
          headings.get(key).push([i + 1, runningEnd]);
        }
      }
    }
    const last = text.slice(text.lastIndexOf('\n') + 1);
    const mark = /^\.?(\d{1,2})(?:\*| (.{5,60}))$/u.exec(last);
    if (mark && last.length < text.length) signatures.push({ i, last, n: Number(mark[1]), title: mark[2] });
  }
  const titles = new Set();
  for (const [key, entries] of headings) {
    if (entries.length < 3) continue;
    titles.add(key.split(':')[0]);
    for (const [page, length] of entries) ranges[page] = [[0, length]];
  }
  // A printer's signature (e.g. "3 Title", then "3*" two pages later)
  // isn't a footnote. Do not remove isolated asterisks or numbered verse.
  for (const mark of signatures) {
    if (!mark.title || !titles.has(mark.title.replace(/[^\p{L}]/gu, '').toLowerCase())) continue;
    const pair = signatures.find(s => s.i === mark.i + 2 && !s.title && s.n === mark.n);
    if (!pair) continue;
    for (const { i, last } of [mark, pair]) {
      const end = layouts[i].text.length;
      (ranges[i + 1] ??= []).push([end - last.length, end]);
    }
  }
  return ranges;
}
