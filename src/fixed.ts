// The projects that come with the playground: the exercises, the examples and the practice tables.
// Nobody can change them, except for the answers of the exercises.

import { BUSINESS_TABLES } from './engine/practice/business.ts';
import { PRACTICE_NAMES, PRACTICE_TABLES } from './engine/practice/tables.ts';
import type { SourceFile } from './engine/source.ts';
import { EXAMPLE_LIST } from './examples.ts';
import { EXERCISE_LIST, type Exercise } from './exercises.ts';
import type { Item } from './store/workspace.ts';

export const EXAMPLES = 'examples';
export const PRACTICE = 'practice';
const BUSINESS = 'practice:business';
export const EXERCISES = 'exercises';

/** Programs of these projects always start with the same rows, so that they always give the same result. */
export const hasFreshRows = (project: string): boolean => project === EXAMPLES || project === EXERCISES;

export const exerciseOf = (item: Pick<Item, 'task'> | undefined): Exercise | undefined => (item?.task === undefined ? undefined : EXERCISE_LIST.find((e) => e.id === item.task));
export const exerciseFile = (e: Exercise): string => `exercise:${e.id}`;
/** The class that an exercise brings along. It is no file of the tree. */
export const givenFile = (e: Exercise): SourceFile[] => (e.given ? [{ id: `${exerciseFile(e)}:given`, ...e.given, kind: 'class' }] : []);

export function fixedItems(): Item[] {
  const item = (fields: Omit<Item, 'created' | 'changed' | 'fixed'>): Item => ({ ...fields, created: 0, changed: 0, fixed: true });
  const numbered = (i: number, title: string): string => `${String(i + 1).padStart(2, '0')} ${title}`;
  return [
    item({ id: EXERCISES, kind: 'project', name: 'Exercises', parent: null }),
    ...EXERCISE_LIST.map((e, i) => ({ ...item({ id: exerciseFile(e), kind: 'class', name: numbered(i, e.title), parent: EXERCISES, text: e.starter, copyAs: e.name, task: e.id }), fixed: undefined })),
    item({ id: EXAMPLES, kind: 'project', name: 'Examples', parent: null }),
    ...EXAMPLE_LIST.flatMap(({ title, files }, i) => {
      const name = numbered(i, title);
      if (files.length === 1) return [item({ id: `example:${files[0].name}`, kind: files[0].kind ?? 'class', name, parent: EXAMPLES, text: files[0].text, copyAs: files[0].name })];
      const folder = `example:${title}`;
      return [
        item({ id: folder, kind: 'folder', name, parent: EXAMPLES, copyAs: title }),
        ...files.map((f) => item({ id: `example:${f.name}`, kind: f.kind ?? 'class', name: f.name, parent: folder, text: f.text, copyAs: f.name })),
      ];
    }),
    item({ id: PRACTICE, kind: 'project', name: 'Practice tables', parent: null }),
    ...PRACTICE_TABLES.filter((t) => PRACTICE_NAMES.includes(t.name)).map((t) => item({ id: t.id, kind: 'table', name: t.name, parent: PRACTICE, text: t.text })),
    item({ id: BUSINESS, kind: 'folder', name: 'Stock, invoices, journals', parent: PRACTICE }),
    ...BUSINESS_TABLES.map((t) => item({ id: t.id, kind: 'table', name: t.name, parent: BUSINESS, text: t.text })),
  ];
}
