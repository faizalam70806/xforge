// What other pages show for a link to this one.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const base = /base: '([^']+)'/.exec(readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8'))![1];
const tags = new Map([...html.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)"/g)].map(([, name, content]) => [name, content]));

test('a link to the page has a title, a text and a picture', () => {
  assert.equal(tags.get('og:title'), /<title>([^<]+)</.exec(html)![1]);
  assert.equal(tags.get('og:description'), tags.get('description'));
  assert.equal(tags.get('twitter:card'), 'summary_large_image');
  assert.ok(tags.get('og:image:alt'));
  const page = tags.get('og:url')!;
  assert.ok(page.startsWith('https://') && page.endsWith(base), page);
  assert.equal(tags.get('og:image'), `${page}preview.png`);
});

test('the picture is there and has the size that the page names', () => {
  const png = readFileSync(new URL('../public/preview.png', import.meta.url));
  assert.equal(png.toString('latin1', 1, 4), 'PNG');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
  assert.deepEqual([tags.get('og:image:width'), tags.get('og:image:height')], ['1200', '630']);
  // LinkedIn takes up to 5 MB, but a small one shows sooner.
  assert.ok(png.length < 300_000);
});
