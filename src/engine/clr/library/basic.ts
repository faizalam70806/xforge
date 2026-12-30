// Object, Type, Enum, Boolean, Guid and the interfaces that all others need.
// Source of the members and their texts: the .NET API reference, learn.microsoft.com/en-us/dotnet/api.

import { newGuid, unsupported } from '../../runtime.ts';
import { clrType, define, defineEnum, isKnownType, isStruct, splitType, typeParameters, type Clr } from '../types.ts';
import { clrCompare, clrEquals, fail, fullNameOf, missing, shortNameOf, typeOfValue, type TypeData } from '../values.ts';
import { arrayOf, bytes, enumText, guidText, show, texts } from './shared.ts';

const typeObject = (data: TypeData): Clr => ({ c: 'System.Type', v: data });

define('System.Object', {
  help: 'Any value of .NET. Each value fits into it, also one of X++.',
  members: {
    'new()': () => ({ c: 'System.Object', v: {} }),
    'string ToString()': ([o]: Clr[], context) => (o.c.startsWith('$') ? show(o, context) : fullNameOf(o.c, false)),
    'bool Equals(object obj)': ([a, b]) => clrEquals(a, b),
    'int GetHashCode()': null,
    'Type GetType()': ([o], { program }) => typeObject(typeOfValue(o, program)),
    'static bool Equals(object objA, object objB)': ([a, b]) => clrEquals(a, b),
    'static bool ReferenceEquals(object objA, object objB)': ([a, b]) => a === b && (a === null || !isStruct(a.c)),
  },
});
define('System.ValueType', { help: 'What all structs of .NET come from.' });
define('System.IDisposable', { kind: 'interface', help: 'Something that has to be closed. A using statement does it.', members: { 'void Dispose()': null } });
define('System.IComparable', { kind: 'interface', help: 'Values with an order.', members: { 'int CompareTo(object obj)': ([a, b]) => clrCompare(a, b) } });
define('System.ICloneable', { kind: 'interface', help: 'Something that can make a copy of itself.', members: { 'object Clone()': null } });
define('System.IFormatProvider', { kind: 'interface', help: 'The rules of a language for texts of numbers and dates.' });
define('System.DBNull', { help: 'An empty value of a database.', members: { 'static readonly DBNull Value': () => ({ c: 'System.DBNull', v: {} }), 'string ToString()': () => '' } });

// ---- types

const known = (t: Clr): string => ('name' in t.v ? t.v.name : unsupported('this about the .NET type of an X++ value'));

define('System.Type', {
  help: 'Tells about a type.',
  members: {
    'string Name { get; }': ([t]) => ('name' in t.v ? shortNameOf(t.v.name) : t.v.xpp),
    'string FullName { get; }': ([t]) => ('name' in t.v ? fullNameOf(t.v.name) : t.v.space ? `${t.v.space}.${t.v.xpp}` : unsupported('the full name of the .NET type of an X++ value')),
    'string Namespace { get; }': ([t]) => {
      const { name } = splitType(known(t));
      return name.slice(0, name.lastIndexOf('.', clrType(known(t))?.isNested ? name.lastIndexOf('.') - 1 : undefined));
    },
    'Type BaseType { get; }': ([t]) => {
      const type = clrType(known(t))!;
      return type.base ? typeObject({ name: type.base }) : null;
    },
    'bool IsEnum { get; }': ([t]) => clrType(known(t))!.kind === 'enum',
    'bool IsArray { get; }': ([t]) => clrType(known(t))!.element !== undefined,
    'Type GetElementType()': ([t]) => {
      const { element } = clrType(known(t))!;
      return element === undefined ? null : typeObject({ name: element });
    },
    'bool IsValueType { get; }': ([t]) => isStruct(known(t)),
    'bool IsInterface { get; }': ([t]) => clrType(known(t))!.kind === 'interface',
    'bool IsClass { get; }': ([t]) => !isStruct(known(t)) && clrType(known(t))!.kind !== 'interface',
    'bool IsGenericType { get; }': ([t]) => clrType(known(t))!.args.length > 0,
    'string ToString()': ([t]) => (clrType(known(t))!.kind === 'interface' && !splitType(known(t)).ranks.length ? unsupported('ToString of this type') : fullNameOf(known(t), false)),
    'static Type GetType(string typeName)': ([name]) => {
      if (name === null) missing('typeName');
      return isKnownType(name) && !typeParameters(name).length && !clrType(name)!.isNested ? typeObject({ name }) : unsupported(`System.Type::GetType("${name}")`);
    },
    'Assembly Assembly { get; }': null,
    'string AssemblyQualifiedName { get; }': null,
    'MethodInfo GetMethod(string name)': null,
    'PropertyInfo GetProperty(string name)': null,
    'PropertyInfo[] GetProperties()': null,
  },
});

// ---- enums

const parseEnum = (type: Clr, value: string | null, ignoreCase: boolean): Clr => {
  const name = known(type);
  const { elements } = clrType(name)!;
  if (!elements) return fail('ArgumentException', 'Type provided must be an Enum.', 'enumType');
  if (value === null) missing('value');
  const words = value!.split(',').map((w) => w.trim());
  if (value!.trim() === '') return fail('ArgumentException', 'Must specify valid information for parsing in the string.');
  let number = 0;
  for (const word of words) {
    const element = Object.keys(elements).find((e) => e === word || (ignoreCase && e.toLowerCase() === word.toLowerCase()));
    if (element === undefined && !/^[-+]?\d+$/.test(word)) return fail('ArgumentException', `Requested value '${value}' was not found.`);
    number |= element === undefined ? Number(word) : elements[element];
  }
  return { c: name, v: number };
};

define('System.Enum', {
  base: 'System.ValueType', interfaces: ['System.IComparable'], help: 'What all enums of .NET come from.',
  members: {
    'string ToString()': ([o]: Clr[]) => enumText(o.c, o.v),
    'string ToString(string format)': ([o, format], context) => show(o, context, format),
    'bool HasFlag(Enum flag)': ([a, b]: Clr[]) => (a.v & b.v) === b.v,
    'static object Parse(Type enumType, string value)': ([type, value]) => parseEnum(type, value, false),
    'static object Parse(Type enumType, string value, bool ignoreCase)': ([type, value, ignoreCase]) => parseEnum(type, value, ignoreCase),
    'static string GetName(Type enumType, object value)': ([type, value]) => Object.entries(clrType(known(type))!.elements!).find(([, n]) => n === Number(value.v))?.[0] ?? null,
    'static string[] GetNames(Type enumType)': ([type]) => texts(Object.entries(clrType(known(type))!.elements!).sort((a, b) => a[1] - b[1]).map(([name]) => name)),
    'static bool IsDefined(Type enumType, object value)': ([type, value]) => Object.entries(clrType(known(type))!.elements!).some(([name, n]) => (value.c === 'System.String' ? name === value.v : n === Number(value.v))),
    'static Array GetValues(Type enumType)': ([type]) => arrayOf(known(type), Object.values(clrType(known(type))!.elements!).sort((a, b) => a - b).map((v) => ({ c: known(type), v }))),
  },
});
defineEnum('System.StringComparison', { CurrentCulture: 0, CurrentCultureIgnoreCase: 1, InvariantCulture: 2, InvariantCultureIgnoreCase: 3, Ordinal: 4, OrdinalIgnoreCase: 5 }, 'How two texts are compared. OrdinalIgnoreCase takes a and A as the same.');
defineEnum('System.StringSplitOptions', { None: 0, RemoveEmptyEntries: 1 }, 'What Split does with empty parts.', { isFlags: true });
defineEnum('System.MidpointRounding', { ToEven: 0, AwayFromZero: 1 }, 'Where a number goes that lies in the middle of two others.');
defineEnum('System.Reflection.BindingFlags', { Default: 0, IgnoreCase: 1, DeclaredOnly: 2, Instance: 4, Static: 8, Public: 16, NonPublic: 32, FlattenHierarchy: 64, InvokeMethod: 256, CreateInstance: 512, GetField: 1024, SetField: 2048, GetProperty: 4096, SetProperty: 8192 }, 'Which members a search in a type finds.', { isFlags: true });

// ---- Boolean and Guid

const readBool = (text: string): boolean | undefined => ({ true: true, false: false })[text.replace(/\0+$/, '').trim().toLowerCase()];

define('System.Boolean', {
  kind: 'struct', zero: false, interfaces: ['System.IComparable'], help: 'true or false. The same as boolean in X++.',
  members: {
    'string ToString()': ([v]) => (v ? 'True' : 'False'),
    'bool Equals(bool obj)': ([a, b]) => a === b,
    'int CompareTo(bool value)': ([a, b]) => Number(a) - Number(b),
    'static bool Parse(string value)': ([text]) => (text === null ? missing('value') : (readBool(text) ?? fail('FormatException', 'String was not recognized as a valid Boolean.'))),
    'static bool TryParse(string value, out bool result)': (given) => {
      const value = given[0] === null ? undefined : readBool(given[0]);
      given[1] = value ?? false;
      return value !== undefined;
    },
    'static readonly string TrueString': () => 'True',
    'static readonly string FalseString': () => 'False',
  },
});

const readGuid = (text: string): string | undefined => {
  const t = text.trim();
  const m = /^(?:([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})|[{(]?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})[)}]?)$/i.exec(t);
  if (!m || (t[0] === '{') !== t.endsWith('}') || (t[0] === '(') !== t.endsWith(')')) return undefined;
  return (m[6] ?? m.slice(1, 6).join('-')).toLowerCase();
};
const GUID_FORM = 'Guid should contain 32 digits with 4 dashes (xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx).';

define('System.Guid', {
  kind: 'struct', zero: '00000000-0000-0000-0000-000000000000', help: 'A number that no other computer makes a second time. The same as guid in X++.',
  members: {
    'new(string g)': ([text]) => (text === null ? missing('g') : (readGuid(text) ?? fail('FormatException', GUID_FORM))),
    'static readonly Guid Empty': () => '00000000-0000-0000-0000-000000000000',
    'static Guid NewGuid()': newGuid,
    'static Guid Parse(string input)': ([text]) => (text === null ? missing('input') : (readGuid(text) ?? fail('FormatException', GUID_FORM))),
    'static bool TryParse(string input, out Guid result)': (given) => {
      const value = given[0] === null ? undefined : readGuid(given[0]);
      given[1] = value ?? '00000000-0000-0000-0000-000000000000';
      return value !== undefined;
    },
    'string ToString()': ([v]) => v,
    'string ToString(string format)': ([v, format]) => guidText(v, format ?? ''),
    'bool Equals(Guid g)': ([a, b]) => a === b,
    'byte[] ToByteArray()': ([v]) => {
      const list = (v as string).replaceAll('-', '').match(/../g)!.map((h) => parseInt(h, 16));
      return bytes([...list.slice(0, 4).reverse(), ...list.slice(4, 6).reverse(), ...list.slice(6, 8).reverse(), ...list.slice(8)]);
    },
  },
});

export { known, typeObject };
