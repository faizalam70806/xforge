import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compile } from '../src/engine/engine.ts';
import { isViewFile } from '../src/engine/tables.ts';
import { EXAMPLE_LIST } from '../src/examples.ts';
import { addModel, looksLikeFo, readModel, writeModel, type FoFile } from '../src/store/fo-files.ts';
import { readXml } from '../src/store/xml.ts';
import { Workspace } from '../src/store/workspace.ts';
import type { Entry } from '../src/store/zip.ts';
import { run } from './helpers.ts';

const entry = (path: string, text: string): Entry => ({ path, bytes: new TextEncoder().encode(text) });
const xml = (kind: string, name: string, body: string): string => `\ufeff<?xml version="1.0" encoding="utf-8"?>\r\n<${kind} xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\r\n\t<Name>${name}</Name>\r\n${body}</${kind}>`;
const back = (files: FoFile[]): FoFile[] => readModel(writeModel('Mine', files).entries.map((e) => entry(e.path, e.text))).files;
const PROJECT = process.env.VENDOR_PROJECT ?? join(homedir(), 'Projects/D365FO-Vendor-Delivery-Management');
const METADATA = join(PROJECT, 'Metadata');

test('XML is read with entities, CDATA and comments, and nothing else gets in', () => {
  const read = readXml('<?xml version="1.0"?><!-- a <b> --><A i:type="x &amp; y"><B>1 &lt; 2 &#65;&#x42;</B><B/><C><![CDATA[a[b[1]]]]><![CDATA[> 2 &amp;]]></C></A>')!;
  assert.deepEqual([read.name, read.attributes['i:type'], read.children.map((c) => c.text)], ['A', 'x & y', ['1 < 2 AB', '', 'a[b[1]]> 2 &amp;']]);
  for (const bad of ['', 'text', '<A>', '<A></B>', '<A/><B/>', '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>', '<A><![CDATA[x</A>', '</A>']) assert.equal(readXml(bad), undefined, bad);
});

test('a class of F&O becomes one file, with the methods inside', () => {
  const body = `\t<SourceCode>\r\n\t\t<Declaration><![CDATA[
/// <summary>Greets</summary>
class Greeter
{
    str name; // } is no end
}

]]></Declaration>
\t\t<Methods>
\t\t\t<Method><Name>hello</Name><Source><![CDATA[
    public str hello()
    {
        return @"Hello
  " + name;
    }

]]></Source></Method>
\t\t\t<Method><Name>set</Name><Source><![CDATA[
/// Not moved to the right in the file
public void set(str _name)
{
    name = _name;
}
]]></Source></Method>
\t\t</Methods>\r\n\t</SourceCode>\r\n`;
  const { files, left, model } = readModel([entry('Metadata/Shop/Shop/AxClass/Greeter.xml', xml('AxClass', 'Greeter', body))]);
  assert.deepEqual([model, left], ['Shop', []]);
  assert.equal(files[0].text, `/// <summary>Greets</summary>
class Greeter
{
    str name; // } is no end

    public str hello()
    {
        return @"Hello
  " + name;
    }

    /// Not moved to the right in the file
    public void set(str _name)
    {
        name = _name;
    }
}
`);
  assert.deepEqual(back(files), files);
});

test('enums and tables come with their labels, types and indexes', () => {
  const field = (kind: string, name: string, more: string): string => `<AxTableField xmlns="" i:type="AxTableField${kind}"><Name>${name}</Name>${more}</AxTableField>`;
  const { files, left } = readModel([
    entry('M/AxEnum/Size.xml', xml('AxEnum', 'Size', '<EnumValues><AxEnumValue><Name>None</Name></AxEnumValue><AxEnumValue><Name>Big</Name><Label>@Shop:Big</Label><Value>5</Value></AxEnumValue></EnumValues>')),
    entry('M/AxEnum/Open.xml', xml('AxEnum', 'Open', '<EnumValues><AxEnumValue><Name>A</Name></AxEnumValue><AxEnumValue><Name>B</Name></AxEnumValue></EnumValues><IsExtensible>true</IsExtensible>')),
    entry('M/AxEdt/ToyId.xml', xml('AxEdt', 'ToyId', '<StringSize>12</StringSize>')),
    entry('M/AxEdt/ToyName.xml', xml('AxEdt', 'ToyName', '<Extends>Name</Extends>')),
    entry('M/AxTable/Toy.xml', xml('AxTable', 'Toy', `<SourceCode><Declaration><![CDATA[\npublic class Toy extends common\n{\n}\n]]></Declaration><Methods/></SourceCode><Label>@Shop:Toy</Label><CreatedDateTime>Yes</CreatedDateTime><SaveDataPerCompany>No</SaveDataPerCompany><TableType>TempDB</TableType>
      <Fields>${field('String', 'Id', '<ExtendedDataType>ToyId</ExtendedDataType><Mandatory>Yes</Mandatory>')}${field('String', 'Name', '<ExtendedDataType>ToyName</ExtendedDataType>')}${field('Enum', 'Size', '<EnumType>Size</EnumType>')}${field('Real', 'Price', '<ExtendedDataType>Price</ExtendedDataType>')}${field('String', 'Colour', '')}${field('UtcDateTime', 'Made', '')}</Fields>
      <Indexes><AxTableIndex><Name>IdIdx</Name><AllowDuplicates>No</AllowDuplicates><Fields><AxTableIndexField><DataField>Id</DataField></AxTableIndexField></Fields></AxTableIndex><AxTableIndex><Name>NameIdx</Name><Fields/></AxTableIndex></Indexes>
      <Relations><AxTableRelation><Name>x</Name></AxTableRelation></Relations>`)),
    entry('M/AxLabelFile/LabelResources/en-US/Shop.en-US.label.txt', '\ufeffBig=Very big\r\n ;the size\r\nToy=Toys = fun\r\n'),
    entry('M/AxForm/Toy.xml', xml('AxForm', 'Toy', '')),
    entry('M/AxClass/Broken.xml', '<AxClass><Name>'),
  ]);
  const labels = files.pop()!;
  assert.deepEqual(labels, { kind: 'label', name: 'Shop', text: 'Big=Very big\n ;the size\nToy=Toys = fun\n' });
  assert.match(files[0].text, /"extensible":false.*\n.*"None","label":"","value":0.*\n.*"Big","label":"@Shop:Big","value":5/);
  assert.match(files[1].text, /"extensible":true.*\n.*"A".*"value":0.*\n.*"B".*"value":1/);
  const table = files[2].text;
  assert.match(table, /"label":"@Shop:Toy","type":"TempDB","company":false,"created":true,"modified":false/);
  assert.deepEqual([...table.matchAll(/"name":"(\w+)","type":"([^"]+)"/g)].map((m) => `${m[1]}: ${m[2]}`), ['Id: str 12', 'Name: Name', 'Size: Size', 'Price: Price', 'Colour: str 10', 'Made: utcdatetime']);
  assert.match(table, /"IdIdx","fields":\["Id"\],"unique":true/);
  assert.deepEqual(left, ['2 extended data types', 'one form', 'the relations of tables', 'the names of 2 data types (ToyId, ToyName). The fields have the plain type', 'one file that cannot be read (Broken.xml)']);
  assert.deepEqual(back([...files, labels]), [...files, labels]);
});

test('a table with validity periods', () => {
  const timed = (kind: string, more: string, fields = ''): { text: string; left: string[] } => {
    const { files, left } = readModel([entry('M/AxTable/Rate.xml', xml('AxTable', 'Rate', `<SourceCode><Declaration><![CDATA[\npublic class Rate extends common\n{\n}\n]]></Declaration><Methods/></SourceCode><ValidTimeStateFieldType>${kind}</ValidTimeStateFieldType>
      <Fields><AxTableField xmlns="" i:type="AxTableFieldInt"><Name>Car</Name></AxTableField>${fields}</Fields>
      <Indexes><AxTableIndex><Name>CarIdx</Name><AllowDuplicates>No</AllowDuplicates><AlternateKey>Yes</AlternateKey><ValidTimeStateKey>Yes</ValidTimeStateKey>${more}<Fields>${['Car', 'ValidFrom', 'ValidTo'].map((f) => `<AxTableIndexField><DataField>${f}</DataField></AxTableIndexField>`).join('')}</Fields></AxTableIndex></Indexes>`))]);
    assert.deepEqual(compile([{ id: 'r', name: 'Rate', kind: 'table', text: files[0].text }]).diagnostics, []);
    if (more) assert.deepEqual(back(files), files);
    return { text: files[0].text, left };
  };
  const days = timed('Date', '<ValidTimeStateMode>NoGap</ValidTimeStateMode>');
  assert.match(days.text, /"periods":\{"type":"Date","index":"CarIdx","gaps":false\}/);
  assert.match(days.text, /"ValidFrom","type":"date","label":"","mandatory":true/);
  assert.deepEqual(days.left, []);
  const field = (name: string): string => `<AxTableField xmlns="" i:type="AxTableFieldUtcDateTime"><Name>${name}</Name></AxTableField>`;
  const times = timed('UtcDateTime', '<ValidTimeStateMode>Gap</ValidTimeStateMode>', field('ValidFrom') + field('ValidTo'));
  assert.match(times.text, /"periods":\{"type":"UtcDateTime","index":"CarIdx","gaps":true\}/);
  assert.equal(times.text.match(/"name":"Valid/g)!.length, 2);
  assert.deepEqual(timed('Date', '').left, ['whether the validity periods of a table can have gaps, because the file does not say it']);
});

test('what the playground writes for F&O can be read again and still runs', () => {
  let ran = 0;
  for (const { title, files } of EXAMPLE_LIST) {
    // A text file is no object of F&O, so the program has nothing to read afterwards.
    if (files.some((f) => f.kind === 'text')) {
      assert.match(writeModel('Mine', files.map((f): FoFile => ({ ...f, kind: f.kind ?? 'class' }))).left.join(), /^prices\.csv: a text file/);
      continue;
    }
    if (files.some((f) => isViewFile(f.text))) {
      assert.match(writeModel('Mine', files.map((f): FoFile => ({ ...f, kind: f.kind ?? 'class' }))).left.join(), /^CustOrderTotals: views are not written for F&O yet$/);
      continue;
    }
    // A form here is far from one of F&O, so nothing pretends to be one.
    if (files.some((f) => f.kind === 'form')) {
      assert.match(writeModel('Mine', files.map((f): FoFile => ({ ...f, kind: f.kind ?? 'class' }))).left.join(), /^LendingDesk: a form of the playground is much simpler than one of F&O\./);
      continue;
    }
    const own = files.filter((f) => f.kind !== 'sql').map((f): FoFile => ({ name: f.name, kind: f.kind ?? 'class', text: f.text }));
    const { left } = writeModel('Mine', own);
    assert.deepEqual(left, [], title);
    const other = Object.fromEntries(back(own).map((f) => [f.kind === 'class' ? f.name : `${f.name}.${f.kind}`, f.text]));
    const before = Object.fromEntries(own.map((f) => [f.kind === 'class' ? f.name : `${f.name}.${f.kind}`, f.text]));
    const result = (all: Record<string, string>): unknown => {
      const [[first, text], ...rest] = Object.entries(all);
      const { errors, failure, log } = run(text, Object.fromEntries(rest), {}, first === 'AskForInput' ? [{ button: 'Ok', values: ['Jon', '3'] }, { button: 'Yes' }] : []);
      assert.deepEqual(errors, [], `${title} ${first}`);
      // A line number and the time can be another one.
      return [failure === undefined, log.map((l) => l.replace(/\d+/g, '0'))];
    };
    if (files[0].kind === 'sql') continue;
    assert.deepEqual(result(other), result(before), title);
    ran++;
  }
  assert.ok(ran >= 20);
});

test('statements become a class with main, and the parts of a class stay in their places', () => {
  const [loose] = back([{ kind: 'class', name: '01 My job', text: 'using System.IO;\n\nvoid say()\n{\n    info("a");\n}\n\nsay();\n' }]);
  assert.deepEqual([loose.name, loose.text], ['Program01Myjob', `using System.IO;

internal final class Program01Myjob
{
    public static void main(Args _args)
    {
        void say()
        {
            info("a");
        }

        say();
    }
}
`]);
  const text = `[Tag("(")]
class Parts
{
    #define.Two(2)
    int a = max(1, 2); // about a

    // about first
    [SysTestMethod]
    void first()
    {
        FormRun later;
    }

    int b;

    /// about second
    abstract void second();
}

interface Other
{
    void third();
}
`;
  const { entries, left } = writeModel('Mine', [{ kind: 'class', name: 'Parts', text }]);
  assert.deepEqual([left, entries.map((e) => e.path)], [[], ['Mine/AxClass/Parts.xml', 'Mine/AxClass/Other.xml', 'Mine/READ ME.txt']]);
  assert.deepEqual([...entries[0].text.matchAll(/<Name>(\w+)<\/Name>/g)].map((m) => m[1]), ['Parts', 'first', 'second']);
  assert.match(entries[0].text, /<Declaration><!\[CDATA\[\n\[Tag\("\("\)\]\nclass Parts\n\{\n    #define\.Two\(2\)\n    int a = max\(1, 2\); \/\/ about a\n    int b;\n\}\n\]\]>/);
  assert.match(entries[0].text, /CDATA\[\n    \/\/ about first\n    \[SysTestMethod\]\n    void first\(\)/);
  const reasons = writeModel('Mine', [{ kind: 'class', name: 'A', text: 'class A\n{\n' }, { kind: 'class', name: 'B', text: 'class B\n{\n}\ninfo("x");' }, { kind: 'class', name: 'C', text: '// nothing' }, { kind: 'sql', name: 'D', text: 'SELECT 1' }]).left;
  assert.deepEqual(reasons, ['A: a { or a } is missing', 'B: it has a class and statements outside of it', 'C: it is empty', 'D: F&O has no files for SQL scripts']);
});

test('a model becomes a project with folders', () => {
  const w = new Workspace();
  w.create('project', 'Shop', null);
  const files: FoFile[] = [{ kind: 'class', name: 'A', text: 'class A\n{\n}\n' }, { kind: 'enum', name: 'E', text: '' }, { kind: 'class', name: 'a', text: '' }];
  const { project, left } = addModel(w, { model: 'Shop', files, left: ['one form'] }, 'x');
  assert.deepEqual([project.name, w.children(project.id).map((i) => i.name), w.files(project.id).length], ['Shop2', ['Classes', 'Enums'], 2]);
  assert.deepEqual(left, ['one form', 'one object with a name that is there already (a)']);
  assert.deepEqual([looksLikeFo(['a/AxClass/B.xml']), looksLikeFo(['a.xpp', 'b.xml']), looksLikeFo(['a.txt'])], [true, false, false]);
});

test('a real project goes in and out without a change', { skip: existsSync(METADATA) ? false : 'The vendor project is a repository of its own and is not on this computer.' }, () => {
  const all = readdirSync(METADATA, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
  const { files, left } = readModel(all.map((f) => ({ path: `${f.parentPath.slice(METADATA.length + 1)}/${f.name}`, bytes: new Uint8Array(readFileSync(join(f.parentPath, f.name))) })));
  assert.ok(files.length >= 14 && !left.some((l) => l.includes('cannot be read')));
  assert.deepEqual(writeModel('Mine', files).left, []);
  const again = back(files);
  for (const file of files) assert.deepEqual(again.find((f) => f.name === file.name && f.kind === file.kind), file);
});
