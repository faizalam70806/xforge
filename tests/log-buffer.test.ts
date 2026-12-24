import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LogBuffer } from '../src/worker/log-buffer.ts';
import { MAX_LOG } from '../src/worker/protocol.ts';

/** Does with a list what the panel does with the screen. */
function screen(buffer: LogBuffer, shown: string[]): number {
  const update = buffer.take();
  if (!update) return 0;
  shown.length = update.keep;
  shown.push(...update.items.map((i) => i.text));
  return update.dropped;
}

test('messages that a program takes back leave the screen', () => {
  const buffer = new LogBuffer();
  const shown: string[] = [];
  const add = (...texts: string[]): void => texts.forEach((t) => buffer.add({ level: 'info', text: t }));
  add('a', 'b', 'c');
  screen(buffer, shown);
  add('d');
  buffer.cut(2);
  add('e', 'f');
  buffer.cut(3);
  screen(buffer, shown);
  assert.deepEqual(shown, ['a', 'b', 'e']);
  assert.equal(buffer.take(), undefined);
});

test('a program with very many messages keeps the first ones', () => {
  const buffer = new LogBuffer();
  const shown: string[] = [];
  for (let i = 0; i < MAX_LOG + 5; i++) buffer.add({ level: 'info', text: 'x' });
  assert.equal(screen(buffer, shown), 5);
  assert.equal(shown.length, MAX_LOG);
  buffer.cut(1);
  assert.equal(screen(buffer, shown), 0);
  assert.equal(shown.length, 1);
});
