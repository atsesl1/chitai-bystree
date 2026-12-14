import { Readability } from '@mozilla/readability';
import css from '../web/player.css';
import { createPlayer } from './player.js';
import { element } from './dom.js';
import { textSource } from './text.js';

function openReader() {
  const existing = document.querySelector('chitai-bystree-reader');
  if (existing) return;

  const selected = window.getSelection()?.toString().trim();
  let title = document.title;
  let text = selected;
  if (!text) {
    const copy = document.cloneNode(true);
    const result = new Readability(copy, { serializer: node => node }).parse();
    const content = result?.content;
    if (content) {
      for (const block of content.querySelectorAll('p, h1, h2, h3, h4, li, blockquote, pre, br, td')) {
        block.after(block.matches('br, td') ? '\n' : '\n\n');
      }
      text = content.textContent.trim();
      title = result.title;
    }
  }

  const host = document.createElement('chitai-bystree-reader');
  const shadow = host.attachShadow({ mode: 'closed' });
  const stylesheet = new CSSStyleSheet();
  stylesheet.replaceSync(css);
  shadow.adoptedStyleSheets = [stylesheet];
  const dialog = element('dialog', 'article-dialog', '', { lang: 'ru', 'aria-label': 'Читалка для статьи' });
  const top = element('div', 'article-header');
  const close = element('button', 'article-close', 'Закрыть', { type: 'button' });
  const panel = element('section', '', '', { 'aria-label': 'Плеер для чтения' });
  top.append(element('strong', '', 'Читай быстрее'), close);
  dialog.append(top, panel);
  shadow.append(dialog);
  document.documentElement.append(host);
  const player = createPlayer(panel);
  const previous = document.activeElement;
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('keydown', player.shortcut);
  dialog.addEventListener('close', () => {
    player.destroy();
    host.remove();
    previous?.focus({ preventScroll: true });
  });
  if (text && /[\p{L}\p{N}]/u.test(text)) {
    void player.setSource(textSource(text, title || 'Статья'));
  } else {
    panel.hidden = true;
    dialog.append(element('p', 'article-error',
      'На этой странице не удалось найти основной текст. Выделите нужный фрагмент и запустите команду ещё раз.'));
  }
  dialog.showModal();
}

try {
  openReader();
  completion('');
} catch {
  completion('Не удалось открыть читалку на этой странице. Скопируйте текст и вставьте его в читалку.');
}
