// Reads and writes .zip files. The browser itself does the compression.

export interface Entry {
  /** With / between the folders. */
  path: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/** The file is no .zip, or one that this code cannot read. The message is for the person at the keyboard. */
export class ZipProblem extends Error {}

const MAX_FILES = 5_000;
const MAX_BYTES = 50_000_000;
const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
/** The names are in UTF-8. */
const UTF8 = 0x0800;
const STORED = 0;
const DEFLATED = 8;

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Packs or unpacks bytes. */
export async function pipe(bytes: Uint8Array<ArrayBuffer>, through: ReadableWritablePair<Uint8Array<ArrayBuffer>, BufferSource>, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([bytes]).stream().pipeThrough(through).getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.length;
    if (size > limit) {
      void reader.cancel();
      throw new ZipProblem('This .zip file holds more than the playground can take (50 MB).');
    }
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

/** Date and time in the format of MS-DOS, which .zip files use. */
function dosTime(date: Date): [time: number, day: number] {
  return [
    (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    ((Math.max(1980, date.getFullYear()) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  ];
}

export async function writeZip(entries: Entry[], date = new Date()): Promise<Uint8Array<ArrayBuffer>> {
  const [time, day] = dosTime(date);
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const directory: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const { path, bytes } of entries) {
    const name = new TextEncoder().encode(path);
    const packed = await pipe(bytes, new CompressionStream('deflate-raw'), Infinity);
    const isPacked = packed.length < bytes.length;
    const content = isPacked ? packed : bytes;
    const common = [[2, 20], [2, UTF8], [2, isPacked ? DEFLATED : STORED], [2, time], [2, day], [4, crc32(bytes)], [4, content.length], [4, bytes.length], [2, name.length], [2, 0]];
    const local = header([[4, LOCAL], ...common]);
    parts.push(local, name, content);
    directory.push(header([[4, CENTRAL], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), name);
    offset += local.length + name.length + content.length;
  }
  const size = directory.reduce((sum, part) => sum + part.length, 0);
  const end = header([[4, END], [2, 0], [2, 0], [2, entries.length], [2, entries.length], [4, size], [4, offset], [2, 0]]);
  return new Uint8Array(await new Blob([...parts, ...directory, end]).arrayBuffer());
}

/** Numbers with their size in bytes, the lowest byte first. */
function header(fields: number[][]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(fields.reduce((sum, [size]) => sum + size, 0));
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return bytes;
}

/** The files in a .zip, without the folders themselves. */
export async function readZip(bytes: Uint8Array<ArrayBuffer>): Promise<Entry[]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  // A comment of up to 64 KB can follow the end record.
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 22 - 0xffff) && view.getUint32(end, true) !== END) end--;
  if (end < 0 || bytes.length < 22 || view.getUint32(end, true) !== END) throw new ZipProblem('This is not a .zip file, or it is damaged.');
  const count = view.getUint16(end + 10, true);
  if (count > MAX_FILES) throw new ZipProblem('This .zip file holds more files than the playground can take (5,000).');
  const entries: Entry[] = [];
  let at = view.getUint32(end + 16, true);
  let left = MAX_BYTES;
  try {
    for (let i = 0; i < count; i++) {
      if (view.getUint32(at, true) !== CENTRAL) throw new RangeError();
      const flags = view.getUint16(at + 8, true);
      const method = view.getUint16(at + 10, true);
      const crc = view.getUint32(at + 16, true);
      const size = view.getUint32(at + 20, true);
      const nameSize = view.getUint16(at + 28, true);
      const local = view.getUint32(at + 42, true);
      const path = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameSize)).replaceAll('\\', '/');
      at += 46 + nameSize + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
      if (path.endsWith('/')) continue;
      if (flags & 1) throw new ZipProblem('This .zip file has a password. Pack it again without one.');
      if (method !== STORED && method !== DEFLATED) throw new ZipProblem(`${path} is packed in a way that a browser cannot open.`);
      if (view.getUint32(local, true) !== LOCAL) throw new RangeError();
      const from = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      if (from + size > bytes.length) throw new RangeError();
      const packed = bytes.slice(from, from + size);
      const content = method === STORED ? packed : await pipe(packed, new DecompressionStream('deflate-raw'), left);
      left -= content.length;
      if (left < 0) throw new ZipProblem('This .zip file holds more than the playground can take (50 MB).');
      if (crc32(content) !== crc) throw new RangeError();
      entries.push({ path, bytes: content });
    }
  } catch (e) {
    if (e instanceof ZipProblem) throw e;
    throw new ZipProblem('This .zip file is damaged.');
  }
  return entries;
}
