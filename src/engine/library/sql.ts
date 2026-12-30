// SQL inside of X++: Statement and ResultSet. A Connection and the classes for permissions are written in X++ (system/files.ts).
// Pages: https://learn.microsoft.com/en-us/previous-versions/dotnet/api/dynamics.ax.application.statement and its neighbours,
// and dev-itpro/dev-ref/query-with-parameters.

import { RunError, unsupported, type Box, type Context, type Obj, type Value } from '../runtime.ts';
import { openSession, sessions } from '../sql/run.ts';
import type { SqlItem, SqlParameter, SqlResult } from '../sql/session.ts';
import { BIGINT, convert, FIRST_DAY_1900, FLOAT, INT, isNumber, isText, isTime, isWhole, nvarchar, textOf, TICKS_DAY, toDec, typeText, type SqlType, type V } from '../sql/values.ts';
import { BOOLEAN, DATE, GUID, INT as X_INT, INT64, REAL, STR, UTCDATETIME, type Type } from '../types.ts';
import { params, type Builtin } from './builtin.ts';
import { classType, create, method } from './objects.ts';
import { elementsOf, valuesOf } from './sorted.ts';

/** The place of a result in the variables of a ResultSet. It is data like everything else in there. */
interface Rows {
  results: SqlResult;
}
const rowsOf = (f: Value[]): SqlResult => (f[0] as unknown as Rows).results;

function run(sql: string, parameters: SqlParameter[], { program, state, host }: Context): { results: SqlResult[]; counts: number[] } {
  const { data } = state;
  if (!sessions.has(data)) {
    openSession(program, data, {
      show: () => undefined, now: () => host.now?.() ?? Date.now(), random: Math.random, company: state.company, user: 'Admin',
    }, () => state.tts > 0);
  }
  const session = sessions.get(data)!;
  const results: SqlResult[] = [];
  const errors: (SqlItem & { k: 'error' })[] = [];
  session.results = results;
  session.counts.length = 0;
  session.host = { ...session.host, show: (item) => item.k === 'error' && errors.push(item) };
  for (const _ of session.script(sql, parameters));
  const [error] = errors;
  if (error?.isOurs) return unsupported(error.text.replace(/^Not supported yet: /, ''));
  // The example of the Connection class catches a query that failed as Exception::Error.
  if (error) throw new RunError(`SQL error ${error.number}: ${error.text}`, 'error', ERROR);
  return { results, counts: [...session.counts] };
}

/** The values that a Map gives to the names in the SQL. */
function parameters(map: Value): SqlParameter[] {
  if (map === null) return [];
  const { f } = map as Obj;
  const [names, values] = [elementsOf(f[2]), valuesOf(f[2])];
  return names.map((name, i) => ({ name: `@${String(name).replace(/^@/, '').toLowerCase()}`, ...sqlValue(values[i]) }));
}

function sqlValue(v: Value): { type: SqlType; value: V } {
  switch (typeof v) {
    case 'string':
      return { type: nvarchar(4000), value: v };
    case 'number':
      return { type: INT, value: v };
    case 'bigint':
      return { type: BIGINT, value: v };
    case 'boolean':
      return { type: { k: 'bit' }, value: v ? 1 : 0 };
  }
  if (v !== null && 'm' in v) return { type: { k: 'decimal', p: 38, s: Math.min(v.s, 28) }, value: v };
  if (v !== null && 't' in v) {
    const box = v as Box;
    if (box.t === 'enum') return { type: INT, value: box.v as number };
    if (box.t === 'date') return { type: { k: 'date' }, value: FIRST_DAY_1900 + BigInt(box.v) * TICKS_DAY };
    if (box.t === 'utcdatetime') return { type: { k: 'datetime2', p: 7 }, value: FIRST_DAY_1900 + BigInt(box.v) * 10_000_000n };
    return { type: { k: 'uniqueidentifier' }, value: String(box.v) };
  }
  return unsupported('this kind of value as an SQL parameter');
}

/** Exception::Error */
const ERROR = 3;

const MAP = classType('Map');
const RESULT = classType('ResultSet');
const query = (sql: string, list: SqlParameter[], context: Context): Value => {
  const [first] = run(sql, list, context).results;
  return { cls: 'ResultSet', f: [{ results: first ?? { cols: [], rows: [] } } as unknown as Value, 0] };
};
// How many rows the first statement changed.
const update = (sql: string, list: SqlParameter[], context: Context): Value => run(sql, list, context).counts[0] ?? 0;

/** Reads a column of the current row. NULL gives the empty value of the type. */
function getter(name: string, returns: Type, empty: Value, help: string, fits: (t: SqlType) => boolean, read: (v: NonNullable<V>, t: SqlType) => Value): Builtin {
  return method('ResultSet', name, params(['_column', X_INT]), returns, help, (f, [column]) => {
    const { v, type } = cell(f, column as number);
    if (!fits(type)) return unsupported(`${name} for a column of the type ${typeText(type)}`);
    return v === null ? empty : read(v, type);
  });
}

function cell(f: Value[], column: number): { v: V; type: SqlType } {
  const { cols, rows } = rowsOf(f);
  const row = rows[(f[1] as number) - 1];
  if (!row) throw new RunError(f[1] === 0 ? 'Call next() before you read a column. It goes to the first row.' : 'There is no row any more: next() gave false.');
  if (column < 1 || column > cols.length) throw new RunError(`The result has ${cols.length} column${cols.length === 1 ? '' : 's'}, so there is no column ${column}. The first one has the number 1.`);
  return { v: row[column - 1], type: cols[column - 1].type };
}

const isDay = (t: SqlType): boolean => isTime(t) && t.k !== 'time';
const isNothing = (t: SqlType): boolean => t.k === 'null';

export const SQL: Builtin[] = [
  create('Statement', [], 'Sends SQL to the database. Connection.createStatement() makes one.', () => []),
  method('Statement', 'executeQuery', params(['_sql', STR]), RESULT, 'Runs a SELECT and gives its rows as a ResultSet.', (_, [sql], context) => query(sql as string, [], context)),
  method('Statement', 'executeQueryWithParameters', params(['_sql', STR], ['_parameters', MAP]), RESULT, 'Runs a SELECT with values for names such as @Name. No value can change the SQL.', (_, [sql, map], context) => query(sql as string, parameters(map), context)),
  method('Statement', 'executeUpdate', params(['_sql', STR]), X_INT, 'Runs an INSERT, UPDATE or DELETE and gives the number of rows.', (_, [sql], context) => update(sql as string, [], context)),
  method('Statement', 'executeUpdateWithParameters', params(['_sql', STR], ['_parameters', MAP]), X_INT, 'Runs an INSERT, UPDATE or DELETE with values for names such as @Name.', (_, [sql, map], context) => update(sql as string, parameters(map), context)),
  method('Statement', 'close', [], { k: 'void' }, 'Ends the statement.', () => null),

  method('ResultSet', 'next', [], BOOLEAN, 'Goes to the next row, and gives false when there is none.', (f) => {
    const { cols, rows } = rowsOf(f);
    if (!cols.length) throw new RunError('This SQL gave no rows to read. Use executeUpdate for INSERT, UPDATE and DELETE.');
    f[1] = Math.min((f[1] as number) + 1, rows.length + 1);
    return (f[1] as number) <= rows.length;
  }),
  getter('getString', STR, '', 'Gives a column of the row as text.', (t) => isText(t) || isWhole(t) || t.k === 'uniqueidentifier' || isNothing(t), (v, t) => textOf(v, t)),
  getter('getInt', X_INT, 0, 'Gives a column of the row as an int.', (t) => isWhole(t) || isNothing(t), (v, t) => convert(v, t, INT) as number),
  getter('getInt64', INT64, 0n, 'Gives a column of the row as an int64, such as a RecId.', (t) => isWhole(t) || isNothing(t), (v, t) => convert(v, t, BIGINT) as bigint),
  getter('getReal', REAL, { m: 0n, s: 0 }, 'Gives a column of the row as a real.', (t) => isNumber(t) || isNothing(t), (v, t) => plain(toDec(convert(v, t, t.k === 'float' || t.k === 'real' ? FLOAT : t), t))),
  getter('getBoolean', BOOLEAN, false, 'Gives a column of the row as a boolean.', (t) => isWhole(t) || isNothing(t), (v) => v !== 0 && v !== 0n),
  getter('getDate', DATE, 0, 'Gives a column of the row as a date.', (t) => isDay(t) || isNothing(t), (v) => Number(((v as bigint) - FIRST_DAY_1900) / TICKS_DAY)),
  getter('getDateTime', UTCDATETIME, 0, 'Gives a column of the row as a utcdatetime.', (t) => isDay(t) || isNothing(t), (v) => Number(((v as bigint) - FIRST_DAY_1900) / 10_000_000n)),
  getter('getGuid', GUID, '00000000-0000-0000-0000-000000000000', 'Gives a column of the row as a guid.', (t) => t.k === 'uniqueidentifier' || isNothing(t), (v) => v as string),
  method('ResultSet', 'wasNull', params(['_column', X_INT]), BOOLEAN, 'Tells if a column of the row is NULL.', (f, [column]) => cell(f, column as number).v === null),
  method('ResultSet', 'getMetaData', [], classType('ResultSetMetaData'), 'Tells which columns the result has.', (f) => ({ cls: 'ResultSetMetaData', f: [f[0]] })),
  method('ResultSet', 'close', [], { k: 'void' }, 'Ends the result.', () => null),
  method('ResultSetMetaData', 'getColumnCount', [], X_INT, 'Gives the number of columns.', (f) => rowsOf(f).cols.length),
  method('ResultSetMetaData', 'getColumnName', params(['_column', X_INT]), STR, 'Gives the name of a column.', (f, [column]) => {
    const { cols } = rowsOf(f);
    return cols[(column as number) - 1]?.name ?? unsupported(`the name of the column ${column} of ${cols.length}`);
  }),
];

/** 5000.000000 of the database is the real 5000. */
function plain({ m, s }: { m: bigint; s: number }): Value {
  let [value, scale] = [m, s];
  while (scale > 0 && value % 10n === 0n) [value, scale] = [value / 10n, scale - 1];
  return { m: value, s: scale };
}

