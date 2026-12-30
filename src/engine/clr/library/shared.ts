// What the definitions of the .NET types have in common.

import type { Context } from '../../runtime.ts';
import { checkList, enumInfo, unsupported } from '../../runtime.ts';
import { BadFormat, formatDate, formatNumber, formatSpan, type Culture } from '../format.ts';
import { clrType, isNumberType, type Clr, type Data } from '../types.ts';
import { clrText, fail, missing, type DateData } from '../values.ts';

/** The languages of a program: that of the thread and that of a CultureInfo that a call names. */
export const cultureOf = (context: Context, provider?: Clr | null): Culture => (provider === undefined || provider === null ? ((context.state.net.culture ?? 'en-US') as Culture) : provider.c === 'System.Globalization.CultureInfo' ? provider.v.name : unsupported(`${provider.c} as the language of a text`));

/** The name of the value of a .NET enum: one name, several for flags, or the number (Enum.ToString). */
export function enumText(type: string, value: number): string {
  const { elements, isFlags } = clrType(type)!;
  const list = Object.entries(elements!);
  const exact = list.find(([, n]) => n === value);
  if (exact) return exact[0];
  if (!isFlags || value === 0) return String(value);
  const names: string[] = [];
  let rest = value;
  for (const [name, n] of list.filter(([, n]) => n !== 0).sort((a, b) => b[1] - a[1])) {
    if ((rest & n) !== n) continue;
    names.unshift(name);
    rest &= ~n;
  }
  return rest === 0 ? names.join(', ') : String(value);
}

/** The text of any value, as String.Format and Append(object) write it. */
export function show(v: Clr | null, context: Context, format: string | null = null, culture: Culture = cultureOf(context)): string {
  if (v === null) return '';
  try {
    if (isNumberType(v.c)) return formatNumber(v.v, v.c, format, culture);
    switch (v.c) {
      case 'System.String':
        return v.v as string;
      case 'System.DateTime':
        return formatDate((v.v as DateData).t, (v.v as DateData).k, format, culture);
      case 'System.TimeSpan':
        return formatSpan(v.v.t, format);
      case '$enum':
        if (format && !/^[gGfF]$/.test(format)) return /^[dD]$/.test(format) ? String(v.v) : unsupported(`the format ${format} for an enum`);
        return enumInfo(context.program, v.e!).elements.find((e) => e.value === v.v)?.name ?? String(v.v);
      case '$date':
      case '$utcdatetime':
        return unsupported(`the .NET text of ${v.c === '$date' ? 'a date' : 'an utcdatetime'}. Use date2Str or DateTimeUtil::toStr`);
      case '$object':
        return unsupported('the .NET text of an object of X++');
      case '$walk':
      case '$walkEntries':
        return unsupported('the .NET text of an enumerator');
    }
    const type = clrType(v.c)!;
    if (type.kind === 'enum' && format) return /^[gGfF]$/.test(format) ? enumText(v.c, v.v) : /^[dD]$/.test(format) ? String(v.v) : unsupported(`the format ${format} for an enum`);
    if (v.c === 'System.Guid' && format) return guidText(v.v, format);
  } catch (e) {
    if (e instanceof BadFormat) fail('FormatException', e.message);
    throw e;
  }
  return clrText(v, context);
}

export function guidText(v: string, format: string): string {
  switch (format.toUpperCase()) {
    case '':
    case 'D': return v;
    case 'N': return v.replaceAll('-', '');
    case 'B': return `{${v}}`;
    case 'P': return `(${v})`;
    default: return fail('FormatException', 'Format String can be only "D", "d", "N", "n", "P", "p", "B", "b", "X" or "x".');
  }
}

/** String.Format: {0}, {0,10}, {0:N2} and {{ }}. */
export function formatText(format: string | null, values: (Clr | null)[], context: Context, culture = cultureOf(context)): string {
  if (format === null) missing('format');
  const wrong = (): never => fail('FormatException', 'Input string was not in a correct format.');
  let out = '';
  for (let i = 0; i < format!.length; i++) {
    const c = format![i];
    if (c === '}') {
      if (format![i + 1] !== '}') wrong();
      out += '}';
      i++;
      continue;
    }
    if (c !== '{') {
      out += c;
      continue;
    }
    if (format![i + 1] === '{') {
      out += '{';
      i++;
      continue;
    }
    const match = /^\{(\d+) *(?:, *(-?\d+) *)?(?::((?:[^{}]|\{\{|\}\})*))?\}/.exec(format!.slice(i));
    if (!match) return wrong();
    const [all, index, width, how] = match;
    if (Number(index) >= values.length) fail('FormatException', 'Index (zero based) must be greater than or equal to zero and less than the size of the argument list.');
    const text = show(values[Number(index)], context, how?.replaceAll('{{', '{').replaceAll('}}', '}') || null, culture);
    const size = Number(width ?? 0);
    out += size < 0 ? text.padEnd(-size) : text.padStart(size);
    i += all.length - 1;
  }
  return out;
}

export const present = <T>(v: T | null, param: string): T => (v === null ? missing(param) : v);
export const ofRange = (param: string, message = 'Specified argument was out of the range of valid values.'): never => fail('ArgumentOutOfRangeException', message, param);
export const badIndex = (): never => ofRange('index', 'Index was out of range. Must be non-negative and less than the size of the collection.');

/** An array of .NET with one position. */
export const arrayOf = (element: string, items: (Clr | null)[]): Clr => (checkList(items.length, 'array'), { c: `${element}[]`, v: { items, sizes: [items.length] } });
export const texts = (items: (string | null)[]): Clr => arrayOf('System.String', items.map((v) => (v === null ? null : { c: 'System.String', v })));
/** The texts, numbers and so on in an array. */
export const itemsOf = (array: Clr): Data[] => (array.v.items as (Clr | null)[]).map((x) => (x === null ? null : x.v));
export const bytesOf = (array: Clr): number[] => itemsOf(array) as number[];
/** Nothing changes a value, so all arrays can have the same bytes. */
const BYTES = Array.from({ length: 256 }, (_, v): Clr => ({ c: 'System.Byte', v }));
export const bytes = (list: ArrayLike<number>): Clr => (checkList(list.length, 'array'), arrayOf('System.Byte', Array.from(list, (v) => BYTES[v])));
