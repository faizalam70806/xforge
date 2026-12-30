// Conversions, containers, arrays and enums.

import { decToFixed } from '../decimal.ts';
import { SYSTEM_ENUM } from '../enums.ts';
import {
  aKind, anyToInt, anyToInt64, anyToReal, anyToText, checkLength, element, EMPTY_CON, EMPTY_GUID, enumInfo, enumLabel, enumNumber, isBox, isClr, join, kindOf, MAX_ELEMENTS, newGuid, parseGuid, RunError, sameElement, stored,
  textToReal, toInt32, unsupported, type Arr, type Box, type Con, type Context, type Kind, type Value,
} from '../runtime.ts';
import { ANYTYPE, CONTAINER, DATE, GUID, INT, INT64, REAL, STR, type Type } from '../types.ts';
import { inParts, params, type Builtin } from './builtin.ts';
import { parseDate } from './dates.ts';
import { cutAt } from './text.ts';

/** So many elements of a container before the page gets its turn. */
const PART = 16_384;

const int = (v: Value): number => v as number;
const items = (v: Value): Value[] => (v as Con).items;
const { Types } = SYSTEM_ENUM;

const TYPE_OF: Record<Kind, number> = {
  null: Types.AnyType, int: Types.Integer, int64: Types.Int64, real: Types.Real, str: Types.String, boolean: Types.Enum, date: Types.Date,
  utcdatetime: Types.UtcDateTime, guid: Types.Guid, enum: Types.Enum, container: Types.Container, object: Types.Class, record: Types.Record,
  // No source tells it. typeOf below stops before it comes here.
  clr: Types.Class,
};

const SEPARATORS = ['', '.', ',', "'", ' '];

/** Each conversion has two names: any2Int and anyToInt. */
function any2(name: string, returns: Type, help: string, run: (v: Value, context: Context) => Value): Builtin[] {
  return [`any2${name}`, `anyTo${name}`].map((title) => ({ name: title, params: params(['object', ANYTYPE]), returns, help, run: ([v], context) => run(v, context) }));
}

function wholeNumber(text: string, type: string, bits: number): bigint {
  const match = /^\s*([+-]?\d+)\s*$/.exec(text);
  if (!match) return /^\s*[+-]?\d/.test(text) ? unsupported(`the text ${text} as an ${type}`) : 0n;
  const value = BigInt(match[1]);
  return BigInt.asIntN(bits, value) === value ? value : unsupported(`the text ${text}, which is too large for an ${type}`);
}

function insideOf(c: Value, start: Value, name: string, more: number): number {
  const at = int(start);
  return at >= 1 && at <= items(c).length + more ? at : unsupported(`${name} at the position ${at} of a container with ${items(c).length} elements`);
}

export const VALUES: Builtin[] = [
  {
    name: 'int2Str',
    params: params(['_int', INT]),
    returns: STR,
    help: 'Turns an int into text.',
    run: ([v]) => String(v),
  },
  {
    name: 'int642Str',
    params: params(['_value', INT64]),
    returns: STR,
    help: 'Turns an int64 into text.',
    run: ([v]) => String(v),
  },
  {
    name: 'uint2Str',
    params: params(['integer', INT]),
    returns: STR,
    help: 'Turns an int into text and reads it as a number without a sign.',
    run: ([v]) => String(int(v) >>> 0),
  },
  {
    name: 'str2Int',
    params: params(['_text', STR]),
    returns: INT,
    help: 'Turns a text into an int.',
    run: ([t]) => toInt32(wholeNumber(t as string, 'int', 32)),
  },
  {
    name: 'str2Int64',
    params: params(['text', STR]),
    returns: INT64,
    help: 'Turns a text into an int64.',
    run: ([t]) => wholeNumber(t as string, 'int64', 64),
  },
  {
    name: 'str2Num',
    params: params(['_text', STR]),
    returns: REAL,
    help: 'Turns a text into a real. It reads up to the first character that does not fit.',
    run: ([t]) => textToReal(t as string),
  },
  {
    name: 'num2Str',
    params: params(
      ['number', REAL], ['character', INT], ['decimals', INT], ['separator1', { k: 'enum', name: 'DecimalSeparator' }],
      ['separator2', { k: 'enum', name: 'ThousandSeparator' }],
    ),
    returns: STR,
    help: 'Turns a real into text: the smallest length, the decimal places, the decimal separator and the thousand separator.',
    run: ([v, width, places, separator1, separator2]) => {
      // The reference: more than 16 places give the two of the regional settings.
      const count = int(places) > 16 ? 2 : int(places);
      if (count < 0) unsupported(`num2Str with ${count} decimal places`);
      const point = SEPARATORS[int(separator1)];
      const group = SEPARATORS[int(separator2)];
      if (point === undefined || (point !== '.' && point !== ',')) unsupported('num2Str with this decimal separator');
      if (group === undefined) unsupported('num2Str with this thousand separator');
      const [whole, decimals] = decToFixed(v as never, count, ',').split('.');
      const result = whole.replaceAll(',', group) + (decimals ? point + decimals : '');
      return result.length < int(width) ? unsupported('num2Str with a length that is larger than the number') : result;
    },
  },
  {
    name: 'num2Str0',
    global: true,
    params: params(['_num', INT], ['_length', INT]),
    returns: STR,
    help: 'Turns an int into text and fills it with zeros: num2Str0(5, 3) is 005.',
    run: ([v, length]) => (int(v) < 0 || int(length) > 1000 ? unsupported('num2Str0 with these values') : String(v).padStart(int(length), '0')),
  },
  {
    name: 'num2Char',
    params: params(['figure', INT]),
    returns: STR,
    help: 'Gives the character with this number.',
    run: ([v]) => (int(v) < 1 || int(v) > 0xffff ? unsupported(`num2Char for ${int(v)}`) : String.fromCharCode(int(v))),
  },
  {
    name: 'char2Num',
    params: params(['text', STR], ['position', INT]),
    returns: INT,
    help: 'Gives the number of the character at a position.',
    run: ([t, p]) => {
      const code = (t as string).charCodeAt(int(p) - 1);
      return Number.isNaN(code) ? unsupported('char2Num outside of the text') : code;
    },
  },
  ...any2('Int', INT, 'Turns any value into an int.', (v, { program }) => anyToInt(v, program)),
  ...any2('Int64', INT64, 'Turns any value into an int64.', (v, { program }) => anyToInt64(v, program)),
  ...any2('Real', REAL, 'Turns any value into a real.', (v, { program }) => anyToReal(v, program)),
  ...any2('Str', STR, 'Turns any value into text.', (v, { program }) => anyToText(v, program)),
  ...any2('Enum', { k: 'enum', name: '' }, 'Turns a number into the value of an enum.', (v, { program }) => anyToInt(v, program)),
  ...any2('Guid', GUID, 'Turns any value into a guid.', (v) => {
    if (v === null) return EMPTY_GUID;
    if (typeof v === 'string') return parseGuid(v);
    return isBox(v) && v.t === 'guid' ? v.v : unsupported('any2Guid for this value');
  }),
  ...any2('Date', DATE, 'Turns a number of days or a text such as 2010 6 17 into a date.', (v) => {
    if (typeof v === 'number') return v;
    if (v === null) return 0;
    if (isBox(v) && v.t === 'date') return v.v;
    // The reference shows one form of a text: year, month, day.
    return typeof v === 'string' && /^\d{4} \d{1,2} \d{1,2}$/.test(v) ? parseDate(v, 321) : unsupported('any2Date for this value');
  }),
  {
    name: 'guid2Str',
    params: params(['_uuid', GUID]),
    returns: STR,
    help: 'Turns a guid into text.',
    run: ([g]) => `{${g}}`,
  },
  { name: 'emptyGuid', global: true, params: [], returns: GUID, help: 'Gives the empty guid.', run: () => EMPTY_GUID },
  {
    name: 'newGuid',
    params: [],
    returns: GUID,
    help: 'Makes a new guid.',
    run: () => newGuid().toUpperCase(),
  },
  {
    name: 'typeOf',
    params: params(['_object', ANYTYPE]),
    returns: { k: 'enum', name: 'Types' },
    help: 'Tells the type of a value.',
    run: ([v]) => (typeof v === 'boolean' || isClr(v) ? unsupported(`typeOf ${aKind(v)}`) : TYPE_OF[kindOf(v)]),
  },
  { name: 'maxInt', global: true, params: [], returns: INT, help: 'Gives the largest int.', run: () => 2147483647 },
  { name: 'intMax', global: true, params: [], returns: INT, help: 'Gives the largest int.', run: () => 2147483647 },
  { name: 'int64Max', global: true, params: [], returns: INT64, help: 'Gives the largest int64.', run: () => 9223372036854775807n },

  {
    name: 'enum2Str',
    params: [{ name: '_enum', type: ANYTYPE, onlyEnum: true }],
    returns: STR,
    help: 'Gives the label of an enum value.',
    run: ([v], { program }) => enumLabel(program, (v as Box).e!, (v as Box).v as number),
  },
  {
    name: 'enum2int',
    global: true,
    params: [{ name: '_enum', type: ANYTYPE, onlyEnum: true }],
    returns: INT,
    help: 'Gives the number of an enum value.',
    run: ([v], { program }) => enumNumber(program, (v as Box).e!, (v as Box).v as number),
  },
  {
    name: 'str2Enum',
    params: [{ name: '_type', type: ANYTYPE, onlyEnum: true }, { name: '_text', type: STR }],
    returns: ([type]) => type,
    help: 'Finds the enum value with this label. The first value says which enum.',
    run: ([v, t], { program }) => find(v, program, 'label', t as string, 'str2Enum'),
  },
  {
    name: 'symbol2Enum',
    global: true,
    params: [{ name: '_type', type: ANYTYPE, onlyEnum: true }, { name: '_symbol', type: STR }],
    returns: INT,
    help: 'Finds the number of an enum value by its name: symbol2Enum(enumNum(NoYes), "Yes")',
    run: ([v, t], { program }) => enumNumber(program, (v as Box).e!, find(v, program, 'name', t as string, 'symbol2Enum')),
  },

  {
    name: 'dimOf',
    params: [{ name: 'object' }],
    returns: INT,
    help: 'Gives the number of elements of an array.',
    run: ([v]) => {
      const array = v as Arr;
      if (array.size) return array.size;
      // An array that grows gets room for 16 elements first (reference and conformance pF33).
      if (array.cleared || array.a.length > 16) unsupported('dimOf for this array without a fixed size');
      return array.a.length ? 16 : 0;
    },
  },

  { name: 'conNull', params: [], returns: CONTAINER, help: 'Gives an empty container.', run: () => EMPTY_CON },
  {
    name: 'conLen',
    params: params(['container', CONTAINER]),
    returns: INT,
    help: 'Counts the elements of a container.',
    run: ([c]) => ((c as Con).packed ? unsupported(`the length of a packed ${(c as Con).packed}, because no source tells what is in it. Compare it with conNull()`) : items(c).length),
  },
  {
    name: 'conPeek',
    params: params(['container', CONTAINER], ['number', INT]),
    returns: ANYTYPE,
    help: 'Gives one element of a container. The first one is 1.',
    // Outside of the container there is an empty value (conformance pF12).
    run: ([c, n]) => element(items(c)[int(n) - 1] ?? null),
  },
  {
    name: 'conFind',
    params: params(['container', CONTAINER], ['element', ANYTYPE]),
    returns: INT,
    help: 'Gives the position of an element in a container, or 0.',
    run: ([c, element], { program }) => items(c).findIndex((v) => sameElement(v, element, program)) + 1,
  },
  {
    name: 'conIns',
    params: params(['container', CONTAINER], ['start', INT], ['element', ANYTYPE]),
    variadic: true,
    elements: true,
    returns: CONTAINER,
    help: 'Puts elements into a container at a position.',
    run: ([c, start, ...elements]) => {
      const at = insideOf(c, start, 'conIns', 1) - 1;
      const added: Con = { items: elements.map(stored) };
      return at === items(c).length ? join(c as Con, added) : join({ items: items(c).slice(0, at).concat(added.items) }, { items: items(c).slice(at) });
    },
  },
  {
    name: 'conPoke',
    params: params(['container', CONTAINER], ['start', INT], ['element', ANYTYPE]),
    variadic: true,
    elements: true,
    returns: CONTAINER,
    help: 'Replaces elements of a container from a position on.',
    run: ([c, start, ...elements]) => {
      const at = insideOf(c, start, 'conPoke', 1 - elements.length) - 1;
      const list = items(c).slice();
      elements.forEach((v, i) => (list[at + i] = stored(v)));
      return { items: list };
    },
  },
  {
    name: 'conDel',
    params: params(['container', CONTAINER], ['start', INT], ['number', INT]),
    returns: CONTAINER,
    help: 'Removes elements from a container: from a position, a number of them.',
    run: ([c, start, n]) => {
      const at = insideOf(c, start, 'conDel', 1 - Math.max(1, int(n))) - 1;
      if (int(n) < 0) unsupported('conDel with a negative number');
      return { items: items(c).slice(0, at).concat(items(c).slice(at + int(n))) };
    },
  },
  inParts({
    name: 'con2Str',
    global: true,
    params: params(['c', CONTAINER], ['sep?', STR]),
    returns: STR,
    help: 'Joins the elements of a container to a text, with a comma between them.',
  }, function* ([c, separator = ','], { program }) {
    const texts: string[] = [];
    let length = 0;
    for (const v of items(c)) {
      const part = anyToText(v, program);
      checkLength((length += part.length + (separator as string).length));
      if (texts.push(part) % PART === 0) yield;
    }
    return texts.join(separator as string);
  }),
  inParts({
    name: 'str2Con',
    global: true,
    params: params(['_value', STR], ['_sep?', STR]),
    returns: CONTAINER,
    help: 'Cuts a text at each comma, or at another separator, and puts the parts into a container.',
  }, function* ([t, separator = ',']) {
    if (t === '' || separator === '') return unsupported('str2Con with an empty text');
    const parts: Value[] = yield* cutAt(t as string, separator as string, MAX_ELEMENTS + 1);
    if (parts.length > MAX_ELEMENTS) throw new RunError('This container is longer than the playground allows (1 million elements).', 'limit');
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i] as string;
      // Whole numbers become ints. No source says what happens to 007, to +5 or to a number with spaces around it.
      if (/^(0|-?[1-9]\d{0,8})$/.test(p)) parts[i] = Number(p);
      else if (/^\s*[+-]?\d+\s*$/.test(p)) unsupported(`str2Con with the number ${p.trim()} in this form`);
      if (i % PART === PART - 1) yield;
    }
    return { items: parts };
  }),
];

function find(v: Value, program: Context['program'], by: 'label' | 'name', text: string, title: string): number {
  const info = enumInfo(program, (v as Box).e!);
  const element = info.elements.find((e) => e[by].toLowerCase() === text.toLowerCase());
  return element?.value ?? unsupported(`${title} with "${text}", which ${info.name} does not have`);
}
