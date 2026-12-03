import { getDocument, GlobalWorkerOptions } from '../vendor/pdf.mjs';

const vendor = new URL('../vendor/', import.meta.url);
GlobalWorkerOptions.workerSrc = new URL('pdf.worker.mjs', vendor).href;

export function loadPdf(data) {
  return getDocument({
    data,
    cMapUrl: new URL('cmaps/', vendor).href,
    cMapPacked: true,
    standardFontDataUrl: new URL('standard_fonts/', vendor).href,
    iccUrl: new URL('iccs/', vendor).href,
    wasmUrl: new URL('wasm/', vendor).href,
    isEvalSupported: false,
    enableXfa: false,
  });
}
