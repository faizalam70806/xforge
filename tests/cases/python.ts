// Programs whose answer comes from the standard library of Python, which has its own code for the same work (python.txt).
// node tests/cases/python.ts --write runs the Python part with the python3 of this computer and writes the answers again.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { compare, type Case } from './case.ts';

const FILE = new URL('./python.txt', import.meta.url);
const IMPORTS = 'import math, datetime, calendar, itertools, functools, collections, hashlib, zlib, base64, binascii, statistics, string, re, textwrap, json, csv, io, heapq, bisect, graphlib, fractions, decimal, operator, urllib.parse, html, difflib, struct, colorsys, unicodedata\n';

interface Part {
  head: string;
  /** Lines of Python. */
  python: string[];
  code: string[];
  answer: string[];
}
/** "### name | what it is", "#py " with Python, the program in X++, and "=> " with each message. */
const parts = (): { top: string; list: Part[] } => {
  const [top, ...rest] = readFileSync(FILE, 'utf8').split(/^### /m);
  return {
    top,
    list: rest.map((part) => {
      const [head, ...lines] = part.trimEnd().split('\n');
      const is = (mark: string): string[] => lines.filter((l) => l.startsWith(mark)).map((l) => l.slice(mark.length));
      return { head, python: is('#py '), code: lines.filter((l) => !/^(#py |=>)/.test(l)), answer: is('=>').map((l) => l.replace(/^ /, '')) };
    }),
  };
};

export const pythonCases = (): Case[] => parts().list.map(({ head, python, code, answer }) => {
  const [id, what] = head.split(' | ');
  if (!what || !python.length || !answer.length) throw new Error(`${id} in python.txt needs a title, a line of Python and an answer`);
  const text = code.join('\n').trim();
  return { id, source: `Python 3, standard library: ${python.join(' ; ')}`, code: text, check: () => compare(text, answer) };
});

if (process.argv.includes('--write')) {
  const { top, list } = parts();
  const answers = list.map(({ head, python }) => {
    try {
      return execFileSync('python3', ['-I', '-c', `${IMPORTS}${python.join('\n')}`], { encoding: 'utf8' }).replace(/\n$/, '').split('\n');
    } catch (e) {
      throw new Error(`${head}: ${(e as { stderr?: string }).stderr}`);
    }
  });
  writeFileSync(FILE, top + list.map((p, i) => `### ${p.head}\n${p.python.map((l) => `#py ${l}\n`).join('')}${p.code.join('\n').trim()}\n${answers[i].map((l) => `=>${l && ` ${l}`}\n`).join('')}`).join('\n'));
}
