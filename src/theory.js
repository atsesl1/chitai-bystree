// Only offer an extract for explicitly delimited teaching material. Every work
// must have both a theory section and an identifiable transition to practice.
const work = /^(?:лабораторная|практическая) работа\s*(?:№\s*)?([1-9]\d{0,2})(?:[.):–—-]|\s+[–—-]|$)/iu;
const preliminaries = /^(?:цель|задачи|задание|оборудование|материалы и оборудование)(?:[.:\s]|$)/iu;
const theory = /^(?:(?:краткие )?теоретические (?:сведения|основы)|теоретическая часть)(?:[.:]\s*|$)/iu;
const practice = /^(?:(?:ход|порядок|методика) (?:выполнения )?(?:(?:лабораторной|практической) )?работы|практическая часть|контрольные вопросы|задания для самостоятельной работы|форма отч[её]та)(?:[.:\s]|$)/iu;
const instructions = /^(?:для (?:осуществления )?работы с (?:данной )?(?:базой данных|программой)|в состав меню |(?:\d+[.)]\s*)?(?:щ[её]лкните|нажмите|выберите .*меню|запустите программу))/iu;

// Exclude short sequences of menu directions embedded in a conceptual section.
function select(ranges, page, text, from, to) {
  const block = text.slice(from, to);
  let hasText = false;
  function add(a, b) {
    const part = block.slice(a, b);
    if (!part.trim()) return;
    if (/\p{L}/u.test(part)) hasText = true;
    (ranges[page] ??= []).push([from + a + part.search(/\S/u), from + a + part.trimEnd().length]);
  }
  let start = 0;
  if (/меню/iu.test(block)) {
    for (const { 0: sentence, index } of block.matchAll(/[^.!?]+[.!?]?/gu)) {
      if (!/(?:главного меню|раскрывается меню|выберите .*меню|форму для (?:просмотра|заполнения|ввода))/iu.test(sentence)) continue;
      add(start, index);
      start = index + sentence.length;
    }
  }
  add(start, block.length);
  return hasText;
}

export function theoryRanges(texts) {
  if (!texts.some(text => /(?:лабораторная|практическая) работа/iu.test(text))) return null;
  const ranges = {};
  let phase = '';
  let lastWork = 0;
  let titleRows;
  let hasBody;
  for (const [index, text] of texts.entries()) {
    if (!text) continue;
    if (!phase && (/^\s*(?:оглавление|содержание)\s*$/imu.test(text) ||
      (text.match(/(?:[.…]\s*){3}\d+\s*$/gmu) ?? []).length >= 2)) continue;
    let start = phase === 'theory' || phase === 'title' ? 0 : null;
    function close(end) {
      if (start === null) return;
      const selected = select(ranges, index + 1, text, start, end);
      if (phase === 'theory' && selected) hasBody = true;
      start = null;
    }
    for (const row of text.matchAll(/\S[^\r\n]*/gu)) {
      const line = row[0].trimEnd();
      const heading = work.exec(line);
      if (heading) {
        if (phase || (lastWork && Number(heading[1]) !== lastWork + 1)) return null;
        lastWork = Number(heading[1]);
        phase = 'title';
        start = row.index;
        titleRows = 1;
        hasBody = false;
        continue;
      }
      if (!phase) continue;
      const section = theory.exec(line);
      if (section) {
        if (phase !== 'title' && phase !== 'setup') return null;
        close(row.index);
        phase = 'theory';
        start = row.index + section[0].length;
      } else if (practice.test(line)) {
        close(row.index);
        if (!hasBody) return null;
        phase = '';
      } else if (phase === 'title') {
        if (preliminaries.test(line)) {
          close(row.index);
          phase = 'setup';
        } else if (++titleRows > 4) return null;
      } else if (phase === 'theory' && instructions.test(line)) {
        close(row.index);
        phase = 'steps';
      } else if (phase === 'steps' && /^база данных [^.;]{1,120}\.(?: |$)/iu.test(line)) {
        // A new data definition can sit between two sets of software instructions.
        phase = 'theory';
        start = row.index;
      }
    }
    close(text.length);
  }
  return !phase && lastWork ? ranges : null;
}

