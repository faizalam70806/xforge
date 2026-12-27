// While somebody writes, the code is broken most of the time. An export then takes along every letter, or says why it cannot.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readModel, writeModel } from '../src/store/fo-files.ts';

const CODE = `using System.IO;

[Marked(1)]
public class CustLoanDemo extends Base
{
    int count = first(1);
    [SysTestMethod, Marked('a')]
    public int second(int _a = 1, str _b = '')
    {
        return values[1];
    }

    /// Third
    void third() { this.second(2); }
}
// the end
`;

/** The code with one place cut off, taken out, or with something more. */
function* broken(code: string): Generator<string> {
  for (let i = 0; i <= code.length; i++) {
    yield code.slice(0, i);
    yield code.slice(i);
    yield code.slice(0, i) + code.slice(i + 1);
    for (const more of ['[', ']', '(', ')', '{', '}', ';', '=', '"', '/*', ' class ']) yield code.slice(0, i) + more + code.slice(i);
  }
  for (let i = 0; i < code.length; i += 7) for (let j = i; j < code.length; j += 11) yield code.slice(0, i) + code.slice(j);
}

const exported = (text: string): { left: string[]; back: string } => {
  const { entries, left } = writeModel('Mine', [{ kind: 'class', name: 'Half', text }]);
  return { left, back: readModel(entries.map((e) => ({ path: e.path, bytes: new TextEncoder().encode(e.text) }))).files.map((f) => f.text).join('\n') };
};

const count = (text: string): Map<string, number> => {
  const letters = new Map<string, number>();
  for (const c of text.replace(/\s/g, '')) letters.set(c, (letters.get(c) ?? 0) + 1);
  return letters;
};

test('half-written code goes along whole, or the export gives a reason', () => {
  let [whole, refused] = [0, 0];
  for (const text of broken(CODE)) {
    const { left, back } = exported(text);
    if (left.length) {
      refused++;
      continue;
    }
    const there = count(back);
    for (const [letter, n] of count(text)) assert.ok((there.get(letter) ?? 0) >= n, `${letter} is lost in:\n${text}\n--- became:\n${back}`);
    whole++;
  }
  assert.ok(whole > 1000 && refused > 1000, `${whole} whole, ${refused} refused`);
});

test('text after an open comment is not lost', () => {
  const { left, back } = exported('class A\n{\n    void m()\n    {\n    }\n}\n/* later:\nvoid important() { }\n');
  assert.deepEqual(left, []);
  assert.match(back, /\/\* later:\nvoid important\(\) \{ \}/);
  assert.deepEqual(exported('class A\n{\n    void m()\n    {\n    }\n\n    /* later:\n    void important() { }\n}\n').left, ['Half: a { or a } is missing']);
});

test('a class without a name makes no file', () => {
  assert.deepEqual(exported('class [Tag] class A\n{\n}\n').left, ['Half: a class has no name']);
  assert.deepEqual(exported('class {\n}\n').left, ['Half: a class has no name']);
});

test('a bracket that is not closed yet', () => {
  const open = ['Half: a ( or a [ is not closed'];
  assert.deepEqual(exported('class A\n{\n    void m(int _a\n    {\n    }\n}\n').left, open);
  assert.deepEqual(exported('class A\n{\n    [SysTestMethod\n    void m()\n    {\n    }\n}\n').left, open);
  assert.deepEqual(exported('[Marked(\nclass A\n{\n}\n').left, open);
  // Inside of a method it is a mistake of that method only.
  const { left, back } = exported('class A\n{\n    void m()\n    {\n        info(\n    }\n\n    void n()\n    {\n    }\n}\n');
  assert.deepEqual([left, back], [[], 'class A\n{\n    void m()\n    {\n        info(\n    }\n\n    void n()\n    {\n    }\n}\n']);
});
