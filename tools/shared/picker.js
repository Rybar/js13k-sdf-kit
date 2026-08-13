/**
 * Palette swatch overlay.
 *
 * The overlay covers the whole window, so a click outside dismisses it and
 * none can leak through to the editor underneath.
 */

let open = null;

/**
 * Show the palette near (x, y) and call `onpick(index)` on a choice.
 * Clicking away or pressing Escape cancels — a half-made colour decision
 * should leave the source alone.
 */
export function openPicker(pal, x, y, onpick) {
  closePicker();

  const n = pal.length / 3;
  const cols = 16;
  const cell = 15;

  const veil = document.createElement('div');
  veil.className = 'picker-veil';

  const box = document.createElement('div');
  box.className = 'picker-box';
  box.style.gridTemplateColumns = `repeat(${cols}, ${cell}px)`;

  for (let c = 0; c < n; c++) {
    const b = document.createElement('button');
    b.className = 'swatch';
    b.style.background = `rgb(${pal[c * 3]},${pal[c * 3 + 1]},${pal[c * 3 + 2]})`;
    b.title = `${c}`;
    b.addEventListener('click', e => {
      e.stopPropagation();
      closePicker();
      onpick(c);
    });
    box.appendChild(b);
  }

  veil.appendChild(box);
  document.body.appendChild(veil);

  // Place it next to the pointer, then pull it back inside the window.
  const w = cols * cell + 16, h = Math.ceil(n / cols) * cell + 16;
  box.style.left = `${Math.max(4, Math.min(x + 8, innerWidth - w - 4))}px`;
  box.style.top = `${Math.max(4, Math.min(y + 8, innerHeight - h - 4))}px`;

  // ONLY when the veil ITSELF is pressed. A bare `closePicker` here also fires
  // for presses on the swatches, because they are inside the veil and
  // pointerdown bubbles — so the button was torn out of the DOM before its own
  // click could arrive, and picking a colour silently did nothing. It looked
  // like a dead callback and was an event-order bug.
  //
  // A synthetic `click` dispatched straight at a swatch skips pointerdown
  // entirely, which is why a test that clicks that way never saw it.
  veil.addEventListener('pointerdown', e => { if (e.target === veil) closePicker(); });
  const esc = e => { if (e.key === 'Escape') closePicker(); };
  addEventListener('keydown', esc);

  open = () => {
    removeEventListener('keydown', esc);
    veil.remove();
  };
}

export function closePicker() {
  if (open) { open(); open = null; }
}

export const isOpen = () => !!open;
