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
  book: 'M8 4.2C6.4 3 4.4 2.8 2 3v9.4c2.4-.2 4.4 0 6 1.2c1.6-1.2 3.6-1.4 6-1.2V3c-2.4-.2-4.4 0-6 1.2z M8 4.2v9.4',
  play: 'M4.5 2.8v10.4l8.3-5.2z',
  stop: 'M4 4h8v8H4z',
  plus: 'M8 3v10 M3 8h10',
  more: 'M3.4 8h.01 M8 8h.01 M12.6 8h.01',
  close: 'M4 4l8 8 M12 4l-8 8',
  search: 'M7 2.8a4.2 4.2 0 1 0 0 8.4a4.2 4.2 0 0 0 0-8.4 M10.2 10.2l3.3 3.3',
  chevron: 'M6 3.8l4.2 4.2L6 12.2',
  sun: 'M8 5.2a2.8 2.8 0 1 0 0 5.6a2.8 2.8 0 0 0 0-5.6 M8 1.3v1.4 M8 13.3v1.4 M1.3 8h1.4 M13.3 8h1.4 M3.3 3.3l1 1 M11.7 11.7l1 1 M12.7 3.3l-1 1 M4.3 11.7l-1 1',
  moon: 'M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.6 5.6 0 1 0 6.8 6.8z',
  info: 'M8 2a6 6 0 1 0 0 12a6 6 0 0 0 0-12 M8 7.4v3.4 M8 5.1h.01',
  warning: 'M8 2.4L14.2 13H1.8z M8 6.4v3.2 M8 11.3h.01',
  error: 'M8 2a6 6 0 1 0 0 12a6 6 0 0 0 0-12 M5.9 5.9l4.2 4.2 M10.1 5.9l-4.2 4.2',
  files: 'M2 3.5h12 M2 8h12 M2 12.5h12',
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
