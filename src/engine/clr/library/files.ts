// System.IO: paths, streams, readers and writers. The disk that a program sees has only the text files of its project.
// Source: the .NET API reference, learn.microsoft.com/en-us/dotnet/api/system.io. The paths are those of Windows.

import { deleteFile, findFile, isFolder, makeFile, placeOf, setText, TEMP, type DiskFile, type Place } from '../../data/disk.ts';
import { checkLength, replaceIn, unsupported, type Context } from '../../runtime.ts';
import { define, defineEnum, type Clr, type Data, type Members } from '../types.ts';
import { fail, missing } from '../values.ts';
import { bytes, bytesOf, formatText, itemsOf, ofRange, present, show, texts } from './shared.ts';
import { decode, encode } from './text.ts';

// ---- Path

const checked = (path: string): string => (/["<>|\0-\x1F]/.test(path) ? fail('ArgumentException', 'Illegal characters in path.') : path);
const isRooted = (path: string): boolean => /^[\\/]|^.:/.test(checked(path));

function combine(parts: (string | null)[], names: string[]): string {
  parts.forEach((p, i) => p ?? missing(names[i] ?? 'paths'));
  let path = '';
  for (const part of parts.map((p) => checked(p!))) {
    if (part === '') continue;
    path = path === '' || isRooted(part) ? part : `${path}${/[\\/:]$/.test(path) ? '' : '\\'}${part}`;
  }
  return path;
}
const nameOf = (path: string): string => /[^\\/:]*$/.exec(checked(path))![0];
const extensionOf = (path: string): string => {
  const name = nameOf(path);
  const at = name.lastIndexOf('.');
  return at < 0 || at === name.length - 1 ? '' : name.slice(at);
};
function folderOf(path: string): string | null {
  if (path.trim() === '') return fail('ArgumentException', 'The path is not of a legal form.');
  const p = checked(path).replaceAll('/', '\\');
  if (/\\\\|~|(^|\\)\.{1,2}(\\|$)|[ .]$/.test(p)) return unsupported(`the folder of the path ${path}`);
  const root = /^(?:.:\\?|\\)?/.exec(p)![0].length;
  if (p.length === root) return null;
  return p.slice(0, Math.max(root, p.lastIndexOf('\\')));
}
const change = (path: string, extension: string | null): string => {
  const cut = checked(path).slice(0, path.length - nameOf(path).length + (nameOf(path).includes('.') ? nameOf(path).lastIndexOf('.') : nameOf(path).length));
  return extension === null ? cut : path === '' ? path : `${cut}${extension.startsWith('.') ? '' : '.'}${extension}`;
};
const orNull = <T>(run: (path: string) => T) => ([path]: (string | null)[]): T | null => (path === null ? null : run(path));

define('System.IO.Path', {
  kind: 'static', help: 'Works with the names of files and folders. It never looks at the disk.',
  members: {
    'static string Combine(string path1, string path2)': (list) => combine(list, ['path1', 'path2']),
    'static string Combine(string path1, string path2, string path3)': (list) => combine(list, ['path1', 'path2', 'path3']),
    'static string Combine(string path1, string path2, string path3, string path4)': (list) => combine(list, ['path1', 'path2', 'path3', 'path4']),
    'static string Combine(params string[] paths)': ([list]) => combine(itemsOf(present(list, 'paths') as Clr), []),
    'static string GetFileName(string path)': orNull(nameOf),
    'static string GetFileNameWithoutExtension(string path)': orNull((path) => nameOf(path).replace(/\.[^.]*$/, '')),
    'static string GetExtension(string path)': orNull(extensionOf),
    'static string GetDirectoryName(string path)': orNull(folderOf),
    'static string ChangeExtension(string path, string extension)': ([path, extension]) => (path === null ? null : change(path, extension)),
    'static bool HasExtension(string path)': ([path]) => path !== null && extensionOf(path) !== '',
    'static bool IsPathRooted(string path)': ([path]) => path !== null && isRooted(path),
    'static string GetPathRoot(string path)': orNull((path) => (/^[\\/]{2}/.test(path) ? unsupported('the root of a network path') : (/^(?:.:[\\/]?|[\\/])?/.exec(checked(path))![0]).replaceAll('/', '\\'))),
    'static readonly char DirectorySeparatorChar': () => '\\',
    'static readonly char AltDirectorySeparatorChar': () => '/',
    'static readonly char PathSeparator': () => ';',
    'static readonly char VolumeSeparatorChar': () => ':',
    'static string GetFullPath(string path)': null,
    'static string GetTempPath()': () => TEMP,
    'static string GetTempFileName()': null,
    'static string GetRandomFileName()': null,
  },
});

// ---- File and Directory

const check = (path: string | null): string => {
  if (path === null) return fail('ArgumentNullException', 'Path cannot be null.', 'path');
  if (path === '') return fail('ArgumentException', 'Empty path name is not legal.');
  if (path.trim() === '') return fail('ArgumentException', 'The path is not of a legal form.');
  return checked(path);
};
const noFile = (path: string): never => fail('IO.FileNotFoundException', `Could not find file '${path}'.`);
const isBusy = (path: string): never => fail('IO.IOException', `The process cannot access the file '${path}' because it is being used by another process.`);
/** The place of a path. .NET has an error of its own for a folder that does not exist. */
function placeIn(given: string | null): Place {
  const path = check(given);
  const place = placeOf(path);
  if (place) return place.name ? place : unsupported(`the file ${path}. It has no name`);
  if (!/^[A-Za-z]:\\[^\\/:*?"<>|]+(\\[^\\/:*?"<>|]+)*$/.test(path)) return unsupported(`the file ${path}. A program finds the text files of its project here, by the name alone or in ${TEMP}`);
  return fail('IO.DirectoryNotFoundException', `Could not find a part of the path '${path}'.`);
}
function reads(path: string | null, context: Context): DiskFile {
  const file = findFile(context, placeIn(path)) ?? noFile(path!);
  return file.isBusy ? isBusy(path!) : file;
}
function writes(path: string | null, context: Context, isNew: boolean): DiskFile {
  const place = placeIn(path);
  if (findFile(context, place)?.isBusy) isBusy(path!);
  const file = makeFile(context, place);
  if (isNew) setText(file, '');
  return file;
}
/** The end of the last line starts no new one. */
const linesOf = (text: string): string[] => text.split(/\r\n|\n|\r/).filter((line, i, all) => i < all.length - 1 || line !== '');
const joined = (list: Clr | null): string => itemsOf(present(list, 'contents') as Clr).map((line) => `${line ?? ''}\r\n`).join('');
function copy(from: string | null, to: string | null, context: Context): DiskFile {
  const file = findFile(context, placeIn(from)) ?? noFile(from!);
  if (file.isBusy) isBusy(from!);
  if (findFile(context, placeIn(to))) fail('IO.IOException', `The file '${to}' already exists.`);
  setText(makeFile(context, placeIn(to)), file.text);
  return file;
}

define('System.IO.File', {
  kind: 'static', help: 'Reads and writes the text files of the project.',
  members: {
    'static bool Exists(string path)': ([path], context) => {
      const place = path === null || path.trim() === '' || /["<>|\0-\x1F]/.test(path) ? undefined : placeOf(path);
      return place !== undefined && findFile(context, place) !== undefined;
    },
    'static string ReadAllText(string path)': ([path], context) => reads(path, context).text,
    'static string ReadAllText(string path, Encoding encoding)': ([path], context) => reads(path, context).text,
    'static string[] ReadAllLines(string path)': ([path], context) => texts(linesOf(reads(path, context).text)),
    'static byte[] ReadAllBytes(string path)': ([path], context) => bytes(encode(reads(path, context).text, UTF8)),
    'static StreamReader OpenText(string path)': ([path], context) => fileReader(path, context),
    'static StreamWriter CreateText(string path)': ([path], context) => fileWriter(path, context, false),
    'static StreamWriter AppendText(string path)': ([path], context) => fileWriter(path, context, true),
    'static void WriteAllText(string path, string contents)': ([path, text], context) => setText(writes(path, context, true), text ?? ''),
    'static void WriteAllLines(string path, string[] contents)': ([path, list], context) => {
      const text = joined(list);
      setText(writes(path, context, true), text);
    },
    'static void AppendAllText(string path, string contents)': ([path, text], context) => {
      const file = writes(path, context, false);
      setText(file, file.text + (text ?? ''));
    },
    'static void Delete(string path)': ([path], context) => {
      const file = findFile(context, placeIn(path));
      if (file?.isBusy) isBusy(path!);
      if (file) deleteFile(file);
    },
    'static void Copy(string sourceFileName, string destFileName)': ([from, to], context) => void copy(from, to, context),
    'static void Move(string sourceFileName, string destFileName)': ([from, to], context) => deleteFile(copy(from, to, context)),
    'static FileStream OpenRead(string path)': null, 'static FileStream Create(string path)': null, 'static void WriteAllBytes(string path, byte[] bytes)': null,
  },
});
define('System.IO.Directory', {
  kind: 'static', help: `Works with folders. The playground has only ${TEMP}, with the text files of the project.`,
  members: { 'static bool Exists(string path)': ([path]) => path !== null && isFolder(path), 'static string[] GetFiles(string path)': null, 'static string[] GetDirectories(string path)': null, 'static DirectoryInfo CreateDirectory(string path)': null, 'static void Delete(string path)': null },
});

// ---- streams

interface Bytes {
  bytes: number[];
  at: number;
  isOpen: boolean;
  /** Made from this array, which it shares with the program. Then "bytes" is empty. */
  array?: Clr;
  /** A reader took a part of it, and .NET reads ahead. */
  isUnsure?: boolean;
}
const MEMORY = 'System.IO.MemoryStream';
const streamOf = (o: Clr): Bytes => (o.v.isOpen ? o.v : fail('ObjectDisposedException', 'Cannot access a closed Stream.'));
const stream = (array?: Clr): Clr => ({ c: MEMORY, v: { bytes: [], at: 0, isOpen: true, ...(array && { array }) } satisfies Bytes });
const sizeOf = (s: Bytes): number => (s.array ? s.array.v.items.length : s.bytes.length);
const sliceOf = (s: Bytes, from = 0, to?: number): number[] => (s.array ? s.array.v.items.slice(from, to).map((b: Clr) => b.v) : s.bytes.slice(from, to));
const NO_ROOM = 'Memory stream is not expandable.';

function write(o: Clr, list: number[]): void {
  const s = streamOf(o);
  if (s.array) {
    if (s.at + list.length > sizeOf(s)) fail('NotSupportedException', NO_ROOM);
    replaceIn(s.array.v.items, s.at, list.length, list.map((v) => ({ c: 'System.Byte', v })));
    s.at += list.length;
    return;
  }
  checkLength(s.at + list.length);
  while (s.bytes.length < s.at) s.bytes.push(0);
  list.forEach((b, i) => (s.bytes[s.at + i] = b));
  s.at += list.length;
}
const position = (s: Bytes): number => (s.isUnsure ? unsupported('the Position of a stream while a StreamReader reads from it') : s.at);
function moveTo(s: Bytes, at: number): number {
  s.isUnsure = false;
  return (s.at = at);
}
const part = (buffer: Clr | null, offset: number, count: number): void => {
  if (buffer === null) fail('ArgumentNullException', 'Buffer cannot be null.', 'buffer');
  if (offset < 0) ofRange('offset', 'Non-negative number required.');
  if (count < 0) ofRange('count', 'Non-negative number required.');
  if (offset + count > buffer!.v.items.length) fail('ArgumentException', 'Offset and length were out of bounds for the array or count is greater than the number of elements from index to the end of the source collection.');
};
const close = ([o]: Clr[]): void => void (o.v.isOpen = false);

defineEnum('System.IO.SeekOrigin', { Begin: 0, Current: 1, End: 2 }, 'From where Seek counts.');
define('System.IO.Stream', {
  interfaces: ['System.IDisposable'], help: 'A row of bytes to read and write.',
  members: {
    'long Length { get; }': ([o]) => BigInt(sizeOf(streamOf(o))),
    'long Position { get; set; }': { get: ([o]) => BigInt(position(streamOf(o))), set: ([o, n]) => void (n < 0n ? ofRange('value', 'Non-negative number required.') : moveTo(streamOf(o), Number(n))) },
    'bool CanRead { get; }': ([o]) => o.v.isOpen,
    'bool CanSeek { get; }': ([o]) => o.v.isOpen,
    'bool CanWrite { get; }': ([o]) => o.v.isOpen,
    'int ReadByte()': ([o]) => {
      const s = streamOf(o);
      position(s);
      return s.at < sizeOf(s) ? (s.array ? s.array.v.items[s.at++].v : s.bytes[s.at++]) : -1;
    },
    'int Read(byte[] buffer, int offset, int count)': ([o, buffer, offset, count]) => {
      part(buffer, offset, count);
      const s = streamOf(o);
      const list = sliceOf(s, position(s), s.at + count);
      replaceIn(buffer.v.items, offset, list.length, list.map((v) => ({ c: 'System.Byte', v })));
      s.at += list.length;
      return list.length;
    },
    'void WriteByte(byte value)': ([o, b]) => write(o, [b]),
    'void Write(byte[] buffer, int offset, int count)': ([o, buffer, offset, count]) => {
      part(buffer, offset, count);
      write(o, bytesOf(buffer).slice(offset, offset + count));
    },
    'long Seek(long offset, SeekOrigin loc)': ([o, offset, from]) => {
      const s = streamOf(o);
      const at = Number(offset) + [0, from === 1 ? position(s) : 0, sizeOf(s)][from];
      return at < 0 ? fail('IO.IOException', 'An attempt was made to move the position before the beginning of the stream.') : BigInt(moveTo(s, at));
    },
    'void SetLength(long value)': ([o, n]) => {
      const s = streamOf(o);
      if (n < 0n) ofRange('value', 'Stream length must be non-negative and less than 2^31 - 1 - origin.');
      if (s.array) return void (Number(n) > sizeOf(s) ? fail('NotSupportedException', NO_ROOM) : Number(n) < sizeOf(s) && unsupported('a shorter MemoryStream that was made from an array'));
      checkLength(Number(n));
      while (s.bytes.length < Number(n)) s.bytes.push(0);
      s.bytes.length = Number(n);
      s.at = Math.min(s.at, Number(n));
    },
    'void CopyTo(Stream destination)': ([o, to]) => {
      const s = streamOf(o);
      write(present(to, 'destination') as Clr, sliceOf(s, position(s)));
      s.at = Math.max(s.at, sizeOf(s));
    },
    'void Flush()': () => undefined,
    'void Close()': close,
    'void Dispose()': close,
  },
});
define(MEMORY, {
  base: 'System.IO.Stream', help: 'A row of bytes in memory, instead of a file.',
  members: {
    'new()': () => stream(),
    'new(int capacity)': ([n]) => (n < 0 ? ofRange('capacity', 'Capacity must be positive.') : stream()),
    'new(byte[] buffer)': ([a]) => (a === null ? fail('ArgumentNullException', 'Buffer cannot be null.', 'buffer') : stream(a)),
    'byte[] ToArray()': ([o]) => bytes(sliceOf(o.v)),
    'byte[] GetBuffer()': null,
    'int Capacity { get; set; }': null,
    'void WriteTo(Stream stream)': ([o, to]) => write(present(to, 'stream') as Clr, sliceOf(streamOf(o))),
  },
});

// ---- readers

interface Reader {
  text: string;
  at: number;
  isOpen: boolean;
  /** The stream behind it, which is read at the first use. */
  stream?: Clr;
  encoding?: Clr;
  isRead?: boolean;
}
const UTF8: Clr = { c: 'System.Text.Encoding', v: { key: 'UTF8' } };
const [UTF16, UTF16_BE, UTF32]: Clr[] = ['Unicode', 'BigEndianUnicode', 'UTF32'].map((key) => ({ c: 'System.Text.Encoding', v: { key } }));

function readerOf(o: Clr, takesAll = false): Reader {
  const r = o.v as Reader;
  if (!r.isOpen) return fail('ObjectDisposedException', 'Cannot read from a closed TextReader.');
  if (r.stream && !r.isRead) {
    const s = streamOf(r.stream);
    let list = sliceOf(s, position(s));
    let encoding = r.encoding ?? UTF8;
    // A mark at the start tells the encoding.
    if (list[0] === 0xef && list[1] === 0xbb && list[2] === 0xbf) [list, encoding] = [list.slice(3), UTF8];
    else if (list[0] === 0xff && list[1] === 0xfe && list.length > 3 && !list[2] && !list[3]) [list, encoding] = [list.slice(4), UTF32];
    else if (list[0] === 0xff && list[1] === 0xfe) [list, encoding] = [list.slice(2), UTF16];
    else if (list[0] === 0xfe && list[1] === 0xff) [list, encoding] = [list.slice(2), UTF16_BE];
    // .NET reads 1,024 bytes at once.
    if (list.length > 1024) s.isUnsure = true;
    s.at = Math.max(s.at, sizeOf(s));
    Object.assign(r, { text: decode(list, encoding), at: 0, isRead: true });
  }
  if (takesAll && r.stream) (r.stream.v as Bytes).isUnsure = false;
  return r;
}
const readLine = ([o]: Clr[]): string | null => {
  const r = readerOf(o);
  if (r.at >= r.text.length) return null;
  const line = /[^\r\n]*/y;
  line.lastIndex = r.at;
  const text = line.exec(r.text)![0];
  r.at += text.length;
  r.at += r.text.startsWith('\r\n', r.at) ? 2 : r.at < r.text.length ? 1 : 0;
  return text;
};
const closeReader = ([o]: Clr[]): void => {
  o.v.isOpen = false;
  if (o.v.stream) o.v.stream.v.isOpen = false;
};
define('System.IO.TextReader', {
  interfaces: ['System.IDisposable'], help: 'Reads text character by character or line by line.',
  members: {
    'string ReadLine()': readLine,
    'string ReadToEnd()': ([o]) => {
      const r = readerOf(o, true);
      const text = r.text.slice(r.at);
      r.at = r.text.length;
      return text;
    },
    'int Read()': ([o]) => {
      const r = readerOf(o);
      return r.at < r.text.length ? r.text.charCodeAt(r.at++) : -1;
    },
    'int Peek()': ([o]) => {
      const r = readerOf(o);
      return r.at < r.text.length ? r.text.charCodeAt(r.at) : -1;
    },
    'void Close()': closeReader,
    'void Dispose()': closeReader,
  },
});
define('System.IO.StringReader', { base: 'System.IO.TextReader', help: 'Reads a text line by line.', members: { 'new(string s)': ([s]) => (s === null ? missing('s') : { c: 'System.IO.StringReader', v: { text: s, at: 0, isOpen: true } satisfies Reader }) } });
const streamReader = (from: Clr | null, encoding?: Clr): Clr => ({ c: 'System.IO.StreamReader', v: { text: '', at: 0, isOpen: true, stream: from === null ? missing('stream') : from, encoding } satisfies Reader });
/** A reader has its own copy of the text, so nothing else has to know that the file is open. */
const fileReader = (path: string | null, context: Context): Clr => ({ c: 'System.IO.StreamReader', v: { text: reads(path, context).text, at: 0, isOpen: true } satisfies Reader });
define('System.IO.StreamReader', {
  base: 'System.IO.TextReader', help: 'Reads text from a stream or a file.',
  members: {
    'new(Stream stream)': ([s]) => streamReader(s),
    'new(Stream stream, Encoding encoding)': ([s, encoding]) => streamReader(s, encoding ?? missing('encoding')),
    'new(string path)': ([path], context) => fileReader(path, context),
    'new(string path, Encoding encoding)': ([path], context) => fileReader(path, context),
    'bool EndOfStream { get; }': ([o]) => {
      const r = readerOf(o);
      return r.at >= r.text.length;
    },
    'Stream BaseStream { get; }': ([o]) => o.v.stream ?? unsupported('the BaseStream of a file'),
  },
});

// ---- writers

interface Writer {
  text: string;
  isOpen: boolean;
  newLine: string;
  /** Missing for a StringWriter, whose text is in a StringBuilder. */
  stream?: Clr;
  file?: DiskFile;
  builder?: Clr;
  encoding?: Clr;
  isMarked?: boolean;
  isDirect?: boolean;
}

/** Sends the text to the stream, in front of it once the mark of the encoding. */
function flush(w: Writer): void {
  if (w.file) {
    if (w.text) setText(w.file, w.file.text + w.text);
    w.text = '';
  }
  if (!w.stream) return;
  const mark = w.isMarked || !w.encoding ? [] : ({ UTF8: [0xef, 0xbb, 0xbf], Unicode: [0xff, 0xfe], BigEndianUnicode: [0xfe, 0xff], UTF32: [0xff, 0xfe, 0, 0] }[w.encoding.v.key as string] ?? []);
  w.isMarked = true;
  const list = [...mark, ...encode(w.text, w.encoding ?? UTF8)];
  w.text = '';
  if (list.length) write(w.stream, list);
}
function emit(o: Clr, text: string): void {
  const w = o.v as Writer;
  if (!w.isOpen) fail('ObjectDisposedException', 'Cannot write to a closed TextWriter.');
  if (w.builder) {
    const b = w.builder.v;
    checkLength(b.s.length + text.length);
    Object.assign(b, { s: b.s + text, capacity: undefined });
    return;
  }
  // .NET keeps 1,024 characters and sends them on when more come.
  for (let at = 0; at < text.length; ) {
    if (w.text.length === 1024) flush(w);
    const piece = text.slice(at, at + 1024 - w.text.length);
    w.text += piece;
    at += piece.length;
  }
  if (w.isDirect) flush(w);
}
const closeWriter = ([o]: Clr[]): void => {
  const w = o.v as Writer;
  if (w.isOpen) flush(w);
  w.isOpen = false;
  if (w.stream) w.stream.v.isOpen = false;
  if (w.file) w.file.isBusy = false;
};
const writing: Members = {
  'string NewLine { get; set; }': { get: ([o]) => o.v.newLine, set: ([o, s]) => void (o.v.newLine = s ?? '\r\n') },
  'void WriteLine()': ([o]) => emit(o, o.v.newLine),
  'void Flush()': ([o]) => (o.v.isOpen ? flush(o.v) : fail('ObjectDisposedException', 'Cannot write to a closed TextWriter.')),
  'void Close()': closeWriter,
  'void Dispose()': closeWriter,
};
const FULL: Record<string, string> = { string: 'String', char: 'Char', bool: 'Boolean', int: 'Int32', uint: 'UInt32', long: 'Int64', ulong: 'UInt64', float: 'Single', double: 'Double', decimal: 'Decimal' };
for (const end of ['', 'Line']) {
  const put = (o: Clr, text: string): void => emit(o, end ? text + o.v.newLine : text);
  for (const t of Object.keys(FULL)) writing[`void Write${end}(${t} value)`] = ([o, v], context) => put(o, v === null ? '' : show({ c: `System.${FULL[t]}`, v }, context));
  writing[`void Write${end}(object value)`] = ([o, v], context) => put(o, show(v, context));
  writing[`void Write${end}(char[] buffer)`] = ([o, a]) => put(o, a === null ? '' : itemsOf(a).join(''));
  const formatted = ([o, format, ...list]: Data[], context: Context): void => put(o, formatText(format, list, context));
  writing[`void Write${end}(string format, object arg0)`] = formatted;
  writing[`void Write${end}(string format, object arg0, object arg1)`] = formatted;
  writing[`void Write${end}(string format, object arg0, object arg1, object arg2)`] = formatted;
  writing[`void Write${end}(string format, params object[] arg)`] = ([o, format, a], context) => put(o, formatText(format, (present(a, format === null ? 'format' : 'arg') as Clr).v.items, context));
}
define('System.IO.TextWriter', { interfaces: ['System.IDisposable'], help: 'Writes text.', members: writing });
define('System.IO.StringWriter', {
  base: 'System.IO.TextWriter', help: 'Writes into a text. ToString gives it.',
  members: {
    'new()': () => ({ c: 'System.IO.StringWriter', v: { text: '', isOpen: true, newLine: '\r\n', builder: { c: 'System.Text.StringBuilder', v: { s: '' } } } satisfies Writer }),
    'new(StringBuilder sb)': ([sb]) => ({ c: 'System.IO.StringWriter', v: { text: '', isOpen: true, newLine: '\r\n', builder: present(sb, 'sb') as Clr } satisfies Writer }),
    'StringBuilder GetStringBuilder()': ([o]) => o.v.builder,
    'string ToString()': ([o]) => o.v.builder.v.s,
  },
});
const streamWriter = (to: Clr | null, encoding?: Clr): Clr => {
  const stream = present(to, 'stream');
  return { c: 'System.IO.StreamWriter', v: { text: '', isOpen: true, newLine: '\r\n', stream, encoding, isMarked: (stream.v as Bytes).at > 0 } satisfies Writer };
};
function fileWriter(path: string | null, context: Context, isMore: boolean): Clr {
  const file = writes(path, context, !isMore);
  file.isBusy = true;
  return { c: 'System.IO.StreamWriter', v: { text: '', isOpen: true, newLine: '\r\n', file } satisfies Writer };
}
define('System.IO.StreamWriter', {
  base: 'System.IO.TextWriter', help: 'Writes text into a stream or a file. Close it, or use using: only then the whole text is in the file.',
  members: {
    'new(Stream stream)': ([s]) => streamWriter(s),
    'new(Stream stream, Encoding encoding)': ([s, encoding]) => streamWriter(s, encoding ?? missing('encoding')),
    'new(string path)': ([path], context) => fileWriter(path, context, false),
    'new(string path, bool append)': ([path, isMore], context) => fileWriter(path, context, isMore),
    'bool AutoFlush { get; set; }': {
      get: ([o]) => o.v.isDirect ?? false,
      set: ([o, v]) => {
        o.v.isDirect = v;
        if (v) flush(o.v);
      },
    },
    'Stream BaseStream { get; }': ([o]) => o.v.stream ?? unsupported('the BaseStream of a file'),
  },
});
