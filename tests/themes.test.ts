// Every theme has all colours, and every text in it can be read.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CODE_COLOURS } from '../src/ui/code-colours.ts';

const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');

/** The variables of a theme. The white one is the base of all. */
function colours(theme: string): Record<string, string> {
  const start = css.indexOf(theme === 'light' ? ':root {' : `:root[data-theme='${theme}'] {`);
  assert.ok(start >= 0, theme);
  return Object.fromEntries([...css.slice(start, css.indexOf('\n}', start)).matchAll(/--([a-z-]+): ([^;]+);/g)].map(([, name, value]) => [name, value]));
}

/** From 1, the same colour, to 21, black on white. */
function contrast(a: string, b: string): number {
  const light = (hex: string): number => {
    const [red, green, blue] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [high, low] = [light(a), light(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

for (const [theme, code] of Object.entries(CODE_COLOURS)) {
  test(`the ${theme} theme has all colours, and its texts can be read`, () => {
    const c = colours(theme);
    if (theme !== 'light') assert.deepEqual(Object.keys(c), Object.keys(colours('dark')));
    const weak: string[] = [];
    const check = (text: string, ground: string, name: string): void => {
      const value = contrast(text, ground);
      if (value < 4.5) weak.push(`${name}: ${value.toFixed(2)}`);
    };
    for (const text of ['ink', 'muted', 'accent', 'info', 'fresh', 'enum', 'error', 'warning']) {
      for (const ground of ['body', 'well', 'sheet', 'tray']) check(c[text], c[ground], `${text} on ${ground}`);
    }
    for (const ground of ['chosen', 'cap', 'taken', 'given']) check(c.ink, c[ground], `ink on ${ground}`);
    check(c['on-run'], c.run, 'the Run key');
    check(c['on-error'], c.error, 'the Stop key');
    for (const name of ['ink', 'comment', 'keyword', 'type', 'function', 'string', 'number', 'error', 'warning'] as const) {
      check(`#${code[name]}`, `#${code.surface}`, `${name} in the code`);
    }
    assert.deepEqual(weak, []);
    assert.equal(`#${code.surface}`, c.sheet);
    assert.ok(css.includes(`\n[data-choice='${theme}'] {`));
  });
}
