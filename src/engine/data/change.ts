// insert_recordset, update_recordset and delete_from: statements that change many records at once.

import { SYSTEM_ENUM } from '../enums.ts';
import { RunError, unsupported, type Context, type Rec, type Steps, type Value } from '../runtime.ts';
import { RECID, TABLEID } from '../tables.ts';
import { evaluator, search, type QueryPlan, type Term } from './query.ts';
import { classOfTable, declaredOf, deleteRows, insertRecords, newRecord, PART, transactionOf, updateRows, type Row } from './store.ts';

const { Correction } = SYSTEM_ENUM.ValidTimeStateUpdate;

export interface ChangePlan {
  kind: 'insert' | 'update' | 'delete';
  /** The fields that get a value, and the values. */
  fields: number[];
  values: Term[];
}

/**
 * Changes all records that the plan finds. The first buffer is the one of the table that changes.
 * When the table has its own method insert, update or delete, the program has to call it for each
 * record (reference). Then nothing changes here, and the result has these records.
 */
export function* changeRecords(change: ChangePlan, plan: QueryPlan, params: Value[], buffers: Rec[], context: Context): Steps<Rec[]> {
  const { program } = context;
  const [target] = buffers;
  const { kind, fields } = change;
  const cls = declaredOf(target);
  if (kind === 'update' && (target.b.periodMode ?? Correction) !== Correction) unsupported('update_recordset with another validTimeStateUpdateMode than Correction');
  const sources = kind === 'insert' ? buffers.slice(1) : buffers;
  const values = evaluator(change.values, params, sources, context);
  let found = yield* search(plan, params, sources, context);
  if (kind !== 'insert') {
    // A join can find the same record more than once.
    const seen = new Set<Value>();
    found = found.filter(([row]) => !seen.has(row![RECID]) && seen.add(row![RECID]));
  }
  const open = transactionOf(context, target);
  const rows: Row[] = [];
  for (const tuple of found) {
    const row = (kind === 'insert' ? program.classes[cls].fields : tuple[0]!).slice();
    if (fields.length) values(tuple).forEach((v, i) => (row[fields[i]] = v));
    if (rows.push(row) % PART === 0) yield;
  }
  target.b.count = rows.length;
  // A table that extends this one can have a method of its own.
  const kinds = kind === 'insert' ? undefined : program.classes[cls].table!.kinds;
  const hasMethod = [cls, ...(kinds ?? []).map((id) => classOfTable(program, id))].some((c) => program.classes[c].methods[kind] !== undefined || program.classes[c].events?.[kind] !== undefined);
  if (!hasMethod || target.b.skipMethods) {
    if (!rows.length) return [];
    if (kind === 'insert') yield* insertRecords(context, target, rows);
    else if (kind === 'update') yield* updateRows(context, target, rows);
    else yield* deleteRows(context, target, rows);
    return [];
  }
  if (kind !== 'insert' && open.tts === 0) {
    throw new RunError(`${program.classes[cls].name}: The table has its own method ${kind} or a handler for it, which needs ttsbegin and ttscommit around this statement.`);
  }
  return rows.map((row, i) => {
    const rec = newRecord(program, kinds ? classOfTable(program, row[TABLEID] as number) : cls);
    rec.f = row;
    if (target.b.temp) rec.b.temp = target.b.temp;
    if (target.b.link) rec.b.link = target.b.link;
    if (kind !== 'insert') Object.assign(rec.b, { orig: found[i][0]!.slice(), update: open.transaction });
    return rec;
  });
}
