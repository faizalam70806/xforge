// Exceptions, the language and thread of a program, Environment, Stopwatch, System.Drawing, and the classes of X++ around .NET.
// Source: the .NET API reference, learn.microsoft.com/en-us/dotnet/api.

import { unsupported } from '../../runtime.ts';
import { define, defineEnum, type Clr, type Data, type Members } from '../types.ts';
import { clrText, fail, makeException, missing, targetOf, type ExceptionData } from '../values.ts';
import { cultureOf, present } from './shared.ts';

// ---- exceptions: the name, the type above it and the text without a message of its own

const EXCEPTIONS: [name: string, base: string, text?: string][] = [
  ['SystemException', 'Exception', 'System error.'],
  ['ApplicationException', 'Exception', 'Error in the application.'],
  ['ArgumentException', 'SystemException', 'Value does not fall within the expected range.'],
  ['ArgumentNullException', 'ArgumentException', 'Value cannot be null.'],
  ['ArgumentOutOfRangeException', 'ArgumentException', 'Specified argument was out of the range of valid values.'],
  ['ArithmeticException', 'SystemException', 'Overflow or underflow in the arithmetic operation.'],
  ['DivideByZeroException', 'ArithmeticException', 'Attempted to divide by zero.'],
  ['OverflowException', 'ArithmeticException', 'Arithmetic operation resulted in an overflow.'],
  ['FormatException', 'SystemException', 'One of the identified items was in an invalid format.'],
  ['IndexOutOfRangeException', 'SystemException', 'Index was outside the bounds of the array.'],
  ['InvalidCastException', 'SystemException', 'Specified cast is not valid.'],
  ['InvalidOperationException', 'SystemException', 'Operation is not valid due to the current state of the object.'],
  ['ObjectDisposedException', 'InvalidOperationException'],
  ['NotImplementedException', 'SystemException', 'The method or operation is not implemented.'],
  ['NotSupportedException', 'SystemException', 'Specified method is not supported.'],
  ['NullReferenceException', 'SystemException', 'Object reference not set to an instance of an object.'],
  ['RankException', 'SystemException', 'Attempted to operate on an array with the incorrect number of dimensions.'],
  ['TimeoutException', 'SystemException', 'The operation has timed out.'],
  ['UnauthorizedAccessException', 'SystemException', 'Attempted to perform an unauthorized operation.'],
  ['OperationCanceledException', 'SystemException', 'The operation was canceled.'],
  ['Collections.Generic.KeyNotFoundException', 'SystemException', 'The given key was not present in the dictionary.'],
  ['IO.IOException', 'SystemException', 'I/O error occurred.'],
  ['IO.FileNotFoundException', 'IO.IOException', 'Unable to find the specified file.'],
  ['IO.DirectoryNotFoundException', 'IO.IOException', 'Attempted to access a path that is not on the disk.'],
  ['IO.EndOfStreamException', 'IO.IOException', 'Attempted to read past the end of the stream.'],
  ['IO.PathTooLongException', 'IO.IOException', 'The specified path, file name, or both are too long. The fully qualified file name must be less than 260 characters, and the directory name must be less than 248 characters.'],
];
const dataOf = (o: Clr): ExceptionData => o.v as ExceptionData;
const innermost = (o: Clr): Clr => (dataOf(o).inner ? innermost(dataOf(o).inner!) : o);

define('System.Exception', {
  help: 'An error of .NET. Message tells what went wrong.',
  members: {
    'new()': (_, __, self) => makeException(self, "Exception of type 'System.Exception' was thrown."),
    'new(string message)': ([m]) => makeException('System.Exception', m ?? "Exception of type 'System.Exception' was thrown."),
    'new(string message, Exception innerException)': ([m, inner]) => makeException('System.Exception', m ?? "Exception of type 'System.Exception' was thrown.", inner),
    'string Message { get; }': ([o]) => dataOf(o).message ?? unsupported('the Message of this error, for which the playground has no source. Read it with infolog.text or in the Infolog'),
    'Exception InnerException { get; }': ([o]) => dataOf(o).inner,
    'Exception GetBaseException()': ([o]) => innermost(o),
    'string StackTrace { get; }': null,
    'string Source { get; set; }': {
      get: ([o]) => dataOf(o).source ?? (dataOf(o).thrown || dataOf(o).unsure ? unsupported('the Source of an exception that was thrown, because it is the name of a program file') : null),
      set: ([o, v]) => void (dataOf(o).source = v ?? undefined),
    },
    'string HelpLink { get; set; }': { get: ([o]) => dataOf(o).helpLink ?? null, set: ([o, v]) => void (dataOf(o).helpLink = v ?? undefined) },
    'int HResult { get; }': null,
    'System.Collections.IDictionary Data { get; }': null,
    'string ToString()': ([o], context) => {
      const { message, inner, thrown, unsure } = dataOf(o);
      if (thrown || unsure || message === undefined || dataOf(o).file !== undefined) return unsupported('ToString of an exception that was thrown, because .NET also names its methods there. Use Message');
      return `${o.c}${message ? `: ${message}` : ''}${inner ? ` ---> ${clrText(inner, context)}\r\n   --- End of inner exception stack trace ---` : ''}`;
    },
  },
});
for (const [short, base, text] of EXCEPTIONS) {
  const name = `System.${short}`;
  const none = `Exception of type '${name}' was thrown.`;
  const members: Members = {
    'new(string message, Exception innerException)': ([m, inner]) => makeException(name, m ?? none, inner),
  };
  if (text !== undefined) members['new()'] = () => makeException(name, text);
  switch (short) {
    case 'ArgumentException':
      members['new(string message, string paramName)'] = ([m, param]) => makeException(name, m ?? none, null, param || undefined);
      members['new(string message)'] = ([m]) => makeException(name, m ?? none);
      members['string ParamName { get; }'] = ([o]) => dataOf(o).param ?? null;
      break;
    case 'ArgumentNullException':
    case 'ArgumentOutOfRangeException':
      members['new(string paramName)'] = ([param]) => makeException(name, text, null, param || undefined);
      members['new(string paramName, string message)'] = ([param, m]) => makeException(name, m ?? none, null, param || undefined);
      if (short !== 'ArgumentNullException') members['new(string paramName, object actualValue, string message)'] = null;
      break;
    case 'ObjectDisposedException':
      members['new(string objectName)'] = ([o]) => makeException(name, `Cannot access a disposed object.${o ? `\r\nObject name: '${o}'.` : ''}`);
      members['new(string objectName, string message)'] = ([o, m]) => makeException(name, `${m ?? none}${o ? `\r\nObject name: '${o}'.` : ''}`);
      break;
    default:
      members['new(string message)'] = ([m]) => makeException(name, m ?? none);
  }
  if (short === 'IO.FileNotFoundException') {
    members['new(string message, string fileName)'] = ([m, file]) => {
      const made = makeException(name, m ?? unsupported('a FileNotFoundException without a message'));
      if (file !== null) dataOf(made).file = file;
      return made;
    };
    members['string FileName { get; }'] = ([o]) => dataOf(o).file ?? null;
  }
  define(name, { base: `System.${base}`, help: `An error of .NET${text ? `: ${text}` : '.'}`, members });
}
define('System.Reflection.TargetInvocationException', {
  base: 'System.ApplicationException', help: 'An error in a method of .NET. InnerException is the real one.',
  members: {
    'new(Exception inner)': ([inner]) => targetOf(inner),
    'new(string message, Exception inner)': ([m, inner]) => makeException('System.Reflection.TargetInvocationException', m ?? "Exception of type 'System.Reflection.TargetInvocationException' was thrown.", inner),
  },
});
define('Microsoft.Dynamics.Ax.Xpp.ErrorException', { assembly: 'other', base: 'System.Exception', help: 'The .NET side of throw error("...").' });

// ---- language and thread

const CULTURE = 'System.Globalization.CultureInfo';
const NAMES: Record<string, string> = { '': '', 'en-us': 'en-US' };
const culture = (name: string | null, param: string): Clr => (name === null ? missing(param) : { c: CULTURE, v: { name: NAMES[name.toLowerCase()] ?? unsupported(`the language ${name}. The playground knows en-US and the invariant one`) } });
const isInvariant = (o: Clr): boolean => o.v.name === '';
defineEnum('System.Globalization.NumberStyles', { None: 0, AllowLeadingWhite: 1, AllowTrailingWhite: 2, AllowLeadingSign: 4, Integer: 7, AllowTrailingSign: 8, AllowParentheses: 16, AllowDecimalPoint: 32, AllowThousands: 64, Number: 111, AllowExponent: 128, Float: 167, AllowCurrencySymbol: 256, Currency: 383, Any: 511, AllowHexSpecifier: 512, HexNumber: 515 }, 'Which signs the text of a number can have.', { isFlags: true });
define(CULTURE, {
  interfaces: ['System.IFormatProvider', 'System.ICloneable'], help: 'A language with its rules for numbers and dates.',
  members: {
    'new(string name)': ([name]) => culture(name, 'name'),
    'static CultureInfo InvariantCulture { get; }': () => culture('', 'name'),
    'static CultureInfo CurrentCulture { get; }': (_, context) => culture(cultureOf(context), 'name'),
    'static CultureInfo CurrentUICulture { get; }': () => culture('en-US', 'name'),
    'static CultureInfo GetCultureInfo(string name)': ([name]) => culture(name, 'name'),
    'static CultureInfo CreateSpecificCulture(string name)': null,
    'string Name { get; }': ([o]) => o.v.name,
    'string DisplayName { get; }': ([o]) => (isInvariant(o) ? 'Invariant Language (Invariant Country)' : 'English (United States)'),
    'string EnglishName { get; }': ([o]) => (isInvariant(o) ? 'Invariant Language (Invariant Country)' : 'English (United States)'),
    'string TwoLetterISOLanguageName { get; }': ([o]) => (isInvariant(o) ? 'iv' : 'en'),
    'int LCID { get; }': ([o]) => (isInvariant(o) ? 127 : 1033),
    'bool Equals(object value)': ([a, b]) => b !== null && b.c === CULTURE && a.v.name === b.v.name,
    'string ToString()': ([o]) => o.v.name,
    'NumberFormatInfo NumberFormat { get; set; }': null,
    'DateTimeFormatInfo DateTimeFormat { get; set; }': null,
  },
});

const THREAD: Clr = { c: 'System.Threading.Thread', v: {} };
define('System.Threading.Thread', {
  help: 'The thread that a program runs in. The playground has only one.',
  members: {
    'static Thread CurrentThread { get; }': () => THREAD,
    'CultureInfo CurrentCulture { get; set; }': { get: (_, context) => culture(cultureOf(context), 'value'), set: ([, c], { state }) => void (state.net.culture = (present(c, 'value') as Clr).v.name) },
    'CultureInfo CurrentUICulture { get; }': () => culture('en-US', 'name'),
    'int ManagedThreadId { get; }': null,
    'static void Sleep(int millisecondsTimeout)': null,
    'void Start()': null,
    'void Join()': null,
  },
});
const shared = (type: string, plus: (a: Data, b: Data) => Data, one: Data): Members => ({
  [`static ${type} Increment(ref ${type} location)`]: (g) => (g[0] = plus(g[0], one)),
  [`static ${type} Decrement(ref ${type} location)`]: (g) => (g[0] = plus(g[0], -one)),
  [`static ${type} Add(ref ${type} location1, ${type} value)`]: (g) => (g[0] = plus(g[0], g[1])),
  [`static ${type} Exchange(ref ${type} location1, ${type} value)`]: (g) => {
    const before = g[0];
    g[0] = g[1];
    return before;
  },
  [`static ${type} CompareExchange(ref ${type} location1, ${type} value, ${type} comparand)`]: (g) => {
    const before = g[0];
    if (before === g[2]) g[0] = g[1];
    return before;
  },
});
define('System.Threading.Interlocked', { kind: 'static', help: 'Changes a number that several threads share.', members: { ...shared('int', (a, b) => (a + b) | 0, 1), ...shared('long', (a, b) => BigInt.asIntN(64, a + b), 1n) } });
define('System.Threading.CancellationToken', {
  kind: 'struct', zero: false, help: 'Says if work should stop early.',
  members: { 'new(bool canceled)': ([v]) => v, 'static CancellationToken None { get; }': () => false, 'bool CanBeCanceled { get; }': ([v]) => v, 'bool IsCancellationRequested { get; }': ([v]) => v, 'void ThrowIfCancellationRequested()': ([v]) => void (v && fail('OperationCanceledException', 'The operation was canceled.')) },
});

// ---- the computer

const FOLDERS = {
  Desktop: 0, Programs: 2, MyDocuments: 5, Personal: 5, Favorites: 6, Startup: 7, Recent: 8, SendTo: 9, StartMenu: 11, MyMusic: 13, MyVideos: 14, DesktopDirectory: 16, MyComputer: 17, NetworkShortcuts: 19, Fonts: 20, Templates: 21, CommonStartMenu: 22, CommonPrograms: 23, CommonStartup: 24,
  CommonDesktopDirectory: 25, ApplicationData: 26, PrinterShortcuts: 27, LocalApplicationData: 28, InternetCache: 32, Cookies: 33, History: 34, CommonApplicationData: 35, Windows: 36, System: 37, ProgramFiles: 38, MyPictures: 39, UserProfile: 40, SystemX86: 41, ProgramFilesX86: 42, CommonProgramFiles: 43,
};
defineEnum('System.Environment.SpecialFolder', FOLDERS, 'The folders that Windows knows by name.', { isNested: true });
define('System.Environment', {
  kind: 'static', help: 'Tells about the computer that a program runs on.',
  members: {
    'static string NewLine { get; }': () => '\r\n',
    'static string CurrentDirectory { get; set; }': null,
    'static int TickCount { get; }': (_, { host }) => Number(BigInt.asIntN(32, BigInt(Math.trunc(host.now?.() ?? Date.now())))),
    'static bool Is64BitProcess { get; }': () => true,
    'static bool Is64BitOperatingSystem { get; }': () => true,
    'static string MachineName { get; }': null, 'static string UserName { get; }': null, 'static string UserDomainName { get; }': null, 'static int ProcessorCount { get; }': null, 'static string StackTrace { get; }': null,
    'static string GetEnvironmentVariable(string variable)': null, 'static string GetFolderPath(System.Environment.SpecialFolder folder)': null, 'static void Exit(int exitCode)': null,
  },
});

interface Watch {
  /** Milliseconds of the runs before, and when the current one began. */
  before: number;
  since?: number;
}
const clock = (): number => performance.now();
const spent = ({ before, since }: Watch): number => before + (since === undefined ? 0 : clock() - since);
const start = ([o]: Clr[]): void => void (o.v.since ??= clock());
define('System.Diagnostics.Stopwatch', {
  assembly: 'System', help: 'Measures how long something takes.',
  members: {
    'new()': () => ({ c: 'System.Diagnostics.Stopwatch', v: { before: 0 } satisfies Watch }),
    'static Stopwatch StartNew()': () => ({ c: 'System.Diagnostics.Stopwatch', v: { before: 0, since: clock() } satisfies Watch }),
    'void Start()': start,
    'void Stop()': ([o]) => void (o.v = { before: spent(o.v) }),
    'void Reset()': ([o]) => void (o.v = { before: 0 }),
    'void Restart()': ([o]) => void (o.v = { before: 0, since: clock() }),
    'bool IsRunning { get; }': ([o]) => o.v.since !== undefined,
    'long ElapsedMilliseconds { get; }': ([o]) => BigInt(Math.trunc(spent(o.v))),
    'long ElapsedTicks { get; }': null,
    'TimeSpan Elapsed { get; }': ([o]) => ({ t: BigInt(Math.trunc(spent(o.v) * 10_000)) }),
  },
});

// ---- System.Drawing

const part = (key: string): { get: (g: Data[]) => Data; set: (g: Data[]) => Data } => ({ get: ([o]) => o[key], set: ([o, v]) => ({ ...o, [key]: v }) });
const only = (key: string) => ([o]: Data[]): Data => o[key];
const empty = ([o]: Data[]): boolean => Object.values(o).every((n) => n === 0);
define('System.Drawing.Point', {
  kind: 'struct', zero: { x: 0, y: 0 }, assembly: 'System.Drawing', help: 'A place with X and Y.',
  members: { 'new(int x, int y)': ([x, y]) => ({ x, y }), 'static readonly Point Empty': () => ({ x: 0, y: 0 }), 'int X { get; set; }': part('x'), 'int Y { get; set; }': part('y'), 'bool IsEmpty { get; }': empty, 'void Offset(int dx, int dy)': null, 'string ToString()': ([p]) => `{X=${p.x},Y=${p.y}}` },
});
define('System.Drawing.Size', {
  kind: 'struct', zero: { w: 0, h: 0 }, assembly: 'System.Drawing', help: 'A width and a height.',
  members: { 'new(int width, int height)': ([w, h]) => ({ w, h }), 'static readonly Size Empty': () => ({ w: 0, h: 0 }), 'int Width { get; set; }': part('w'), 'int Height { get; set; }': part('h'), 'bool IsEmpty { get; }': empty, 'string ToString()': ([s]) => `{Width=${s.w}, Height=${s.h}}` },
});
define('System.Drawing.Rectangle', {
  kind: 'struct', zero: { x: 0, y: 0, w: 0, h: 0 }, assembly: 'System.Drawing', help: 'A place and a size.',
  members: {
    'new(int x, int y, int width, int height)': ([x, y, w, h]) => ({ x, y, w, h }),
    'new(Point location, Size size)': ([p, s]) => ({ ...p, ...s }),
    'static readonly Rectangle Empty': () => ({ x: 0, y: 0, w: 0, h: 0 }),
    'int X { get; set; }': part('x'), 'int Y { get; set; }': part('y'), 'int Width { get; set; }': part('w'), 'int Height { get; set; }': part('h'),
    'Point Location { get; set; }': { get: ([r]) => ({ x: r.x, y: r.y }), set: ([r, p]) => ({ ...r, ...p }) },
    'Size Size { get; set; }': { get: ([r]) => ({ w: r.w, h: r.h }), set: ([r, s]) => ({ ...r, ...s }) },
    'int Left { get; }': only('x'), 'int Top { get; }': only('y'), 'int Right { get; }': ([r]) => r.x + r.w, 'int Bottom { get; }': ([r]) => r.y + r.h, 'bool IsEmpty { get; }': empty,
    'bool Contains(int x, int y)': ([r, x, y]) => r.x <= x && x < r.x + r.w && r.y <= y && y < r.y + r.h,
    'bool Contains(Point pt)': ([r, { x, y }]) => r.x <= x && x < r.x + r.w && r.y <= y && y < r.y + r.h,
    'string ToString()': ([r]) => `{X=${r.x},Y=${r.y},Width=${r.w},Height=${r.h}}`,
  },
});

// Its methods are generic, and X++ cannot call those (conformance pL41).
define('System.Linq.Enumerable', { kind: 'static', assembly: 'System.Core', help: 'Works on whole collections. X++ cannot call its methods, because they are generic.' });

// ---- the classes of X++ around .NET

define('Microsoft.Dynamics.Ax.Xpp.CLRInterop', {
  kind: 'static', assembly: 'other', help: 'Tells about the last error of .NET.',
  members: {
    'static Exception getLastException()': (_, { state }) => state.net.last ?? null,
    // Conformance pE01 and pE02.
    'static bool filterCLRException(Exception e)': ([e], { state }) => {
      if (e === null) return unsupported('filterCLRException without an exception');
      if (e.c === 'Microsoft.Dynamics.Ax.Xpp.ErrorException') return false;
      state.net.last = targetOf(e);
      return true;
    },
    'static void setCLRException(Exception e)': ([e], { state }) => void (state.net.last = targetOf(present(e, 'e') as Clr)),
    'static object getAnyTypeForObject(object obj)': null,
    'static object getObjectForAnyType(object anyValue)': null,
  },
});
define('AifUtil', {
  kind: 'static', assembly: 'other', help: 'Helps with errors of .NET.',
  members: {
    // Conformance pC31: the text of the real error with a blank in front.
    'static string getClrErrorMessage()': (_, { state }) => {
      const last = state.net.last as Clr | undefined;
      if (!last) return unsupported('getClrErrorMessage without an error of .NET');
      const inner = dataOf(last).inner;
      return inner && !dataOf(inner).inner ? ` ${dataOf(inner).message ?? unsupported('the text of this error')}` : unsupported('getClrErrorMessage for an error with another one inside');
    },
  },
});

