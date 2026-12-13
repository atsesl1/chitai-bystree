// Keep the user's PDFs separate from the versioned app shell. Listing books reads only metadata.
let connection;

function database() {
  if (!connection) {
    connection = new Promise((resolve, reject) => {
      const open = indexedDB.open('chitai:library:v1', 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore('books', { keyPath: 'id' });
        open.result.createObjectStore('pdfs');
      };
      open.onsuccess = () => {
        const db = open.result;
        db.onversionchange = () => { db.close(); connection = null; };
        db.onclose = () => { connection = null; };
        resolve(db);
      };
      open.onerror = () => reject(open.error);
    }).catch(error => { connection = null; throw error; });
  }
  return connection;
}

async function transaction(stores, mode, run) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let request;
    tx.oncomplete = () => resolve(request?.result);
    tx.onabort = () => reject(tx.error ?? new Error('Library transaction aborted'));
    try { request = run(tx); }
    catch (error) { tx.abort(); reject(error); }
  });
}

export async function listBooks() {
  let copies;
  const books = await transaction(['books', 'pdfs'], 'readonly', tx => {
    copies = tx.objectStore('pdfs').getAllKeys();
    return tx.objectStore('books').getAll();
  });
  const available = new Set(copies.result);
  for (const book of books) book.missing = !available.has(book.id);
  return books.sort((a, b) => b.opened - a.opened || a.name.localeCompare(b.name));
}

export async function readBook(id) {
  const bytes = await transaction('pdfs', 'readonly', tx => tx.objectStore('pdfs').get(id));
  if (!bytes?.byteLength) throw new DOMException('Missing offline copy', 'NotFoundError');
  return bytes;
}

export function saveBook(book, bytes) {
  return transaction(['books', 'pdfs'], 'readwrite', tx => {
    const books = tx.objectStore('books');
    const found = books.get(book.id);
    found.onsuccess = () => {
      // Re-import also repairs a missing or damaged copy without losing the custom title.
      tx.objectStore('pdfs').put(bytes, book.id);
      if (!found.result || found.result.opened <= book.opened) books.put({ ...found.result, ...book });
    };
  });
}

export function updateBook(id, changes) {
  return transaction('books', 'readwrite', tx => {
    const books = tx.objectStore('books');
    const found = books.get(id);
    found.onsuccess = () => {
      if (found.result) books.put({ ...found.result, ...changes,
        opened: Math.max(changes.opened ?? 0, found.result.opened) });
    };
  });
}

export function removeBook(id) {
  return transaction(['books', 'pdfs'], 'readwrite', tx => {
    tx.objectStore('books').delete(id);
    tx.objectStore('pdfs').delete(id);
  });
}
