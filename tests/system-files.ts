import { compile } from '../src/engine/engine.ts';
import { ALL_SYSTEM_FILES } from '../src/engine/system/files.ts';

/** Every mistake in the classes of the system that are written in X++. */
export function checkProjectFiles(): string[] {
  // A program that names each of them brings in all of them.
  const text = `class UsesAll { public static void main(Args _args) { ${ALL_SYSTEM_FILES.map((f, i) => `${f.name} v${i};`).join(' ')} } }`;
  const { symbols, diagnostics } = compile([{ id: 'all', name: 'UsesAll', text }]);
  const own = symbols.units.filter((u) => u.id.startsWith('system:'));
  const missing = ALL_SYSTEM_FILES.filter((f) => !own.some((u) => u.id === f.id)).map((f) => `${f.name} is missing`);
  return [...missing, ...diagnostics.map((d) => `${d.file} ${d.line}: ${d.message}`), ...own.flatMap((u) => u.bag.items.map((d) => `${u.name} ${d.start}: ${d.message}`))];
}
