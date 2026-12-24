// One field for everything: a file by its name, or a command behind a >.

import { h, icon, type IconName } from './dom.ts';
import { fuzzy } from './fuzzy.ts';

export interface PaletteItem {
  label: string;
  /** Where a file is. */
  detail?: string;
  icon?: IconName;
  keys?: string;
  run(): void;
}

export interface PaletteSource {
  /** The files, the ones that are open first. */
  files(): PaletteItem[];
  commands(): PaletteItem[];
}

const MAX = 60;

function marked(text: string, hits: number[]): HTMLElement {
  const parts = h('span', { class: 'palette-label' });
  Array.from(text, (letter, i) => parts.append(hits.includes(i) ? h('b', {}, letter) : letter));
  parts.normalize();
  return parts;
}

let open: HTMLDialogElement | undefined;

export function showPalette(source: PaletteSource, start = ''): void {
  if (open) {
    // The same keys again close it, the other ones change what it shows.
    const input = open.querySelector('input')!;
    if (input.value.startsWith('>') === start.startsWith('>')) return open.close();
    input.value = start;
    input.dispatchEvent(new Event('input'));
    return;
  }
  const before = document.activeElement as HTMLElement | null;
  let shown: PaletteItem[] = [];
  let at = 0;
  const list = h('div', { class: 'palette-list', role: 'listbox', id: 'palette-list', 'aria-label': 'Results' });
  const input = h('input', {
    type: 'text', class: 'palette-input', value: start, placeholder: 'Name of a file, or > for commands', 'aria-label': 'Find a file or a command', role: 'combobox',
    'aria-expanded': 'true', 'aria-controls': 'palette-list', autocomplete: 'off', spellcheck: 'false',
  });
  const dialog = h('dialog', { class: 'palette', 'aria-label': 'Find a file or a command' }, h('div', { class: 'palette-head' }, icon('search'), input), list);
  open = dialog;

  const choose = (item: PaletteItem | undefined): void => {
    if (!item) return;
    dialog.close();
    item.run();
  };
  const select = (next: number): void => {
    if (!shown.length) return;
    list.children[at]?.setAttribute('aria-selected', 'false');
    at = (next + shown.length) % shown.length;
    const row = list.children[at];
    row.setAttribute('aria-selected', 'true');
    row.scrollIntoView({ block: 'nearest' });
    input.setAttribute('aria-activedescendant', row.id);
  };
  const render = (): void => {
    const isCommand = input.value.startsWith('>');
    const query = input.value.replace(/^>\s*/, '');
    const found = (isCommand ? source.commands() : source.files())
      .map((item, i) => ({ item, i, match: fuzzy(query, item.label) }))
      .filter((f) => f.match)
      .sort((a, b) => b.match!.score - a.match!.score || a.i - b.i)
      .slice(0, MAX);
    shown = found.map((f) => f.item);
    list.replaceChildren(
      ...found.map(({ item, match }, i) =>
        h(
          'div',
          { class: 'palette-item', role: 'option', id: `palette-${i}`, 'aria-selected': 'false', onclick: () => choose(item), onpointermove: () => at !== i && select(i) },
          item.icon ? icon(item.icon) : h('span', { class: 'icon' }), marked(item.label, match!.hits),
          item.detail !== undefined && h('span', { class: 'palette-detail' }, item.detail), item.keys !== undefined && h('kbd', {}, item.keys),
        ),
      ),
    );
    if (!shown.length) list.append(h('p', { class: 'palette-empty' }, isCommand ? 'No command has this name.' : 'No file has this name. Type > to look for a command.'));
    at = 0;
    select(0);
  };
  input.addEventListener('input', render);
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') select(at + 1);
    else if (e.key === 'ArrowUp') select(at - 1);
    else if (e.key === 'Enter') choose(shown[at]);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  // A click beside the window closes it.
  dialog.addEventListener('pointerdown', (e) => e.target === dialog && dialog.close());
  dialog.addEventListener('close', () => {
    open = undefined;
    dialog.remove();
    if (!document.activeElement || document.activeElement === document.body) before?.focus();
  });
  document.body.append(dialog);
  dialog.showModal();
  render();
  input.focus();
  input.setSelectionRange(start.length, start.length);
}
