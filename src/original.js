import { element } from './dom.js';

// Browse the original PDF independently of the reading plan and its bookmark.
export function showOriginal(pdf, number) {
  const get = key => document.getElementById('original-' + key);
  const dialog = get('dialog');
  const title = get('title');
  const image = get('image');
  const prev = get('prev');
  const next = get('next');
  const zoom = get('zoom');
  const retry = get('retry');
  const status = dialog.querySelector('[role=status]');
  const controller = new AbortController();
  const { signal } = controller;
  let rendering = false;

  function clearImage() {
    // Release the backing store promptly on phones with a small canvas budget.
    if (image.firstElementChild) image.firstElementChild.width = 0;
    image.replaceChildren();
  }

  function setZoom(large) {
    const top = image.scrollTop;
    image.classList.toggle('zoomed', large);
    zoom.title = large ? 'По ширине' : 'Увеличить';
    zoom.setAttribute('aria-label', zoom.title);
    image.scrollTop = large ? top * 2 : top / 2;
  }

  async function show(page) {
    number = page;
    const active = document.activeElement;
    title.textContent = 'Стр. ' + page + ' из ' + pdf.count;
    prev.disabled = page === 1;
    next.disabled = page === pdf.count;
    zoom.disabled = retry.hidden = true;
    if (dialog.contains(active) && (active.disabled || active.hidden)) title.focus({ preventScroll: true });
    clearImage();
    status.textContent = 'Открываем страницу…';

    // Keep at most one PDF render in flight, even when holding an arrow key.
    if (rendering) return;
    rendering = true;
    const canvas = element('canvas', '', '', { role: 'img', 'aria-label': 'Оригинал страницы ' + page });
    try {
      await pdf.renderPage(page, canvas);
      if (signal.aborted || page !== number) return;
      image.replaceChildren(canvas);
      image.scrollTo(0, 0);
      zoom.disabled = false;
      status.textContent = '';
    } catch {
      if (signal.aborted || page !== number) return;
      status.textContent = 'Не удалось показать страницу ' + page + '.';
      retry.hidden = false;
    } finally {
      rendering = false;
      if (!canvas.isConnected) canvas.width = 0;
      if (!signal.aborted && page !== number) show(number);
    }
  }

  prev.addEventListener('click', () => show(number - 1), { signal });
  next.addEventListener('click', () => show(number + 1), { signal });
  retry.addEventListener('click', () => show(number), { signal });
  zoom.addEventListener('click', () => setZoom(!image.classList.contains('zoomed')), { signal });
  dialog.addEventListener('keydown', event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.target === image && image.scrollWidth > image.clientWidth) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    (event.key === 'ArrowLeft' ? prev : next).click();
  }, { signal });
  setZoom(false);
  show(number);
  dialog.showModal();
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      controller.abort();
      clearImage();
      resolve();
    }, { once: true });
  });
}
