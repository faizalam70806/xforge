import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addProject, fileIn, fileName, projectEntries } from '../src/store/archive.ts';
import { NameProblem, Workspace } from '../src/store/workspace.ts';
import { run, type Run } from './helpers.ts';

/** Runs statements in a project with these text files. */
const go = (code: string, files: Record<string, string> = {}): Run => run(code, {}, {}, [], { data: { nextRecId: 1n, tables: {}, files } });
const lines = (code: string, files?: Record<string, string>): string[] => {
  const { errors, failure, log } = go(code, files);
  assert.deepEqual([errors, failure?.message], [[], undefined], code);
  return log;
};
const stops = (code: string, files?: Record<string, string>): string => go(code, files).failure!.message;

test('TextIo and AsciiIo write records and read them again', () => {
  const code = (cls: string): string => `
    ${cls} file = new ${cls}("a.csv", "W");
    file.outFieldDelimiter(";");
    boolean isWritten = file.write("Pen", 3) && file.writeExp(["Ink", 12]);
    file.finalize();
    file = new ${cls}(@"a.csv", "a");
    file.outRecordDelimiter("|");
    file.write("Cup");
    file.finalize();
    ${cls} again = new ${cls}("A.CSV", "r");
    again.inRecordDelimiter("\\r\\n");
    again.inFieldDelimiter(";");
    container c = again.read();
    while (c)
    {
        info(strFmt("%1 %2 %3", conLen(c), conPeek(c, 1), again.status() == IO_Status::Ok));
        c = again.read();
    }
    info(strFmt("%1 %2 %3", isWritten, again.status() == IO_Status::Ok, again.inFieldDelimiter()));`;
  for (const cls of ['TextIo', 'AsciiIo']) {
    const { log, changes } = go(code(cls));
    assert.deepEqual(log, ['2 Pen true', '2 Ink true', '1 Cup| true', 'true false ;']);
    assert.deepEqual(changes?.files, { 'a.csv': 'Pen;3\r\nInk;12\r\nCup|' });
  }
});

test('the macros of #File name the modes', () => {
  assert.deepEqual(go('#File\nTextIo f = new TextIo("a.txt", #io_write); f.write("b"); f.finalize(); f = new TextIo("a.txt", #io_append); f.write("c");').changes?.files, { 'a.txt': 'b\r\nc\r\n' });
});

test('a file from the editor has other line ends, and a whole line can be one field', () => {
  assert.deepEqual(lines('TextIo f = new TextIo("a.txt", "r"); f.inFieldDelimiter(""); f.inRecordDelimiter("\\r\\n"); container c = f.read(); while (c) { info(conPeek(c, 1)); c = f.read(); }', { 'a.txt': 'one, two\n\nthree' }), ['one, two', '', 'three']);
  assert.deepEqual(lines('TextIo f = new TextIo("a.txt", "r", 65001); f.inFieldDelimiter(","); f.inRecordDelimiter("#"); container c = f.read(); c += f.read(); info(con2Str(c, "/")); if (!f.status()) info("ok");', { 'a.txt': 'a,b#c,d#' }), ['a/b/c/d', 'ok']);
});

test('a file that is not there gives null to TextIo and an error to .NET', () => {
  assert.deepEqual(lines(`
    if (!new TextIo("no.txt", "r")) info("nothing");
    info(strFmt("%1 %2 %3", System.IO.File::Exists("no.txt"), System.IO.File::Exists(@"C:\\Data\\a.txt"), System.IO.File::Exists(@"c:/temp/a.txt")));
    try { System.IO.File::ReadAllText("no.txt"); } catch (Exception::CLRError) { info(CLRInterop::getLastException().GetBaseException().Message); }`, { 'a.txt': '' }), ['nothing', 'false false true', "Could not find file 'no.txt'."]);
});

test('.NET reads and writes the same files', () => {
  const { log, errors, failure, changes } = go(`
    System.IO.File::WriteAllText("a.txt", "one\\ntwo");
    System.IO.File::AppendAllText("a.txt", "\\r\\nthree\\r\\n");
    System.Array all = System.IO.File::ReadAllLines(@"a.txt");
    info(int2Str(all.Length));
    using (System.IO.StreamWriter w = new System.IO.StreamWriter("b.txt"))
    {
        w.WriteLine("x");
        w.Write("y");
    }
    using (System.IO.StreamWriter w = new System.IO.StreamWriter("b.txt", true)) { w.Write("z"); }
    using (System.IO.StreamReader r = new System.IO.StreamReader("b.txt")) { info(r.ReadLine()); info(r.ReadToEnd()); }
    System.IO.File::Copy("b.txt", "c.txt");
    System.IO.File::Move("b.txt", "d.txt");
    System.IO.File::Delete("old.txt");
    System.IO.File::Delete("never.txt");
    try { System.IO.File::Copy("c.txt", "d.txt"); } catch (Exception::CLRError) { info(CLRInterop::getLastException().GetBaseException().Message); }
    // Without Close, .NET loses the text. Nobody else can open the file until then.
    System.IO.StreamWriter open = new System.IO.StreamWriter("lost.txt");
    open.Write("never");
    try { System.IO.File::ReadAllText("lost.txt"); } catch (Exception::CLRError) { info(CLRInterop::getLastException().GetBaseException().Message); }`, { 'old.txt': 'x', 'other.txt': 'k' });
  assert.deepEqual([errors, failure?.message], [[], undefined]);
  assert.deepEqual(log, ['3', 'x', 'yz', "The file 'd.txt' already exists.", "The process cannot access the file 'lost.txt' because it is being used by another process."]);
  assert.deepEqual(changes?.files, { 'old.txt': null, 'a.txt': 'one\ntwo\r\nthree\r\n', 'b.txt': null, 'c.txt': 'x\r\nyz', 'd.txt': 'x\r\nyz', 'lost.txt': '' });
});

test('what no source tells says so', () => {
  assert.match(stops('TextIo f = new TextIo(@"C:\\Data\\x.txt", "w");'), /the folder of C:\\Data\\x\.txt.*write x\.txt or C:\\Temp\\x\.txt/);
  assert.match(stops('TextIo f = new TextIo("x.txt", "w"); f.write("a", 2);'), /2 fields without a sign between them/);
  assert.match(stops('TextIo f = new TextIo("x.txt", "r"); f.read();', { 'x.txt': 'a' }), /inFieldDelimiter/);
  assert.match(stops('TextIo f = new TextIo("x.txt", "w"); f.write(2.5);'), /num2Str/);
  assert.match(stops('TextIo f = new TextIo("x.txt", "rw");'), /the mode "rw"/);
  assert.match(stops('TextIo f = new TextIo("x.exe", "w");'), /files that end in \.txt, \.csv/);
  assert.match(stops('TextIo f = new TextIo("x.txt", "a"); f.write("b"); TextIo g = new TextIo("x.txt", "r");'), /Call finalize\(\)/);
  assert.match(stops('System.IO.File::Exists("x.txt"); System.IO.File::Exists(@"C:\\Temp\\x.txt");', { 'x.txt': 'a' }), /two files with the name x\.txt/);
  assert.match(go('CommaTextIo f;').errors[0], /Not supported yet: CommaTextIo.*Use TextIo/);
});

test('a text file has its ending in the page, in a .zip and in a folder', () => {
  assert.deepEqual([fileIn('a/b.CSV'), fileIn('b.label.txt'), fileIn('Shop.en-us.label.txt'), fileIn('a/table-rows.json'), fileIn('x.png'), fileIn('.txt')], [{ kind: 'text', name: 'b.CSV' }, { kind: 'text', name: 'b.label.txt' }, { kind: 'label', name: 'Shop' }, undefined, undefined, { kind: 'text', name: '.txt' }]);
  assert.equal(fileName({ kind: 'text', name: 'b.csv' }), 'b.csv');
  const workspace = new Workspace([], []);
  const project = workspace.create('project', 'P', null);
  workspace.create('text', 'data.csv', project.id, 'a;b\n');
  workspace.create('class', 'data', project.id, 'info("x");');
  assert.throws(() => workspace.create('text', 'data', project.id, ''), NameProblem);
  assert.throws(() => workspace.create('text', 'data.CSV', project.id, ''), NameProblem);
  const entries = projectEntries(workspace, project.id);
  assert.deepEqual(entries.map((e) => e.path).sort(), ['P/data.csv', 'P/data.xpp']);
  const { project: again, skipped } = addProject(workspace, entries, 'x.zip');
  assert.deepEqual([workspace.files(again.id).map((f) => `${f.kind} ${f.name}`).sort(), skipped], [['class data', 'text data.csv'], []]);
});
