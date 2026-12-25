// Small helpers to build the page without a framework.

type Child = Node | string | undefined | false;
type Props = Record<string, unknown>;

/** Creates an element. on... are listeners, everything else is an attribute. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (name.startsWith('on')) element.addEventListener(name.slice(2), value as EventListener);
    else element.setAttribute(name, value === true ? '' : String(value));
  }
  for (const child of children) if (child !== undefined && child !== false) element.append(child);
  return element;
}

// Drawn for this project on a grid of 16 by 16.
const ICONS = {
  project: 'M2.5 3.5h11v9.5h-11z M5.5 3.5v9.5 M8 6.5h3 M8 9h3',
  folder: 'M1.8 12.7V3.6h4.3l1.5 1.8h6.6v7.3z',
  class: 'M2 4l5 8 M7 4l-5 8 M9 8h5 M11.5 5.5v5',
  enum: 'M2.6 4h.01 M5.8 4H14 M2.6 8h.01 M5.8 8H14 M2.6 12h.01 M5.8 12H11',
  table: 'M2 3.2h12v9.6H2z M2 6.4h12 M6.4 6.4v6.4 M2 9.6h12',
  view: 'M2 3.2h12v9.6H2z M2 6.4h12 M4.6 9.600c1-1.300 2.100-1.900 3.400-1.900s2.400.600 3.400 1.900c-1 1.300-2.100 1.900-3.400 1.900s-2.400-.600-3.400-1.900z M8 9.600h.01',
  form: 'M2 3h12v10H2z M2 5.800h12 M4.200 8.200h7.600 M4.200 10.700h3.200',
  label: 'M2.4 2.600h5.200l6 6l-5 5l-6.200-6.200z M5.400 5.600h.01',
  text: 'M3.600 2.400h8.800v11.200h-8.800z M6 5.800h4 M6 8.200h4 M6 10.600h2.400',
  sql: 'M8 2.4c3 0 5 .8 5 1.9s-2 1.9-5 1.9s-5-.8-5-1.9s2-1.9 5-1.9z M3 4.3v7.4c0 1.1 2 1.9 5 1.9s5-.8 5-1.9V4.3 M3 8c0 1.1 2 1.9 5 1.9s5-.8 5-1.9',
  book: 'M8 4.2C6.4 3 4.4 2.8 2 3v9.4c2.4-.2 4.4 0 6 1.2c1.6-1.2 3.6-1.4 6-1.2V3c-2.4-.2-4.4 0-6 1.2z M8 4.2v9.4',
  play: 'M4.5 2.8v10.4l8.3-5.2z',
  stop: 'M4 4h8v8H4z',
  resume: 'M3.4 3v10 M6.6 3.2v9.6l7-4.8z',
  over: 'M2.4 8.6a5.7 5.7 0 0 1 10.9-1.9 M13.6 3.2v3.7H9.9 M8 12.4h.01',
  into: 'M8 1.9v6.7 M5.1 5.8L8 8.7l2.9-2.9 M8 12.6h.01',
  out: 'M8 8.9V2.2 M5.1 5L8 2.1L10.9 5 M8 12.6h.01',
  pin: 'M8 4.2a3.8 3.8 0 1 0 0 7.6a3.8 3.8 0 0 0 0-7.6',
  plus: 'M8 3v10 M3 8h10',
  more: 'M3.4 8h.01 M8 8h.01 M12.6 8h.01',
  bin: 'M2.800 4.600h10.400 M6.200 4.400V2.600h3.600v1.800 M4.300 4.800l.6 8.600h6.200l.6-8.600 M6.900 7.200v3.800 M9.100 7.200v3.800',
  close: 'M4 4l8 8 M12 4l-8 8',
  search: 'M7 2.8a4.2 4.2 0 1 0 0 8.4a4.2 4.2 0 0 0 0-8.4 M10.2 10.2l3.3 3.3',
  chevron: 'M6 3.8l4.2 4.2L6 12.2',
  anchor: 'M8 2a1.600 1.600 0 1 0 0 3.200a1.600 1.600 0 0 0 0-3.200 M8 5.200v8.600 M5.500 7.400h5 M2.600 9.300c.3 2.800 2.500 4.500 5.400 4.500s5.100-1.700 5.400-4.500',
  flame: 'M8.2 1.6c.5 2.7 4 4.100 4 7.700a4.200 4.200 0 0 1-8.400 0c0-1.700.9-2.800 1.800-3.500.1 1.100.6 1.700 1.200 1.900C6.500 5.500 6.900 3.300 8.200 1.600z',
  sun: 'M8 5.2a2.8 2.8 0 1 0 0 5.6a2.8 2.8 0 0 0 0-5.6 M8 1.3v1.4 M8 13.3v1.4 M1.3 8h1.4 M13.3 8h1.4 M3.3 3.3l1 1 M11.7 11.7l1 1 M12.7 3.3l-1 1 M4.3 11.7l-1 1',
  moon: 'M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.6 5.6 0 1 0 6.8 6.8z',
  info: 'M8 2a6 6 0 1 0 0 12a6 6 0 0 0 0-12 M8 7.4v3.4 M8 5.1h.01',
  warning: 'M8 2.4L14.2 13H1.8z M8 6.4v3.2 M8 11.3h.01',
  error: 'M8 2a6 6 0 1 0 0 12a6 6 0 0 0 0-12 M5.9 5.9l4.2 4.2 M10.1 5.9l-4.2 4.2',
  files: 'M2 3.5h12 M2 8h12 M2 12.5h12',
  link: 'M6.500 9.500l3-3 M7.300 4.700l1.400-1.400a2.830 2.830 0 0 1 4 4l-1.400 1.400 M8.700 11.300l-1.400 1.400a2.830 2.830 0 0 1-4-4l1.400-1.400',
  drive: 'M1.8 9.4h12.4v3.8H1.8z M1.8 9.4L3.9 3h8.2l2.1 6.4 M11.6 11.3h.01 M4.2 11.3h3',
  unplugged: 'M1.8 9.4h12.4v3.8H1.8z M4.6 7l2.2-2.2 M6.8 7L4.6 4.8 M9.6 5.9h3 M11.6 11.3h.01',
  download: 'M8 2.4v7.4 M4.8 6.8L8 10l3.2-3.2 M2.6 13.2h10.8',
  wand: 'M2.6 13.4l7.2-7.2 M8.2 4.6l3.2 3.2 M12.4 1.8v2.4 M11.2 3h2.4 M13.6 9.6v2 M12.6 10.6h2 M5 2.4v2 M4 3.4h2',
  build: 'M8 1.9l5.4 3v6.2L8 14.1l-5.4-3V4.9z M2.8 5L8 7.9L13.2 5 M8 7.9v6',
  check: 'M3 8.6l3.3 3.3L13 4.8',
  undo: 'M5.6 2.8L2.4 6l3.2 3.2 M2.6 6h6.800a4 4 0 0 1 0 8H6',
  redo: 'M10.4 2.8L13.600 6l-3.200 3.200 M13.400 6H6.600a4 4 0 0 0 0 8H10',
  indent: 'M2.4 3.4v9.2 M5 8h8.400 M10.4 5l3 3l-3 3',
  upload: 'M8 10V2.6 M4.8 5.6L8 2.4l3.2 3.2 M2.6 13.2h10.8',
} as const;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', `icon icon-${name}`);
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

export function iconButton(name: IconName, label: string, onclick: (e: MouseEvent) => void, className = ''): HTMLButtonElement {
  return h('button', { type: 'button', class: `icon-button ${className}`.trim(), 'aria-label': label, title: label, onclick }, icon(name));
}

/** Shows on the screen that a key of the keyboard has pressed this one. */
export function press(button: HTMLElement): void {
  button.classList.add('down');
  setTimeout(() => button.classList.remove('down'), 110);
}

/** A phone answers a key with a short tap. */
export function addTaps(): void {
  addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' && (e.target as Element).closest?.('.key:not(:disabled), .themes label, .next-theme, .choice button, .panel-tabs button')) tap(8);
  }, { passive: true });
}

export const tap = (pattern: number | number[]): void => void navigator.vibrate?.(pattern);

const plates = new Map<string, { left: number; width: number }>();

/** Moves the plate behind a row of choices to the chosen one, from where it was the last time. */
export function slidePlate(chosen: HTMLElement, key: string): void {
  const row = chosen.parentElement;
  if (!row?.isConnected || !chosen.offsetWidth) return;
  let plate = row.querySelector<HTMLElement>(':scope > .plate');
  if (!plate) row.prepend((plate = h('span', { class: 'plate', 'aria-hidden': 'true' })));
  const [left, width] = [chosen.offsetLeft, chosen.offsetWidth];
  const before = plates.get(key);
  plates.set(key, { left, width });
  Object.assign(plate.style, { translate: `${left}px 0`, width: `${width}px` });
  if (!before || (before.left === left && before.width === width) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  plate.animate([{ translate: `${before.left}px 0`, width: `${before.width}px` }, { translate: `${left}px 0`, width: `${width}px` }], { duration: 280, easing: 'cubic-bezier(.3,1.35,.5,1)' });
}

/** A strip between two areas that can be dragged, or moved with the arrow keys. */
export function splitter(options: {
  label: string;
  direction: 'vertical' | 'horizontal';
  get: () => number;
  set: (size: number) => void;
  /** 1 when a move to the right or down makes the area larger, -1 when it makes it smaller. */
  sign: 1 | -1;
}): HTMLElement {
  const { direction, get, set, sign } = options;
  const along = (e: PointerEvent): number => (direction === 'vertical' ? e.clientX : e.clientY);
  const element = h('div', {
    class: `splitter splitter-${direction}`, role: 'separator', tabindex: 0, 'aria-label': options.label, 'aria-orientation': direction,
  });
  element.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    element.setPointerCapture(e.pointerId);
    const from = along(e);
    const size = get();
    const move = (m: PointerEvent): void => set(size + sign * (along(m) - from));
    element.addEventListener('pointermove', move);
    element.addEventListener('lostpointercapture', () => element.removeEventListener('pointermove', move), { once: true });
  });
  element.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -20, ArrowUp: -20, ArrowRight: 20, ArrowDown: 20 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    set(get() + sign * step);
  });
  return element;
}
