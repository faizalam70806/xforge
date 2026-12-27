import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** Fonts for other alphabets come when a text needs them. */
const RARE = /-(latin-ext|cyrillic|cyrillic-ext|greek|greek-ext|vietnamese)-/;
/** Only other pages show it, for a link to this one. */
const PREVIEW = 'preview.png';
/** Only the editor for computers uses these. */
const DESKTOP = /^assets\/(monaco-editor|editor\.worker|codicon)-/;

/** Writes the service worker for the files of a build. */
export function serviceWorker(files: Map<string, string | Uint8Array>): string {
  const hash = createHash('sha256');
  for (const [name, content] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) hash.update(`${name}\0`).update(content).update('\0');
  const html = files.get('index.html');
  if (html === undefined) throw new Error('The build has no index.html');
  const wanted = [...files.keys()].filter((f) => f !== 'index.html' && f !== PREVIEW && !RARE.test(f) && !f.endsWith('.map')).sort();
  const list = {
    version: hash.digest('hex').slice(0, 12),
    // The page itself is in here, so that it always belongs to the list of files.
    html: typeof html === 'string' ? html : new TextDecoder().decode(html),
    core: wanted.filter((f) => !DESKTOP.test(f)),
    desktop: wanted.filter((f) => DESKTOP.test(f)),
  };
  if (!list.desktop.some((f) => f.startsWith('assets/monaco-editor-'))) throw new Error('The files of the editor have other names now. Change them in src/offline');
  const source = readFileSync(new URL('./service-worker.js', import.meta.url), 'utf8');
  return source.replace('/* FILES */ null', () => JSON.stringify(list));
}
