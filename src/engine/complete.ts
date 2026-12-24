// What the editor suggests at a position.

import { BUILTINS, builtinSignature } from './builtins.ts';
import type { Compilation } from './engine.ts';
import type { MethodDecl } from './ast.ts';
import { typeName } from './types.ts';
import { SUPPORTED_KEYWORDS } from './words.ts';

export interface Suggestion {
  label: string;
  kind: 'variable' | 'function' | 'method' | 'class' | 'keyword';
  /** Type or signature. */
  detail: string;
  help?: string;
}

export function methodSignature(method: MethodDecl): string {
  const params = method.params.map((p) => `${p.type.name} ${p.name}${p.init ? ' = ...' : ''}`);
  return `${method.returns.name} ${method.name}(${params.join(', ')})`;
}

export function suggest(compilation: Compilation, file: string, text: string, offset: number): Suggestion[] {
  const { symbols } = compilation;
  const before = text.slice(Math.max(0, offset - 200), offset);

  const member = /(\w+)\s*::\s*\w*$/.exec(before);
  if (member) {
    const cls = symbols.classes.get(member[1].toLowerCase());
    if (!cls) return [];
    // Only the class itself sees its private methods, and one file holds one class.
    const visible = [...cls.methods.values()].filter((m) => cls.file === file || !m.modifiers.some((w) => w === 'private' || w === 'protected'));
    return visible.map((m) => ({ label: m.name, kind: 'method', detail: methodSignature(m) }));
  }
  if (/\.\s*\w*$/.test(before) || /(^|[^\w])\d\w*$/.test(before)) return [];

  const found: Suggestion[] = [];
  const unit = symbols.units.find((u) => u.id === file);
  const names = new Set<string>();
  // The innermost variable comes last, and it wins.
  for (const local of [...(unit?.locals ?? [])].reverse()) {
    const key = local.name.toLowerCase();
    if (local.start <= offset && offset <= local.end && !names.has(key)) {
      names.add(key);
      found.push({ label: local.name, kind: 'variable', detail: typeName(local.type) });
    }
  }
  for (const b of BUILTINS) found.push({ label: b.name, kind: 'function', detail: builtinSignature(b), help: b.help });
  for (const cls of symbols.classes.values()) found.push({ label: cls.name, kind: 'class', detail: 'class' });
  for (const word of SUPPORTED_KEYWORDS) found.push({ label: word, kind: 'keyword', detail: '' });
  return found;
}
