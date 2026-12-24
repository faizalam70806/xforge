// Text files: TextIo and AsciiIo.
// Pages: https://learn.microsoft.com/en-us/dotnet/api/dynamics.ax.application.textio and its neighbours.
// They do not tell the standard delimiter between fields, so a program has to set one before it needs it.

import { findFile, makeFile, placeOf, setText, TEMP, type DiskFile } from '../data/disk.ts';
import { SYSTEM_ENUM } from '../enums.ts';
import { unsupported, type Con, type Context, type Obj, type Value } from '../runtime.ts';
import { BOOLEAN, CONTAINER, INT, STR, type Type } from '../types.ts';
import { params, type Builtin } from './builtin.ts';
import { create, method, VOID } from './objects.ts';

/** The places of the variables in f. */
const [FILE, MODE, AT, STATUS, IN_FIELD, IN_RECORD, OUT_FIELD, OUT_RECORD] = [0, 1, 2, 3, 4, 5, 6, 7];
const IO_STATUS: Type = { k: 'enum', name: 'IO_Status' };

const fileOf = (f: Value[]): DiskFile => (f[FILE] as unknown as DiskFile | null) ?? unsupported('a file after finalize has closed it');

function open(cls: string, path: string, given: string, context: Context): Obj | null {
  const mode = given.toLowerCase();
  if (!['r', 'w', 'a'].includes(mode)) unsupported(`${cls} with the mode "${given}". It can be "r" to read, "w" to write and "a" to write behind the text that is there`);
  const place = placeOf(path);
  if (!place) return unsupported(`the folder of ${path}. A program finds only the text files of its project here, so write ${/[^\\/]*$/.exec(path)![0]} or ${TEMP}${/[^\\/]*$/.exec(path)![0]}`);
  const found = findFile(context, place);
  // The examples of Microsoft test the object itself: if (!file) throw error(...);
  if (mode === 'r' && !found) return null;
  if (found?.isBusy) return unsupported(`opening ${found.name} while the program still writes it. Call finalize() of the other object first`);
  const file = found ?? makeFile(context, place);
  if (mode === 'w') setText(file, '');
  if (mode !== 'r') file.isBusy = true;
  return { cls, f: [file as unknown as Value, mode, 0, SYSTEM_ENUM.IO_Status.Ok, null, null, null, '\r\n'] };
}

function textOf(v: Value): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  return unsupported('writing a real, a date, an enum or a boolean into a file. Turn it into a text first, with num2Str, date2Str or strFmt');
}

function write(cls: string, f: Value[], values: Value[]): Value {
  const file = fileOf(f);
  if (f[MODE] === 'r') return unsupported(`writing with a ${cls} that was opened to read`);
  if (values.length > 1 && f[OUT_FIELD] === null) return unsupported(`${values.length} fields without a sign between them. Set it first, for example with outFieldDelimiter(",")`);
  setText(file, file.text + values.map(textOf).join((f[OUT_FIELD] as string | null) ?? '') + (f[OUT_RECORD] as string));
  return true;
}

/** The next record. At the end of the file it is an empty container, and the status is no longer Ok. */
function read(cls: string, f: Value[]): Con {
  const { text } = fileOf(f);
  if (f[MODE] !== 'r') return unsupported(`reading with a ${cls} that was opened to write`);
  if (f[IN_FIELD] === null) return unsupported('reading without a sign between the fields. Set it first, for example with inFieldDelimiter(",")');
  const at = f[AT] as number;
  if (at >= text.length) {
    f[STATUS] = SYSTEM_ENUM.IO_Status.FileTooShort;
    return { items: [] };
  }
  // A file from the editor ends its lines with \n, one from Windows with \r\n.
  const wanted = (f[IN_RECORD] as string | null) ?? '\r\n';
  const sign = wanted === '\r\n' && !text.includes('\r\n') ? '\n' : wanted;
  if (sign === '') return unsupported('reading without a sign between the records');
  const end = text.indexOf(sign, at);
  const record = text.slice(at, end < 0 ? undefined : end);
  f[AT] = end < 0 ? text.length : end + sign.length;
  f[STATUS] = SYSTEM_ENUM.IO_Status.Ok;
  return { items: f[IN_FIELD] === '' ? [record] : record.split(f[IN_FIELD] as string) };
}

const NEW = 'Opens a text file of the project: "r" reads it, "w" writes a new one, "a" adds to the end. Gives null when there is no file to read.';

export const FILES: Builtin[] = ['TextIo', 'AsciiIo'].flatMap((cls): Builtin[] => {
  const sign = (name: string, at: number, help: string): Builtin =>
    method(cls, name, params(['_value?', STR]), STR, help, (f, [v]) => (v === undefined ? ((f[at] as string | null) ?? unsupported(`the standard value of ${name}`)) : (f[at] = v)));
  return [
    {
      ...create(cls, params(['_file', STR], ['_mode', STR], ...(cls === 'TextIo' ? [['_codePage?', INT] as [string, Type]] : [])), NEW, () => []),
      run: ([path, mode], context) => open(cls, path as string, mode as string, context),
    },
    { ...method(cls, 'write', [], BOOLEAN, 'Writes one record. Each value is a field of it.', (f, values) => write(cls, f, values)), variadic: true, elements: false },
    method(cls, 'writeExp', params(['_data', CONTAINER]), BOOLEAN, 'Writes one record. Each value of the container is a field of it.', (f, [data]) => write(cls, f, (data as Con).items)),
    method(cls, 'read', [], CONTAINER, 'Reads the next record. Each field is a value of the container. At the end of the file, the container is empty.', (f) => read(cls, f)),
    method(cls, 'status', [], IO_STATUS, 'Tells whether the last step worked: IO_Status::Ok. At the end of the file it is another value.', (f) => f[STATUS]),
    sign('inFieldDelimiter', IN_FIELD, 'The sign between two fields when the program reads, such as ",".'),
    sign('inRecordDelimiter', IN_RECORD, 'The sign between two records when the program reads, such as "\\r\\n".'),
    sign('outFieldDelimiter', OUT_FIELD, 'The sign between two fields when the program writes, such as ",".'),
    sign('outRecordDelimiter', OUT_RECORD, 'The sign behind each record when the program writes. Without a call it is a new line.'),
    method(cls, 'finalize', [], VOID, 'Closes the file.', (f) => {
      const file = f[FILE] as unknown as DiskFile | null;
      if (file && f[MODE] !== 'r') file.isBusy = false;
      f[FILE] = null;
      return null;
    }),
  ];
});
