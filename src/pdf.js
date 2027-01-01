import { loadPdf } from './pdf-backend.js';
import { pdfId } from './bookmark.js';
import { marginRanges, readPdfPage } from './pdf-text.js';
import { outlineEntries } from './chapters.js';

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

    function readLayout(number) {
      if (!pages.has(number)) {
        const layout = pdf.getPage(number).then(async page => {
          const captions = [];
          const layout = { captions, tables: [], footnotes: [], scripts: [] };
          layout.text = await readPdfPage(page, captions, layout);
          return layout;
        }).catch(error => {
          pages.delete(number);
          throw error;
        });
        pages.set(number, layout);
      }
      return pages.get(number);
    }

    async function getLayout(number, margins = false) {
      const layout = await readLayout(number);
      if (margins && !layout.headers) {
        const neighbours = await Promise.all([-6, -4, -2, -1, 1, 2, 4, 6]
          .filter(delta => number + delta > 0 && number + delta <= pdf.numPages)
          .map(async delta => ({ delta, text: (await readLayout(number + delta).catch(() => null))?.text ?? '' })));
        layout.headers = marginRanges(layout.text, neighbours, layout.footer);
      }
      return layout;
    }

    async function suggestTitle() {
      const title = (await pdf.getMetadata().catch(() => null))?.info?.Title?.trim();
      if (title && title.length < 230 && !/^(?:untitled|без названия|microsoft word)|\.(?:docx?|pdf)$/i.test(title)) return title;
      const first = await readLayout(1);
      if (!first.text && pdf.numPages > 1) return (await readLayout(2)).title;
      return first.title;
    }

    return {
      id, title: name,
      count: pdf.numPages,
      pdf: true,
      getLayout, suggestTitle,
      getOutline: isCurrent => outlineEntries(pdf, isCurrent),
      async renderPage(number, canvas) {
        const page = await pdf.getPage(number);
        const { width, height } = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(1400 / width, 2048 / height) });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvas, viewport }).promise;
      },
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
