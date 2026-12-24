// Tables with validity periods, which F&O calls valid time state tables: each row counts from its ValidFrom to its ValidTo.
// https://learn.microsoft.com/en-us/previous-versions/dynamicsax-2012/developer/walkthrough-creating-a-valid-time-state-table

import type { ProjectSymbols } from './checker.ts';
import { findField, type ClassSymbol } from './classes.ts';
import { endOfLine, VALID_FROM, VALID_TO, type PeriodCode } from './tables.ts';

/** What needs the types of all fields. The messages are at the settings of the table. */
export function checkPeriods(symbols: ProjectSymbols): void {
  for (const cls of symbols.classes.values()) {
    const { table } = cls;
    if (!table?.periods) continue;
    const { type, index } = table.periods;
    const { bag } = symbols.units.find((u) => u.id === cls.file)!;
    const [from, to] = [table.settingsAt, endOfLine(bag.file.text, table.settingsAt)];
    const report = (message: string): void => bag.add('name', message, from, to);
    if (table.extends || table.abstract || cls.isInherited) report('A table with validity periods cannot extend another table, and no table can extend it.');
    if (table.type !== 'Regular') bag.unsupported(`validity periods in a table of the type ${table.type}`, from, to);
    for (const name of [VALID_FROM, VALID_TO]) {
      const field = findField(cls, name);
      const wanted = type === 'Date' ? 'date' : 'utcdatetime';
      if (!field) report(`A table with validity periods needs the field ${name} of the type ${wanted}.`);
      else if (field.type.k !== wanted && field.type.k !== 'error') report(`The validity periods of this table have the type ${wanted}, so ${name} needs it too.`);
    }
    const key = table.indexes.find((x) => x.name.toLowerCase() === index.toLowerCase());
    if (!key) {
      report(index ? `The key of the validity periods is the index ${index}, but the table does not have it.` : 'A table with validity periods needs an index as their key.');
      continue;
    }
    const names = key.fields.map((f) => f.toLowerCase());
    if (!key.unique) report(`The index ${key.name} is the key of the validity periods, so it must be unique.`);
    if (![VALID_FROM, VALID_TO].every((f) => names.includes(f.toLowerCase())) || names.length < 3) {
      report(`The index ${key.name} is the key of the validity periods. It needs ${VALID_FROM}, ${VALID_TO} and at least one more field.`);
    }
  }
}

/** For the running program. */
export function periodCode(cls: ClassSymbol): PeriodCode | undefined {
  const periods = cls.table?.periods;
  const index = cls.table?.indexes.find((x) => x.name.toLowerCase() === periods?.index.toLowerCase());
  const [from, to] = [VALID_FROM, VALID_TO].map((name) => findField(cls, name)?.index);
  if (!periods || !index || from === undefined || to === undefined) return undefined;
  return { from, to, isDay: periods.type === 'Date', gaps: periods.gaps, key: index.fields.map((name) => findField(cls, name)!.index).filter((at) => at !== from && at !== to) };
}
