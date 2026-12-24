// The projects that come with the playground: the examples and the practice tables. Nobody can change them.

import { PRACTICE_NAMES, PRACTICE_TABLES } from './engine/practice/tables.ts';
import { EXAMPLE_LIST } from './examples.ts';
import type { Item } from './store/workspace.ts';

export const EXAMPLES = 'examples';
export const PRACTICE = 'practice';

export function fixedItems(): Item[] {
  const item = (fields: Omit<Item, 'created' | 'changed' | 'fixed'>): Item => ({ ...fields, created: 0, changed: 0, fixed: true });
  return [
    item({ id: EXAMPLES, kind: 'project', name: 'Examples', parent: null }),
    ...EXAMPLE_LIST.flatMap(({ title, files }, i) => {
      const name = `${String(i + 1).padStart(2, '0')} ${title}`;
      if (files.length === 1) return [item({ id: `example:${files[0].name}`, kind: files[0].kind ?? 'class', name, parent: EXAMPLES, text: files[0].text, copyAs: files[0].name })];
      const folder = `example:${title}`;
      return [
        item({ id: folder, kind: 'folder', name, parent: EXAMPLES, copyAs: title }),
        ...files.map((f) => item({ id: `example:${f.name}`, kind: f.kind ?? 'class', name: f.name, parent: folder, text: f.text, copyAs: f.name })),
      ];
    }),
    item({ id: PRACTICE, kind: 'project', name: 'Practice tables', parent: null }),
    ...PRACTICE_TABLES.filter((t) => PRACTICE_NAMES.includes(t.name)).map((t) => item({ id: t.id, kind: 'table', name: t.name, parent: PRACTICE, text: t.text })),
  ];
}
