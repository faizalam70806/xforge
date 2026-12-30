// What FormJsonSerializer (src/engine/system/json.ts) needs: reading JSON, texts in quotes, and the data members of a class.

import { FIRST_CLASS } from '../ids.ts';
import { RunError, unsupported, type Value } from '../runtime.ts';
import { CONTAINER, INT, STR } from '../types.ts';
import { params, type Builtin } from './builtin.ts';

const tool = (name: string, list: Builtin['params'], returns: Builtin['returns'], help: string, run: Builtin['run']): Builtin => ({ name, cls: 'PlaygroundTools', params: list, returns, help, run });

/** The .NET serializers write these characters in different ways, and no source shows which way this one takes. */
const UNCLEAR = /[<>&'\u007f-\u009f\u2028\u2029]|[^\P{Cc}\n\r\t]/u;

function quoted(text: string): string {
  const found = UNCLEAR.exec(text);
  if (found) unsupported(`FormJsonSerializer for a text with the character ${/\p{Cc}/u.test(found[0]) ? `number ${found[0].codePointAt(0)}` : found[0]}`);
  return JSON.stringify(text);
}

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const TEXT = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;

/** A value of JSON as a container: its kind (o, a, s, n, b, z) and what is in it. A number stays the text that it was, so that no digit gets lost. */
export function readJson(text: string): Value {
  let at = 0;
  const skip = (): void => {
    while (' \t\r\n'.includes(text[at] ?? '-')) at++;
  };
  const wrong = (): never => {
    throw new RunError(`This text is no JSON: ${at < text.length ? `"${text[at]}" at position ${at + 1} does not belong there` : 'it ends too early'}.`);
  };
  const take = (pattern: RegExp): string | undefined => {
    pattern.lastIndex = at;
    const found = pattern.exec(text)?.[0];
    if (found !== undefined) at += found.length;
    return found;
  };
  const eat = (sign: string): boolean => {
    skip();
    if (text[at] !== sign) return false;
    at++;
    return true;
  };
  const value = (depth: number): Value => {
    if (depth > 100) unsupported('JSON with more than 100 levels');
    if (eat('{')) {
      const items: Value[] = ['o'];
      if (eat('}')) return { items };
      do {
        skip();
        const name = JSON.parse(take(TEXT) ?? wrong()) as string;
        if (!eat(':')) wrong();
        for (let i = 1; i < items.length; i += 2) if (items[i] === name) unsupported(`JSON with two values for ${name}`);
        items.push(name, value(depth + 1));
      } while (eat(','));
      return eat('}') ? { items } : wrong();
    }
    if (eat('[')) {
      const items: Value[] = ['a'];
      if (eat(']')) return { items };
      do items.push(value(depth + 1));
      while (eat(','));
      return eat(']') ? { items } : wrong();
    }
    skip();
    const string = take(TEXT);
    if (string !== undefined) return { items: ['s', JSON.parse(string) as string] };
    const number = take(NUMBER);
    if (number !== undefined) return { items: ['n', number] };
    const word = take(/true|false|null/y) ?? wrong();
    return { items: word === 'null' ? ['z'] : ['b', word === 'true' ? 1 : 0] };
  };
  const all = value(0);
  skip();
  return at < text.length ? wrong() : all;
}

export const JSON_TOOLS: Builtin[] = [
  tool('jsonRead', params(['_text', STR]), CONTAINER, 'Reads JSON into containers.', ([text]) => readJson(text as string)),
  tool('jsonText', params(['_text', STR]), STR, 'Puts a text into quotes for JSON.', ([text]) => quoted(text as string)),
  tool('jsonMembers', params(['_classId', INT]), CONTAINER, 'The data members of a class by their names: method, name, type, type and class of the elements.', ([id], { program }) => {
    const cls = program.classes[(id as number) - FIRST_CLASS] ?? unsupported('FormJsonSerializer for a class of the system');
    if (!cls.about.isContract) unsupported(`FormJsonSerializer for ${cls.name}, which has no [DataContract]`);
    const list = cls.about.json.map((m) => ({ ...m, name: m.name ?? unsupported(`FormJsonSerializer for [DataMember] without a name, such as at ${cls.name}.${m.method}`) }));
    const sorted = [...list].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const [exact, loose] = [sorted, [...list].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))].map((all) => all.map((m) => m.name));
    sorted.forEach((m, i) => {
      if (m.name === sorted[i + 1]?.name) unsupported(`two data members with the name ${m.name}`);
    });
    if (exact.join('\n') !== loose.join('\n')) unsupported(`FormJsonSerializer for ${cls.name}: no source shows how it orders names such as ${exact.find((n, i) => n !== loose[i])} and ${loose.find((n, i) => n !== exact[i])}`);
    return { items: sorted.map((m) => ({ items: [m.method, m.name, m.type, m.of ?? '', m.cls ?? ''] })) };
  }),
];
