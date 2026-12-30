// Pieces of code that mean the same in C# and X++, and what .NET gives for them (cases.txt and expected.txt).
// node tests/dotnet/cases.ts --write runs them with the .NET SDK of this computer and writes expected.txt again.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compile, start } from '../../src/engine/engine.ts';

const read = (name: string): string[] => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8').split('\n').filter((l) => l && !l.startsWith('# '));
export const cases = (): string[] => read('cases.txt');
/** A result can be an empty line. */
export const expected = (): string[] => readFileSync(new URL('./expected.txt', import.meta.url), 'utf8').split('\n').slice(1, -1);

/** The statements and the value at the end. */
const split = (line: string): [string, string] => {
  const at = line.indexOf(' ;; ');
  return at < 0 ? ['', line] : [`${line.slice(0, at).replace(/;?$/, ';')} `, line.slice(at + 4)];
};
/** Changes the code, but not the texts in it. */
const outside = (code: string, change: (part: string) => string): string => code.split(/("(?:[^"\\]|\\.)*")/).map((part, i) => (i % 2 ? part : change(part))).join('');

/** 1.5 is a real in X++. 1.5d stands for a number that .NET takes as a double. */
/** A text in quotes is a str of X++, so a member of System.String needs the help of a method. */
const toXpp = (code: string): string => outside(
  code.split(/("(?:[^"\\]|\\.)*")/).map((part, i, all) => (i % 2 && all[i + 1].startsWith('.') ? `NetCase::text(${part})` : part)).join(''),
  (c) => c.replace(/\b(\d+(?:\.\d+)?)d\b/g, '$1').replace(/\b(?:out|ref) (\w+)/g, 'byref $1'),
);
const toCSharp = (code: string): string =>
  outside(code, (c) => c.replaceAll('::', '.').replaceAll(' mod ', ' % ').replaceAll(' div ', ' / ').replace(/(\d+\.\d+)(?![\dd])/g, '$1m').replace(/(new [\w.]+\[[-\d,]+\])\(\)/g, '$1').replace(/\bnew System\.Int32\[-1\]/, 'new System.Int32[int.Parse("-1")]'))
    .replaceAll('TryParse(null', 'TryParse((string)null')
    .replace(/\.get_(?:Item|Chars)\(((?:"[^"]*"|[^()])*)\)/g, '[$1]')
    .replace(/\.set_(?:Item|Chars)\(((?:"[^"]*"|[^(),])*), ((?:"[^"]*"|[^()])*)\)/g, '[$1] = $2');

/** One line for each result. An exception shows only its type: other versions of .NET have other messages. */
const show = (text: string): string => text.replace(/[\\\r\n\t]/g, (c) => ({ '\\': '\\\\', '\r': '\\r', '\n': '\\n', '\t': '\\t' })[c]!);

/** What the playground gives. */
export function runHere(line: string): { result: string; message?: string } {
  const [statements, value] = split(toXpp(line));
  // X++ catches with a variable, C# with the name of the type.
  const caught: string[] = [];
  const xpp = statements.replace(/catch \((System\.[\w.]+)\)/g, (_, type: string) => `catch (caught${caught.push(type) - 1})`);
  const text = `class NetCase {
  static System.String text(System.String _text) { return _text; }
  public static str run() {
    System.Exception thrown;
    ${caught.map((type, i) => `${type} caught${i}; `).join('')}try { ${xpp}CLRObject o = ${value}; if (o == null) { return '(null)'; } return o.ToString(); }
    catch (thrown) { return '!' + thrown.GetType().Name + '!' + thrown.Message; }
  }
}`;
  const compilation = compile([{ id: 'x', name: 'x', text }]);
  if (compilation.diagnostics.length) return { result: `does not compile: ${compilation.diagnostics.map((d) => d.message).join(' | ')}` };
  const started = start(compilation, 'x', { log: () => {} }, { cls: 'NetCase', method: 'run' });
  if (!started.ok) return { result: 'does not start' };
  started.execution.run(1_000_000);
  const { failure, resultText } = started.execution;
  if (failure) return { result: `stops: ${failure.message}` };
  const thrown = /^!(\w+)!([\s\S]*)$/.exec(resultText);
  return thrown ? { result: `!${thrown[1]}`, message: thrown[2] } : { result: show(resultText) };
}

function runThere(lines: string[]): { result: string; message?: string }[] {
  const folder = mkdtempSync(join(tmpdir(), 'dotnet-cases-'));
  const methods = lines.map((line, i) => {
    const [statements, value] = split(toCSharp(line));
    return `  static object C${i}() { ${statements}return ${value}; }`;
  });
  writeFileSync(join(folder, 'cases.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net8.0</TargetFramework><Nullable>disable</Nullable><NoWarn>$(NoWarn);CS0162;CS0219;CS0251;CS8632;CS1718</NoWarn></PropertyGroup></Project>');
  writeFileSync(join(folder, 'Program.cs'), `using System.Globalization;
static class Program {
${methods.join('\n')}
  static void Main() {
    CultureInfo.CurrentCulture = new CultureInfo("en-US");
    System.Text.Encoding.RegisterProvider(System.Text.CodePagesEncodingProvider.Instance);
    var all = new System.Func<object>[] { ${lines.map((_, i) => `C${i}`).join(', ')} };
    foreach (var c in all) {
      string line;
      try { var o = c(); line = o == null ? "(null)" : o.ToString(); }
      catch (System.Exception e) { line = "!" + e.GetType().Name + "!" + e.Message; }
      System.Console.WriteLine(System.Text.Json.JsonSerializer.Serialize(line));
    }
  }
}
`);
  let out: string;
  try {
    out = execFileSync('dotnet', ['run', '--project', folder, '-v', 'q'], { encoding: 'utf8', env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1', DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1' }, maxBuffer: 1e8 });
  } finally {
    rmSync(folder, { recursive: true });
  }
  return out.split('\n').filter(Boolean).map((l) => {
    const text = JSON.parse(l) as string;
    const thrown = /^!(\w+)!([\s\S]*)$/.exec(text);
    return thrown ? { result: `!${thrown[1]}`, message: thrown[2] } : { result: show(text) };
  });
}

if (process.argv.includes('--write')) {
  const lines = cases();
  const there = runThere(lines);
  let wrong = 0;
  lines.forEach((line, i) => {
    const here = runHere(line);
    const old = (m = ''): string => m.replace(/ \(Parameter '(\w+)'\)/g, '\r\nParameter name: $1');
    const isSame = here.result === there[i].result;
    if (isSame && (here.message ?? '') === old(there[i].message)) return;
    if (!isSame) wrong++;
    console.log(`${isSame ? 'message' : 'WRONG  '} ${line}\n    .NET ${there[i].result} ${show(there[i].message ?? '')}\n    here ${here.result} ${show(here.message ?? '')}`);
  });
  writeFileSync(new URL('./expected.txt', import.meta.url), `# What .NET 8 gives for each line of cases.txt. An exception shows its type.\n${there.map((t) => t.result).join('\n')}\n`);
  console.log(`${lines.length} cases, ${wrong} different`);
}
