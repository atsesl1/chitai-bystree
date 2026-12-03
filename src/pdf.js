import { loadPdf } from './pdf-backend.js';
import { pdfId } from './bookmark.js';
import { readPdfPage } from './pdf-text.js';

export function openPdf(name, buffer, knownId) {
  let loadingTask;
  let cancelled = false;
  const source = (async () => {
    if (cancelled) return null;
    const id = knownId ?? await pdfId(buffer).catch(() => null);
    if (cancelled) return null;
    loadingTask = loadPdf(new Uint8Array(buffer));
    const pdf = await loadingTask.promise;
    const pages = new Map();

    function getLayout(number) {
      if (!pages.has(number)) {
        const layout = pdf.getPage(number).then(async page => {
          const captions = [];
          const text = await readPdfPage(page, captions);
          return { text, captions };
        }).catch(error => {
          pages.delete(number);
          throw error;
        });
        pages.set(number, layout);
      }
      return pages.get(number);
    }

    return {
      id, title: name,
      count: pdf.numPages,
      pdf: true,
      getLayout,
      async getPage(number) { return (await getLayout(number)).text; },
    };
  })();
  return {
    source,
    cancel() {
      cancelled = true;
      loadingTask?.destroy().catch(() => {});
    },
  };
}
