// One key per source position keeps edits to different marks independent across windows.
export function createMarks(storage, id, count, onError) {
  const prefix = 'chitai:marks:v1:' + id + ':';
  const keyOf = mark => prefix + mark.page + ':' + mark.offset;
  const invalid = 'Не удалось прочитать одну из закладок. Остальные доступны.';
  const temporary = 'Изменения закладок доступны только до закрытия книги.';
  const conflict = 'Закладка изменилась в другом окне. Проверьте обновлённый список.';
  const drafts = new Map();
  let saved = new Map();
  if (!id) storage = null;

  function fail(message) {
    onError?.(message);
    return false;
  }

  function clean(mark, title = mark?.title) {
    if (!Number.isSafeInteger(mark?.page) || mark.page < 1 || mark.page > count ||
      !Number.isSafeInteger(mark.offset) || mark.offset < 0 ||
      !Number.isSafeInteger(mark.word) || mark.word < 0 ||
      typeof title !== 'string' || !title.trim() || title.trim().length > 160) return null;
    return { page: mark.page, offset: mark.offset, word: mark.word, title: title.trim() };
  }

  function decode(key, raw) {
    if (raw === null) return null;
    try {
      const mark = clean(JSON.parse(raw));
      if (mark && keyOf(mark) === key) return mark;
    } catch {}
    fail(invalid);
  }

  function list() {
    if (storage) {
      const current = new Map();
      try {
        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          if (!key?.startsWith(prefix)) continue;
          current.set(key, storage.getItem(key));
        }
        saved = current;
      } catch {
        fail('Хранилище недоступно. Показаны закладки из памяти.');
      }
    }
    const records = new Map(saved);
    for (const [key, draft] of drafts) records.set(key, draft.mark);
    return Array.from(records, ([key, raw]) => decode(key, raw)).filter(Boolean)
      .sort((a, b) => a.page - b.page || a.offset - b.offset);
  }

  function write(mark, next, adding = false) {
    if (!mark) return fail('Проверьте место и название закладки. Допустимо до 160 символов.');
    const key = keyOf(mark);
    const draft = drafts.get(key);
    let raw = saved.get(key) ?? null;
    let writable = !!storage;
    if (storage) {
      try { raw = storage.getItem(key); } catch { writable = false; }
    }
    const current = decode(key, draft ? draft.mark : raw);
    if (current === undefined) return false;
    if (draft && raw !== draft.base) {
      drafts.delete(key);
      return fail(conflict);
    }
    if (adding && current) return fail('На этом месте уже есть закладка.');
    if (!adding && (current?.title !== mark.title || current.word !== mark.word)) return fail(conflict);
    const value = next ? JSON.stringify(next) : null;
    if (writable) {
      try {
        if (value) storage.setItem(key, value);
        else storage.removeItem(key);
        drafts.delete(key);
        if (value) saved.set(key, value);
        else saved.delete(key);
        return true;
      } catch {}
    }
    drafts.set(key, { base: raw, mark: value });
    return fail(temporary);
  }

  return {
    list,
    add(mark) {
      const next = clean(mark);
      return write(next, next, true);
    },
    rename(mark, title) {
      const next = clean(mark, title ?? '');
      if (!next) return fail('Введите название закладки длиной до 160 символов.');
      return write(clean(mark), next);
    },
    remove(mark) { return write(clean(mark), null); },
  };
}
