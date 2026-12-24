// Menus, the short messages at the bottom, and the dialog to choose a folder.

import { h, icon, type IconName } from './dom.ts';

export interface MenuEntry {
  label: string;
  icon?: IconName;
  keys?: string;
  disabled?: boolean;
  run(): void;
}

let closeMenu: (() => void) | undefined;

export function showMenu(entries: MenuEntry[], x: number, y: number): void {
  closeMenu?.();
  const before = document.activeElement as HTMLElement | null;
  const withIcons = entries.some((entry) => entry.icon);
  const buttons = entries.map((entry) =>
    h(
      'button',
      { type: 'button', role: 'menuitem', disabled: entry.disabled, onclick: () => (close(), entry.run()) },
      withIcons && (entry.icon ? icon(entry.icon) : h('span', { class: 'icon' })),
      h('span', { class: 'menu-label' }, entry.label),
      entry.keys !== undefined && h('kbd', {}, entry.keys),
    ),
  );
  const menu = h('div', { class: 'menu', role: 'menu' }, ...buttons);
  const outside = (e: Event): void => {
    if (!menu.contains(e.target as Node)) close(false);
  };
  const close = (back = true): void => {
    closeMenu = undefined;
    menu.remove();
    removeEventListener('pointerdown', outside, true);
    removeEventListener('blur', outside);
    if (back) before?.focus();
  };
  menu.addEventListener('keydown', (e) => {
    const usable = buttons.filter((b) => !b.disabled);
    const at = usable.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') usable[(at + 1) % usable.length].focus();
    else if (e.key === 'ArrowUp') usable[(at - 1 + usable.length) % usable.length].focus();
    else if (e.key === 'Escape' || e.key === 'Tab') close();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  addEventListener('pointerdown', outside, true);
  addEventListener('blur', outside);
  closeMenu = close;
  document.body.append(menu);
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - height - 4))}px`;
  // It opens out of the place somebody has clicked.
  menu.style.setProperty('--from', `${x + width > innerWidth - 4 ? '100%' : '0'} ${y + height > innerHeight - 4 ? '100%' : '0'}`);
  buttons.find((b) => !b.disabled)?.focus();
}

export function showMenuAt(entries: MenuEntry[], anchor: Element): void {
  const box = anchor.getBoundingClientRect();
  showMenu(entries, box.left, box.bottom + 4);
}

const TOAST_MS = 10_000;
let toast: { element: HTMLElement; timer: ReturnType<typeof setTimeout> } | undefined;

export function hideToast(): void {
  if (!toast) return;
  clearTimeout(toast.timer);
  toast.element.remove();
  toast = undefined;
}

export function showToast(text: string, action?: { label: string; run(): void }): void {
  hideToast();
  const element = h(
    'div',
    { class: 'toast', role: 'status' },
    h('span', {}, text),
    action && h('button', { type: 'button', onclick: () => (hideToast(), action.run()) }, action.label),
  );
  document.body.append(element);
  toast = { element, timer: setTimeout(hideToast, TOAST_MS) };
}

/** Says what has happened when a short message has no room for it. */
export function showReport(title: string, text: string, list: string[]): void {
  const dialog = h(
    'dialog',
    { class: 'dialog', 'aria-label': title },
    h('form', { method: 'dialog' }, h('h2', {}, title), h('p', {}, text), h('ul', { class: 'report' }, ...list.map((line) => h('li', {}, line))), h('div', { class: 'dialog-buttons' }, h('button', { class: 'key strong' }, 'Done'))),
  );
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

/** Lets somebody pick one of the places. Gives back nothing after Cancel. */
export function choosePlace(title: string, places: { id: string; label: string }[], confirm: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const select = h('select', { size: Math.min(10, Math.max(3, places.length)), 'aria-label': title });
    for (const place of places) select.append(h('option', { value: place.id }, place.label));
    select.selectedIndex = 0;
    const dialog = h(
      'dialog',
      { class: 'dialog', 'aria-label': title },
      h(
        'form',
        { method: 'dialog' },
        h('h2', {}, title),
        select,
        h('div', { class: 'dialog-buttons' }, h('button', { value: '', class: 'key' }, 'Cancel'), h('button', { value: 'ok', class: 'key strong' }, confirm)),
      ),
    );
    select.addEventListener('dblclick', () => dialog.close('ok'));
    select.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      dialog.close('ok');
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue === 'ok' ? select.value || undefined : undefined);
    });
    document.body.append(dialog);
    dialog.showModal();
    select.focus();
  });
}
