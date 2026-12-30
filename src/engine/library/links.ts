// What UserConnection and NumberSeq need from the engine. The classes themselves are in system/numbers.ts.

import { changeLink, closeLink, openLink } from '../data/store.ts';
import { compareValues } from '../data/query.ts';
import { unsupported, type Obj, type Value } from '../runtime.ts';
import { BOOLEAN, INT, INT64, STR, type Type } from '../types.ts';
import { params, type Builtin } from './builtin.ts';
import { VOID } from './objects.ts';

const OBJECT: Type = { k: 'class', name: 'Object' };
const tool = (name: string, list: Builtin['params'], returns: Builtin['returns'], help: string, run: Builtin['run']): Builtin => ({ name, cls: 'PlaygroundTools', params: list, returns, help, run });

/** Do two objects of a class have the same values in their variables? */
function sameValues(a: Value, b: Value): boolean {
  const [x, y] = [a as Obj, b as Obj];
  if (x.cls !== y.cls) return false;
  return x.f.every((v, i) => {
    const w = y.f[i];
    if (typeof v !== 'object' || v === null || typeof w !== 'object' || w === null) return v === w;
    if ('m' in v) return 'm' in w && compareValues('real', v, w) === 0;
    if ('t' in v) return 't' in w && v.t === w.t && v.v === w.v;
    return unsupported('an attribute for SysExtensionAppClassFactory with an object or a container in it');
  });
}

export const LINKS: Builtin[] = [
  tool('sameValues', params(['_left', OBJECT], ['_right', OBJECT]), BOOLEAN, 'Compares the variables of two attributes.', ([a, b]) => sameValues(a, b)),
  tool('linkOpen', [], STR, 'Opens a connection beside the main one.', (_, { state }) => openLink(state.data)),
  tool('linkChange', params(['_link', STR], ['_op', STR]), VOID, 'Begins or ends the transaction of a connection.', ([link, op], { state }) => (changeLink(state.data, link as string, op as 'begin'), null)),
  tool('linkLevel', params(['_link', STR]), INT, 'The ttsLevel of a connection.', ([link], { state }) => (state.data.links[link as string] ?? unsupported('a UserConnection after its finalize')).tts),
  tool('linkClose', params(['_link', STR]), VOID, 'Closes a connection.', ([link], { state }) => (closeLink(state.data, link as string), null)),
  tool('transaction', [], INT64, 'The number of the open transaction, or 0.', (_, { state }) => (state.tts > 0 ? BigInt(state.data.transaction) : 0n)),
];
