import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { serviceWorker } from '../src/offline/build.ts';

const ORIGIN = 'https://example.test';
const BASE = '/xforge/';

/** As much of a browser as the service worker needs. */
class Browser {
  readonly store = new Map<string, Map<string, string>>();
  server = new Map<string, string>();
  isOnline = true;
  tabs = 1;
  loaded: string[] = [];

  async fetch(target: string | { url: string }): Promise<Response> {
    const path = new URL(typeof target === 'string' ? target : target.url, ORIGIN).pathname;
    if (!this.isOnline) throw new TypeError('Failed to fetch');
    this.loaded.push(path.slice(BASE.length));
    const text = this.server.get(path.slice(BASE.length));
    return new Response(text ?? 'not found', { status: text === undefined ? 404 : 200 });
  }

  start(code: string, waiting?: Worker): Worker {
    return new Worker(this, code, waiting);
  }
}

class Worker {
  readonly on = new Map<string, (event: unknown) => void>();
  readonly got: unknown[] = [];
  isActive = false;

  constructor(browser: Browser, code: string, waiting?: Worker) {
    const { store } = browser;
    const cache = (name: string): object => {
      const files = store.get(name) ?? store.set(name, new Map()).get(name)!;
      return {
        match: async (path: string) => (files.has(path) ? new Response(files.get(path)) : undefined),
        put: async (path: string, response: Response) => void files.set(path, await response.text()),
        keys: async () => [...files.keys()].map((path) => ({ url: ORIGIN + path })),
      };
    };
    const self = {
      registration: { get waiting() { return waiting && !waiting.isActive ? { postMessage: (m: unknown) => waiting.got.push(m) } : undefined; } },
      clients: { claim: async () => undefined, matchAll: async () => Array(browser.tabs).fill({}) },
      skipWaiting: async () => void (this.isActive = true),
      addEventListener: (name: string, run: (event: unknown) => void) => this.on.set(name, run),
    };
    const caches = {
      keys: async () => [...store.keys()], open: async (name: string) => cache(name), delete: async (name: string) => store.delete(name),
      match: async (path: string) => {
        for (const files of store.values()) if (files.has(path)) return new Response(files.get(path));
        return undefined;
      },
    };
    runInContext(code, createContext({ self, caches, URL, Response, fetch: (t: string) => browser.fetch(t), location: new URL(`${ORIGIN}${BASE}sw.js`) }));
  }

  async send(name: string, event: object = {}): Promise<void> {
    let work: unknown;
    this.on.get(name)!({ ...event, waitUntil: (p: unknown) => (work = p) });
    await work;
  }

  /** What the page gets, or nothing when the browser asks the server itself. */
  async get(path: string, more: object = {}): Promise<string | undefined> {
    let answer: Promise<Response> | undefined;
    const url = new URL(path, `${ORIGIN}${BASE}`).href;
    this.on.get('fetch')!({ request: { url, method: 'GET', mode: 'cors', ...more }, respondWith: (p: Promise<Response>) => (answer = p) });
    return answer && (await answer).text();
  }
}

const files = (n: number): Map<string, string> => new Map([
  ['index.html', `page ${n}`], [`assets/index-${n}.js`, `app ${n}`], ['assets/engine.worker-A.js', 'engine'], [`assets/monaco-editor-${n}.js`, `editor ${n}`],
  ['assets/inter-greek-wght-normal-A.woff2', 'greek'], ['icon.svg', `icon ${n}`], ['preview.png', 'picture'],
]);

test('after the first visit, the page opens without internet', async () => {
  const browser = new Browser();
  browser.server = files(1);
  const worker = browser.start(serviceWorker(files(1)));
  await worker.send('install');
  await worker.send('activate');
  assert.deepEqual(browser.loaded.sort(), ['assets/engine.worker-A.js', 'assets/index-1.js', 'icon.svg']);
  await worker.send('message', { data: 'desktop' });
  assert.equal(await worker.get('assets/inter-greek-wght-normal-A.woff2'), 'greek');
  browser.isOnline = false;
  assert.equal(await worker.get('./#program=1.x', { mode: 'navigate' }), 'page 1');
  assert.equal(await worker.get('index.html?a=1', { mode: 'navigate' }), 'page 1');
  assert.deepEqual(await Promise.all(['assets/index-1.js', 'assets/monaco-editor-1.js', 'assets/inter-greek-wght-normal-A.woff2', 'icon.svg'].map((f) => worker.get(f))), ['app 1', 'editor 1', 'greek', 'icon 1']);
  await assert.rejects(worker.get('assets/unknown.js'), /Failed to fetch/);
});

test('it leaves everything else to the browser', async () => {
  const browser = new Browser();
  const worker = browser.start(serviceWorker(files(1)));
  for (const [path, more] of [['https://other.test/xforge/a.js', {}], ['/another-page/', {}], ['icon.svg', { method: 'POST' }], ['other.html', { mode: 'navigate' }]] as const) assert.equal(await worker.get(path, more), undefined, path);
});

test('a new version waits, takes over whole, and keeps the one before for other tabs', async () => {
  const browser = new Browser();
  browser.server = files(1);
  const first = browser.start(serviceWorker(files(1)));
  await first.send('install');
  await first.send('message', { data: 'desktop' });
  browser.server = files(2);
  browser.loaded = [];
  const second = browser.start(serviceWorker(files(2)));
  await second.send('install');
  // The engine is the same in both, and the editor comes along because it was there before.
  assert.deepEqual(browser.loaded.sort(), ['assets/index-2.js', 'assets/monaco-editor-2.js', 'icon.svg']);
  const old = browser.start(serviceWorker(files(1)), second);
  browser.tabs = 2;
  assert.equal(await old.get('', { mode: 'navigate' }), 'page 1');
  assert.deepEqual(second.got, []);
  browser.tabs = 1;
  assert.equal(await old.get('', { mode: 'navigate' }), 'page 1');
  assert.deepEqual(second.got, ['use']);
  await second.send('message', { data: 'use' });
  await second.send('activate');
  browser.isOnline = false;
  assert.deepEqual([second.isActive, await second.get('', { mode: 'navigate' }), await second.get('assets/index-2.js'), await second.get('icon.svg'), await second.get('assets/index-1.js')], [true, 'page 2', 'app 2', 'icon 2', 'app 1']);
  browser.isOnline = true;
  browser.server = files(3);
  const third = browser.start(serviceWorker(files(3)));
  await third.send('install');
  await third.send('activate');
  assert.equal(browser.store.size, 2);
  await assert.rejects(async () => assert.equal(await third.get('assets/index-1.js'), 'app 1'));
});

test('a version with a missing file is never used', async () => {
  const browser = new Browser();
  browser.server = files(1);
  browser.server.delete('assets/index-1.js');
  await assert.rejects(browser.start(serviceWorker(files(1))).send('install'), /assets\/index-1\.js: 404/);
});

test('the version depends on every file, and the build notices new names', () => {
  const version = (all: Map<string, string>): string => /"version":"(\w+)"/.exec(serviceWorker(all))![1];
  assert.equal(version(files(1)), version(new Map([...files(1)].reverse())));
  assert.notEqual(version(files(1)), version(files(1).set('icon.svg', 'other')));
  const renamed = files(1);
  renamed.delete('assets/monaco-editor-1.js');
  assert.throws(() => serviceWorker(renamed), /other names/);
});

test('the manifest names files that are there', () => {
  const folder = new URL('../public/', import.meta.url);
  const { icons, start_url: start, scope } = JSON.parse(readFileSync(new URL('manifest.webmanifest', folder), 'utf8')) as { icons: { src: string }[]; start_url: string; scope: string };
  const there = readdirSync(folder);
  assert.deepEqual([start, scope, icons.filter(({ src }) => !there.includes(src))], ['./', './', []]);
});
