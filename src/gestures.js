// Freeze on pointerdown so a hold or tap always acts on the visible word.
export function bindGestures(area, { freeze, pause, start, toggle, context, move, adjust }) {
  let press;
  let hold;

  function cancel() {
    clearTimeout(hold);
    if (press?.held) context(false);
    press = null;
  }
  function begin(id, x = 0, y = 0) {
    if (press) return;
    const resume = freeze();
    if (resume === null) return;
    press = { id, x, y, resume };
    return true;
  }
  function show() {
    press.held = true;
    context(true);
  }
  function release(dx, dy) {
    const { resume, held } = press;
    cancel();
    const distance = Math.max(Math.abs(dx), Math.abs(dy));
    if (!held && distance >= 36) {
      if (Math.abs(dx) > Math.abs(dy)) return move(Math.sign(dx), resume);
      adjust(-Math.sign(dy));
    } else if (!held && distance < 12) {
      return resume ? pause() : start();
    }
    if (resume) start(true);
  }
  area.addEventListener('contextmenu', event => event.preventDefault());
  area.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || !begin(event.pointerId, event.clientX, event.clientY)) return;
    area.setPointerCapture(event.pointerId);
    hold = setTimeout(show, 370);
  });
  area.addEventListener('pointermove', event => {
    if (event.pointerId === press?.id && Math.hypot(event.clientX - press.x, event.clientY - press.y) >= 12) {
      clearTimeout(hold);
    }
  });
  area.addEventListener('pointerup', event => {
    if (event.pointerId === press?.id) release(event.clientX - press.x, event.clientY - press.y);
  });
  area.addEventListener('lostpointercapture', event => {
    if (event.pointerId === press?.id) { cancel(); pause(); }
  });
  // Pointer clicks were handled on release. Keep keyboard and assistive activation.
  area.addEventListener('click', event => { if (!event.detail && !press) toggle(); });
  return {
    get active() { return !!press; },
    show() { if (begin('key')) show(); },
    hide() { if (press?.id === 'key') release(0, 0); },
    cancel,
  };
}
