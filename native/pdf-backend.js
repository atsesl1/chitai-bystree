import { getDocument } from 'pdfjs-dist/legacy/build/pdf.min.mjs';
import { WorkerMessageHandler } from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs';
import assets from 'reader:pdf-assets';

// A file URL has an opaque origin in WebKit. Use PDF.js's in-process worker so
// opening the standalone file does not depend on cross-origin worker loading.
globalThis.pdfjsWorker = { WorkerMessageHandler };

class EmbeddedDataFactory {
  async fetch({ kind, filename }) {
    const asset = assets[kind + '/' + filename];
    if (!asset) throw new Error('Missing PDF resource: ' + filename);
    return Uint8Array.from(atob(asset), character => character.charCodeAt(0));
  }
}

export function loadPdf(data) {
  return getDocument({
    data,
    cMapUrl: 'embedded-cmaps/',
    cMapPacked: true,
    standardFontDataUrl: 'embedded-fonts/',
    wasmUrl: 'embedded-wasm/',
    useWorkerFetch: false,
    BinaryDataFactory: EmbeddedDataFactory,
    isEvalSupported: false,
    enableXfa: false,
  });
}
