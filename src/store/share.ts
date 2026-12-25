// A program as a link. The code itself is behind the # of the address, which a browser never sends to a server.

import { NameProblem, Workspace, type FileKind, type Item } from './workspace.ts';
import { crc32, pipe } from './zip.ts';

export interface SharedFile {
  name: string;
  kind: FileKind;
  text: string;
}

export interface Shared {
  name: string;
  /** The first one is the file to open. */
  files: SharedFile[];
}

/** The link cannot be used. The message is for the person at the keyboard. */
export class LinkProblem extends Error {}

const START = '#program=';
/** Before the code, so that a later format can be another one. */
const FORMAT = '1.';
/** Longer links break in too many places. */
export const MAX_LINK = 60_000;
/** Some programs for messages cut off what is longer. */
export const LONG_LINK = 8_000;
/** A link holds the place in this list, so the order stays. */
const KINDS: FileKind[] = ['class', 'enum', 'table', 'label', 'sql', 'text', 'form'];
const MAX_FILES = 200;
const MAX_BYTES = 2_000_000;

/** Letters that an address can hold as they are. */
const toLetters = (bytes: Uint8Array): string => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const fromLetters = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

export const hasProgram = (hash: string): boolean => hash.startsWith(START);

/** What stands behind the address of the page. */
export async function writeLink({ name, files }: Shared): Promise<string> {
  const text = JSON.stringify([name, ...files.map((f) => [KINDS.indexOf(f.kind), f.name, f.text])]);
  const bytes = new TextEncoder().encode(text);
  const packed = await pipe(bytes, new CompressionStream('deflate-raw'), Infinity);
  const all = new Uint8Array(packed.length + 4);
  new DataView(all.buffer).setUint32(0, crc32(bytes));
  all.set(packed, 4);
  return START + FORMAT + toLetters(all);
}

export async function readLink(hash: string): Promise<Shared> {
  const damaged = new LinkProblem('This link is damaged. Often a part at its end is missing. Ask for the link again, or for the .zip file');
  const code = hash.slice(START.length);
  if (!code.startsWith(FORMAT)) throw /^\d+\./.test(code) ? new LinkProblem('This link comes from a newer version of the page. Load the page again') : damaged;
  let value: unknown;
  try {
    const all = fromLetters(code.slice(FORMAT.length));
    const bytes = await pipe(all.slice(4), new DecompressionStream('deflate-raw'), MAX_BYTES);
    if (crc32(bytes) !== new DataView(all.buffer).getUint32(0)) throw damaged;
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw damaged;
  }
  // Anybody can write a link, so nothing in it is certain.
  if (!Array.isArray(value) || typeof value[0] !== 'string') throw damaged;
  const [name, ...list] = value as [string, ...unknown[]];
  const files = list.map((entry): SharedFile => {
    if (!Array.isArray(entry)) throw damaged;
    const [kind, own, text] = entry as unknown[];
    if (typeof kind !== 'number' || !KINDS[kind] || typeof own !== 'string' || typeof text !== 'string') throw damaged;
    return { kind: KINDS[kind], name: own, text };
  });
  if (!files.length || files.length > MAX_FILES) throw damaged;
  return { name, files };
}

/** Makes a new project out of a link. A project that already holds exactly the same is opened instead. */
export function addShared(workspace: Workspace, { name, files }: Shared): { project: Item; open: Item; isNew: boolean } {
  const key = (f: { kind: string; name: string; text?: string }): string => JSON.stringify([f.kind, f.name, f.text]);
  const wanted = files.map(key).sort().join('\n');
  for (const project of workspace.projects) {
    const own = workspace.files(project.id);
    if (own.length === files.length && own.map(key).sort().join('\n') === wanted) return { project, open: own.find((f) => key(f) === key(files[0]))!, isNew: false };
  }
  const add = (to: Workspace): { project: Item; open: Item } => {
    const project = to.create('project', to.freeName('project', name.trim().slice(0, 80) || 'Shared program', null), null);
    // The files of a project can be in folders, but in a link they are all in one place.
    const [open] = files.map((f) => to.create(f.kind, to.freeName(f.kind, f.name, project.id), project.id, f.text));
    return { project, open };
  };
  try {
    // First without the files of the person, so that nothing stays behind when a name does not work.
    add(new Workspace());
    return { ...add(workspace), isNew: true };
  } catch (e) {
    if (!(e instanceof NameProblem)) throw e;
    throw new LinkProblem('This link has files with names that the page cannot use');
  }
}
