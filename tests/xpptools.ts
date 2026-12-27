// Real object files of F&O: https://github.com/TrudAX/XppTools (MIT, Copyright (c) 2019 Denis Trunin).
// They are not part of this repo. The test gets one fixed commit and keeps it beside the packages.

import { execFileSync } from 'node:child_process';
import { existsSync, globSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export const COMMIT = '8f525fcb0276baae57db1fb534a144f4d234b2dd';
const CACHE = new URL('../node_modules/.cache/', import.meta.url).pathname;
const FOLDER = join(CACHE, `XppTools-${COMMIT.slice(0, 12)}`);

/** Gives back the reason when the files cannot be here. */
export function fetchXppTools(): string | undefined {
  if (existsSync(FOLDER)) return undefined;
  const fresh = `${FOLDER}.new`;
  rmSync(fresh, { recursive: true, force: true });
  mkdirSync(fresh, { recursive: true });
  // The files stay as they are in the commit, whatever the computer does with the ends of lines.
  const git = (...args: string[]): void => void execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'advice.detachedHead=false', ...args], { cwd: fresh, stdio: 'pipe', timeout: 120_000 });
  try {
    git('init', '-q');
    git('fetch', '-q', '--depth', '1', 'https://github.com/TrudAX/XppTools.git', COMMIT);
    git('checkout', '-q', 'FETCH_HEAD');
  } catch (e) {
    rmSync(fresh, { recursive: true, force: true });
    if (process.env.CI) throw e;
    return 'the files of XppTools come from GitHub once, and that did not work now';
  }
  renameSync(fresh, FOLDER);
  return undefined;
}

export interface RealFile {
  path: string;
  bytes: Buffer;
}

/** All files of these kinds, such as AxTable. */
export const realFiles = (...kinds: string[]): RealFile[] =>
  kinds.flatMap((kind) => globSync(`*/*/${kind}/*.xml`, { cwd: FOLDER }).sort().map((path) => ({ path, bytes: readFileSync(join(FOLDER, path)) })));
