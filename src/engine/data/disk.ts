// The text files that a program reads and writes: those of its project. They have no folders for a program,
// so a path is either only a name, or a name in C:\ or C:\Temp. All other folders do not exist.

import { checkLength, RunError, unsupported, type Context } from '../runtime.ts';

export interface DiskFile {
  name: string;
  text: string;
  /** The folder that the program uses for it. A second one would be another file. */
  folder?: string;
  /** Somebody writes, so nobody else can open it. */
  isBusy?: boolean;
  isChanged?: boolean;
  /** Deleted, but the page does not know it yet. */
  isGone?: boolean;
}
/** By name in lower case. */
export type Disk = Record<string, DiskFile>;

export const TEXT_ENDINGS = ['.txt', '.csv', '.tsv', '.json', '.log'];
const MAX_FILES = 200;
export const TEMP = 'C:\\Temp\\';
const FOLDERS = new Set(['', 'c:\\', 'c:\\temp\\']);

export interface Place {
  name: string;
  folder: string;
}

/** Nothing when the folder does not exist. */
export function placeOf(path: string): Place | undefined {
  const [, folder, name] = /^(.*\\)?([^\\]*)$/s.exec(path.replaceAll('/', '\\'))!;
  return FOLDERS.has((folder ?? '').toLowerCase()) ? { name, folder: (folder ?? '').toLowerCase() } : undefined;
}

export const isFolder = (path: string): boolean => FOLDERS.has(`${path.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase()}\\`);

function sameFolder(file: DiskFile, { name, folder }: Place): DiskFile {
  if ((file.folder ??= folder) !== folder) unsupported(`two files with the name ${name} in different folders`);
  return file;
}

export function findFile({ state }: Context, place: Place): DiskFile | undefined {
  const file = state.data.disk[place.name.toLowerCase()];
  return file && !file.isGone ? sameFolder(file, place) : undefined;
}

/** The file, empty when it is new. */
export function makeFile(context: Context, place: Place): DiskFile {
  const { disk } = context.state.data;
  const key = place.name.toLowerCase();
  const found = findFile(context, place);
  if (found) return found;
  if (!TEXT_ENDINGS.some((end) => key.endsWith(end) && key.length > end.length)) unsupported(`the file ${place.name}. The playground keeps files that end in ${TEXT_ENDINGS.join(', ').replace(/, (?=[^,]*$)/, ' or ')}`);
  if (Object.keys(disk).length >= MAX_FILES) throw new RunError(`The program has more files than the playground allows (${MAX_FILES}).`, 'limit');
  return (disk[key] = { name: place.name, text: '', folder: place.folder, isChanged: true });
}

export function setText(file: DiskFile, text: string): void {
  checkLength(text.length);
  file.text = text;
  file.isChanged = true;
}

export function deleteFile(file: DiskFile): void {
  setText(file, '');
  file.isGone = true;
}
