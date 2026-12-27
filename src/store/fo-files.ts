// The files of Dynamics 365 F&O: one XML file for each class, enum and table, in folders such as AxClass.
// The structure follows the files of a real project. No F&O environment has read what this writes.

import { readEnumFile, writeEnumFile } from '../engine/enums.ts';
import { tokenize, type Token } from '../engine/lexer.ts';
import { readLabels, writeLabels } from '../engine/labels.ts';
import { DiagnosticBag } from '../engine/source.ts';
import { readDesign, splitTableFile, TABLE_KINDS, RELATION, relationOf, VALID_FROM, VALID_TO, writeTableFile, type FieldDesign, type IndexDesign, type TableDesign } from '../engine/tables.ts';
import { EXTENDED_TYPES, isExtended } from '../engine/types.ts';
import { isClassName, NameProblem, type FileKind, type Item, type Workspace } from './workspace.ts';
import { cdata, child, childrenOf, encode, readXml, valueOf, type Element } from './xml.ts';
import type { Entry } from './zip.ts';

export interface FoFile {
  kind: FileKind;
  name: string;
  text: string;
}

export interface Imported {
  /** The name of the model, when the folders tell it. */
  model?: string;
  files: FoFile[];
  /** What the playground does not have, in plain words. */
  left: string[];
}

const MAX_OBJECTS = 3_000;
/** What else can be in a model, as people call it. */
const KINDS: Record<string, string> = {
  AxForm: 'form', AxFormExtension: 'form extension', AxDataEntityView: 'data entity', AxView: 'view', AxQuery: 'query', AxMap: 'map', AxMenu: 'menu', AxMenuExtension: 'menu extension',
  AxMenuItemAction: 'menu item', AxMenuItemDisplay: 'menu item', AxMenuItemOutput: 'menu item', AxReport: 'report', AxSecurityDuty: 'security object', AxSecurityPrivilege: 'security object',
  AxSecurityRole: 'security object', AxTableExtension: 'table extension', AxEnumExtension: 'enum extension', AxEdt: 'extended data type', AxEdtExtension: 'extended data type', AxLabelFile: 'label file in another language',
};
const some = (list: string[]): string => list.slice(0, 3).join(', ') + (list.length > 3 ? ', …' : '');
const plural = (n: number, word: string): string => (n === 1 ? `one ${word}` : `${n} ${word.replace(/y$/, 'ie')}s`);

// ---- from F&O

/** Reads the files of one or more models. */
export function readModel(entries: Entry[]): Imported {
  const labels: FoFile[] = [];
  const edts = new Map<string, Element>();
  const objects: { path: string; xml: Element }[] = [];
  const damaged: string[] = [];
  for (const { path, bytes } of entries) {
    const [, name] = /(?:^|\/)([A-Za-z_]\w*)\.en-us\.label\.txt$/i.exec(path) ?? [];
    if (name) labels.push({ kind: 'label', name, text: writeLabels(readLabels(new TextDecoder().decode(bytes))) });
    if (!/\.xml$/i.test(path)) continue;
    const xml = readXml(new TextDecoder().decode(bytes));
    if (!xml) damaged.push(path.split('/').at(-1)!);
    else if (/^Ax[A-Z]/.test(xml.name) && xml.name !== 'AxModelInfo') objects.push({ path, xml });
    if (xml?.name === 'AxEdt') edts.set((valueOf(xml, 'Name') ?? '').toLowerCase(), xml);
  }
  const files: FoFile[] = [];
  const hasLabels = (xml: Element): boolean => /[_.]en-us$/i.test(valueOf(xml, 'Name') ?? '') && labels.some((f) => f.name.toLowerCase() === valueOf(xml, 'LabelFileId')?.toLowerCase());
  const others = new Map<string, number>();
  const lost = new Set<string>();
  const unknown = new Set<string>();
  for (const { xml } of objects.slice(0, MAX_OBJECTS)) {
    const name = valueOf(xml, 'Name') ?? '';
    if (['AxClass', 'AxInterface', 'AxEnum', 'AxTable'].includes(xml.name) && !isClassName(name)) damaged.push(name || xml.name);
    else if (xml.name === 'AxClass' || xml.name === 'AxInterface') files.push({ kind: 'class', name, text: readCode(xml, `class ${name}\n{\n}`) });
    else if (xml.name === 'AxEnum') files.push({ kind: 'enum', name, text: readEnum(xml) });
    else if (xml.name === 'AxTable') files.push({ kind: 'table', name, text: readTable(xml, edts, lost, unknown) });
    else if (xml.name !== 'AxLabelFile' || !hasLabels(xml)) {
      const what = KINDS[xml.name] ?? xml.name;
      others.set(what, (others.get(what) ?? 0) + 1);
    }
  }
  const left = [
    ...[...others].map(([what, n]) => plural(n, what)),
    ...lost,
    ...(unknown.size ? [`the names of ${plural(unknown.size, 'data type')} (${some([...unknown])}). The fields have the plain type`] : []),
    ...(damaged.length ? [`${plural(damaged.length, 'file')} that cannot be read (${some(damaged)})`] : []),
    ...(objects.length > MAX_OBJECTS ? [`${objects.length - MAX_OBJECTS} more objects. The playground takes ${MAX_OBJECTS.toLocaleString('en')} at once`] : []),
  ];
  const first = objects.find(({ xml }) => ['AxClass', 'AxInterface', 'AxEnum', 'AxTable'].includes(xml.name));
  return { model: first?.path.split('/').slice(0, -1).filter((part) => !/^Ax[A-Z]/.test(part)).at(-1), files: [...files, ...labels], left };
}

/** Puts the methods into the braces of the declaration, as Visual Studio shows them. */
function readCode(xml: Element, empty: string): string {
  const source = child(xml, 'SourceCode');
  const clean = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd();
  const declaration = clean(child(source, 'Declaration')?.text ?? '') || empty;
  const methods = childrenOf(source, 'Methods', 'Method').map((m) => indented(clean(child(m, 'Source')?.text ?? ''))).filter((m) => m.trim());
  const end = tokensOf(declaration).findLast((t) => t.word === '}')?.start ?? declaration.length;
  const head = declaration.slice(0, end).trimEnd();
  return `${[head + (head.endsWith('{') || !methods.length ? '' : '\n'), methods.join('\n\n'), declaration.slice(end)].filter((part) => part !== '').join('\n')}\n`;
}

const tokensOf = (text: string): Token[] => tokenize(text, new DiagnosticBag({ id: '', name: '', text })).tokens.filter((t) => t.kind !== 'eof');

/** Moves a method so that it starts four blanks from the left. The lines of a long text stay as they are. */
function indented(method: string, by = 4): string {
  const lines = method.split('\n');
  const has = lines[0].length - lines[0].trimStart().length;
  if (has === by || lines[0].startsWith('\t')) return method;
  const starts = [0];
  for (const line of lines) starts.push(starts.at(-1)! + line.length + 1);
  const texts = tokensOf(method).filter((t) => t.kind === 'str' && method.slice(t.start, t.end).includes('\n'));
  return lines
    .map((line, i) => {
      if (!line.trim() || texts.some((t) => t.start < starts[i] && starts[i] < t.end)) return line;
      return by > has ? ' '.repeat(by - has) + line : line.slice(Math.min(has - by, line.length - line.trimStart().length));
    })
    .join('\n');
}

function readEnum(xml: Element): string {
  const values = childrenOf(xml, 'EnumValues', 'AxEnumValue');
  // F&O leaves a 0 out. When no element has a number, their order counts.
  const hasNumbers = values.some((v) => child(v, 'Value'));
  return writeEnumFile({
    extensible: /^true$/i.test(valueOf(xml, 'IsExtensible') ?? ''),
    elements: values.map((v, i) => ({ name: valueOf(v, 'Name') ?? '', label: valueOf(v, 'Label') ?? '', value: hasNumbers ? Number(valueOf(v, 'Value') ?? 0) : i })),
  });
}

const BASE_TYPES: Record<string, string> = { String: 'str', Int: 'int', Int64: 'int64', Real: 'real', Date: 'date', UtcDateTime: 'utcdatetime', Guid: 'guid', Container: 'container', Time: 'int', Enum: 'NoYes' };
const typeOf = (element: Element, start: string): string => (element.attributes['i:type'] ?? '').replace(start, '');
const isYes = (element: Element, name: string): boolean => valueOf(element, name)?.toLowerCase() === 'yes';

/** The type of a field as the playground writes it. A type that it does not know becomes the one that it is made of. */
function fieldType(field: Element, edts: Map<string, Element>, unknown: Set<string>): string {
  const base = typeOf(field, 'AxTableField');
  const named = valueOf(field, 'ExtendedDataType');
  if (named && isExtended(named)) return named;
  if (named) unknown.add(named);
  let enumType = valueOf(field, 'EnumType');
  let size = valueOf(field, 'StringSize');
  const seen = new Set<string>();
  for (let name = named; name && !seen.has(name.toLowerCase()); ) {
    seen.add(name.toLowerCase());
    const edt = edts.get(name.toLowerCase());
    enumType ??= valueOf(edt, 'EnumType');
    size ??= valueOf(edt, 'StringSize');
    name = valueOf(edt, 'Extends');
    if (name && isExtended(name)) return name;
  }
  if (base === 'Enum') return enumType ?? 'NoYes';
  // A text without a size has 10 characters in F&O.
  return base === 'String' ? `str ${Number(size) > 0 ? size : 10}` : (BASE_TYPES[base] ?? 'str 10');
}

function readTable(xml: Element, edts: Map<string, Element>, lost: Set<string>, unknown: Set<string>): string {
  if (child(xml, 'Relations')?.children.length) lost.add('the relations of tables');
  if (child(xml, 'DeleteActions')?.children.length) lost.add('the delete actions of tables');
  if (childrenOf(xml, 'FieldGroups', 'AxTableFieldGroup').some((g) => child(g, 'Fields')?.children.length)) lost.add('the field groups of tables');
  const [base, relation] = [valueOf(xml, 'Extends'), valueOf(xml, 'InstanceRelationType')];
  const periods = /^(date|utcdatetime)$/i.exec(valueOf(xml, 'ValidTimeStateFieldType') ?? '')?.[0].toLowerCase();
  const key = childrenOf(xml, 'Indexes', 'AxTableIndex').find((x) => isYes(x, 'ValidTimeStateKey'));
  const mode = valueOf(key, 'ValidTimeStateMode')?.toLowerCase();
  if (periods && !mode) lost.add('whether the validity periods of a table can have gaps, because the file does not say it');
  const fields = childrenOf(xml, 'Fields', 'AxTableField').map((f): FieldDesign => ({ name: valueOf(f, 'Name') ?? '', type: fieldType(f, edts, unknown), label: valueOf(f, 'Label') ?? '', mandatory: isYes(f, 'Mandatory') }));
  // F&O adds these two fields itself.
  if (periods) for (const name of [VALID_FROM, VALID_TO]) if (!fields.some((f) => f.name.toLowerCase() === name.toLowerCase())) fields.push({ name, type: periods, label: '', mandatory: true });
  return writeTableFile(readCode(xml, `public class ${valueOf(xml, 'Name')} extends common\n{\n}`), {
    label: valueOf(xml, 'Label') ?? '',
    type: TABLE_KINDS.find((k) => k.toLowerCase() === valueOf(xml, 'TableType')?.toLowerCase()) ?? 'Regular',
    company: valueOf(xml, 'SaveDataPerCompany')?.toLowerCase() !== 'no',
    created: isYes(xml, 'CreatedDateTime') || isYes(xml, 'CreatedBy'),
    modified: isYes(xml, 'ModifiedDateTime') || isYes(xml, 'ModifiedBy'),
    ...(base ? { extends: base } : {}),
    ...(isYes(xml, 'Abstract') ? { abstract: true } : {}),
    ...(relation && relation !== RELATION ? { relation } : {}),
    ...(periods ? { periods: { type: periods === 'date' ? 'Date' : 'UtcDateTime', index: valueOf(key, 'Name') ?? '', gaps: mode !== 'nogap' } } : {}),
    fields,
    // F&O writes only what is not the standard. Without the property, an index is unique.
    indexes: childrenOf(xml, 'Indexes', 'AxTableIndex').map((x) => ({
      name: valueOf(x, 'Name') ?? '', unique: !isYes(x, 'AllowDuplicates'), fields: childrenOf(x, 'Fields', 'AxTableIndexField').map((f) => valueOf(f, 'DataField') ?? ''),
    })),
  });
}

/** Could these be files of F&O? */
export const looksLikeFo = (paths: string[]): boolean => paths.some((p) => /\.xml$/i.test(p)) && !paths.some((p) => /\.(xpp|sql|enum\.json)$/i.test(p));

const FOLDERS: Partial<Record<FileKind, string>> = { class: 'Classes', enum: 'Enums', table: 'Tables', label: 'Labels' };

/** Makes a project out of a model, with the folders that developers know from Visual Studio. */
export function addModel(workspace: Workspace, { model, files, left }: Imported, fallback: string): { project: Item; left: string[] } {
  const create = (name: string): Item => workspace.create('project', workspace.freeName('project', name, null), null);
  let project: Item;
  try {
    project = create((model ?? fallback).trim().slice(0, 70) || 'Model');
  } catch (e) {
    if (!(e instanceof NameProblem)) throw e;
    project = create('Model');
  }
  const folders = new Map<FileKind, string>();
  const isMixed = new Set(files.map((f) => f.kind)).size > 1;
  const twice: string[] = [];
  for (const { kind, name, text } of files) {
    if (isMixed && !folders.has(kind)) folders.set(kind, workspace.create('folder', FOLDERS[kind]!, project.id).id);
    try {
      workspace.create(kind, name, folders.get(kind) ?? project.id, text);
    } catch (e) {
      if (!(e instanceof NameProblem)) throw e;
      twice.push(name);
    }
  }
  return { project, left: twice.length ? [...left, `${plural(twice.length, 'object')} with a name that is there already (${some(twice)})`] : left };
}

// ---- to F&O

export interface Exported {
  entries: { path: string; text: string }[];
  /** Files that cannot go along, each with the reason. */
  left: string[];
}

const NOTE = `These files come from XFORGE++, a learning tool. It is not Microsoft's compiler.
Nobody has tested them in Dynamics 365 F&O. Build them there and look at the messages.

1. Copy the folders AxClass, AxEnum, AxTable and AxLabelFile into the folder of your own model.
2. In Visual Studio, refresh the models, add the objects to your project and build it.

A table that is in your model already has more than the file here: relations, field groups, delete actions.
Do not replace it. Copy only what you have changed.
`;

/** Makes the XML files for a project. */
export function writeModel(name: string, files: FoFile[]): Exported {
  const entries: Exported['entries'] = [];
  const left: string[] = [];
  const add = (kind: string, own: string, body: string, note = ''): void => {
    entries.push({ path: `${name}/${kind}/${own}.xml`, text: `<?xml version="1.0" encoding="utf-8"?>\n<${kind} xmlns:i="http://www.w3.org/2001/XMLSchema-instance"${note}>\n\t<Name>${own}</Name>\n${body}</${kind}>\n` });
  };
  for (const file of files) {
    if (file.kind === 'sql') left.push(`${file.name}: F&O has no files for SQL scripts`);
    else if (file.kind === 'text') left.push(`${file.name}: a text file is no object of F&O`);
    else if (file.kind === 'form') left.push(`${file.name}: a form of the playground is much simpler than one of F&O. Make the form there, and copy the code of its methods`);
    else if (file.kind === 'label') {
      const [folder, content] = [`${name}/AxLabelFile`, `${file.name}.en-US.label.txt`];
      entries.push({ path: `${folder}/LabelResources/en-US/${content}`, text: `\ufeff${file.text}` });
      add('AxLabelFile', `${file.name}_en-US`, `\t<LabelContentFileName>${content}</LabelContentFileName>\n\t<LabelFileId>${file.name}</LabelFileId>\n\t<RelativeUriInModelStore>${name}\\${name}\\AxLabelFile\\LabelResources\\en-US\\${content}</RelativeUriInModelStore>\n`);
    } else if (file.kind === 'enum') {
      const info = readEnumFile(file.text);
      if (info) add('AxEnum', file.name, enumXml(info));
      else left.push(`${file.name}: the file is damaged`);
    } else {
      const { code, design } = file.kind === 'table' ? splitTableFile(file.text) : { code: file.text, design: '' };
      const parts = splitCode(code, file.name);
      if (typeof parts === 'string') left.push(`${file.name}: ${parts}`);
      else if (file.kind === 'class') for (const part of parts) add('AxClass', part.name, sourceXml(part));
      else {
        const table = readDesign(design);
        if (table?.view) left.push(`${file.name}: views are not written for F&O yet`);
        else if (table && parts[0]) add('AxTable', file.name, sourceXml(parts[0]) + tableXml(table));
        else left.push(`${file.name}: the file is damaged`);
      }
    }
  }
  entries.push({ path: `${name}/READ ME.txt`, text: NOTE });
  return { entries, left };
}

interface CodeParts {
  name: string;
  declaration: string;
  methods: { name: string; source: string }[];
}

/**
 * Takes a file apart into its classes and their methods. Gives back the reason when that does not work.
 * It looks only at the braces, so that code goes along that the playground cannot run.
 */
function splitCode(text: string, fileName: string): CodeParts[] | string {
  const tokens = tokensOf(text);
  const usings: string[] = [];
  const classes: CodeParts[] = [];
  let from = 0;
  let at = 0;
  while (at < tokens.length) {
    if (tokens[at].word === 'using' && tokens[at + 1]?.word !== '(') {
      const first = tokens[at].start;
      while (tokens[at] && tokens[at].word !== ';') at++;
      from = tokens[at]?.end ?? text.length;
      usings.push(text.slice(first, from));
      at++;
      continue;
    }
    let head = at;
    while (tokens[head]?.word === '[') {
      head = after(tokens, head);
      if (!head) return OPEN;
    }
    while (MODIFIERS.has(tokens[head]?.word)) head++;
    if (tokens[head]?.word !== 'class' && tokens[head]?.word !== 'interface') break;
    while (tokens[head] && tokens[head].word !== '{') head++;
    const end = after(tokens, head);
    if (!end) return 'a { or a } is missing';
    const parts = splitClass(text, tokens.slice(at, end), head - at, from);
    if (typeof parts === 'string') return parts;
    classes.push(parts);
    from = tokens[end - 1].end;
    at = end;
  }
  const uses = usings.length ? `${usings.join('\n')}\n\n` : '';
  if (classes.length) {
    if (at < tokens.length) return 'it has a class and statements outside of it';
    // What stands below the last class goes along with it.
    classes.at(-1)!.declaration += text.slice(from).trimEnd();
    return classes.map((c) => ({ ...c, declaration: uses + c.declaration }));
  }
  if (at === tokens.length) return 'it is empty';
  // F&O starts only a class with main.
  const name = isClassName(fileName) ? fileName : fileName.replace(/\W+/g, '').replace(/^(?=\d|$)/, 'Program');
  const body = indented(text.slice(from).replace(/^(?:[ \t]*\n)+/, '').trimEnd(), 8);
  return [{ name, declaration: `${uses}internal final class ${name}\n{\n}`, methods: [{ name: 'main', source: `    public static void main(Args _args)\n    {\n${body}\n    }` }] }];
}

const MODIFIERS = new Set(['public', 'private', 'protected', 'internal', 'abstract', 'final', 'static']);

/**
 * The place behind the bracket that closes the one at this place, or 0 when it is not closed.
 * For a { only the braces count: a ( that somebody has not closed yet must not reach over the end of its method.
 */
function after(tokens: Token[], at: number): number {
  const isBlock = tokens[at]?.word === '{';
  let depth = 0;
  for (; at < tokens.length; at++) {
    const word = tokens[at].word || ' ';
    if (!isBlock && '{}'.includes(word)) return 0;
    if ((isBlock ? '{' : '([').includes(word)) depth++;
    else if ((isBlock ? '}' : ')]').includes(word) && --depth <= 0) return at + 1;
  }
  return 0;
}

const OPEN = 'a ( or a [ is not closed';

/** Gives back the reason when nobody can say where a member ends, or what it is called. */
function splitClass(text: string, tokens: Token[], open: number, from: number): CodeParts | string {
  const name = tokens[tokens.findIndex((t) => t.word === 'class' || t.word === 'interface') + 1].text;
  if (!isClassName(name)) return 'a class has no name';
  const declaration: string[] = [];
  const methods: CodeParts['methods'] = [];
  /** Up to here, the text has its place. */
  let done = from;
  let at = open + 1;
  while (at < tokens.length - 1) {
    const first = at;
    let called: string | undefined;
    while (tokens[at].word === '[') {
      at = after(tokens, at);
      if (!at) return OPEN;
    }
    // A method has its ( before a = can come. The value of a variable can have a ( too.
    let hasValue = false;
    while (at < tokens.length - 1 && tokens[at].word !== ';' && tokens[at].word !== '{') {
      if (tokens[at].word === '=') hasValue = true;
      if (tokens[at].word === '(' && !hasValue && called === undefined) {
        called = tokens[at - 1].text;
        if (at === first || !/^[A-Za-z_]\w*$/.test(called)) return 'a method has no name';
      }
      at = '(['.includes(tokens[at].word || ' ') ? after(tokens, at) : at + 1;
      if (!at) return OPEN;
    }
    const isBlock = tokens[at].word === '{';
    if (isBlock && called === undefined) return 'it has a { that belongs to no method';
    if (!isBlock && tokens[at].word !== ';') return 'a ; is missing';
    at = isBlock ? after(tokens, at) : at + 1;
    if (called === undefined) continue;
    // The comments in front of a method belong to it. What stands on the line of the member before does not, and neither do macros.
    const before = text.slice(done, tokens[first].start);
    const last = Math.max(0, tokens[first - 1].end - done);
    const macro = [...before.matchAll(/^[ \t]*#.*$/gm)].at(-1);
    const start = Math.max(last, macro ? macro.index + macro[0].length : 0);
    const line = before.indexOf('\n', start);
    const cut = line < 0 ? start : line + 1;
    declaration.push(before.slice(0, cut).trimEnd());
    done = tokens[Math.min(at, tokens.length) - 1].end;
    methods.push({ name: called, source: (before.slice(cut) + text.slice(tokens[first].start, done)).replace(/^(?:[ \t]*\n)+/, '') });
  }
  declaration.push(text.slice(done, tokens.at(-1)!.end));
  return { name, declaration: declaration.filter((part) => part.trim()).map((part) => part.replace(/^(?:[ \t]*\n)+/, '')).join('\n'), methods };
}

const sourceXml = ({ declaration, methods }: CodeParts): string => {
  const list = methods.map((m) => `\t\t\t<Method>\n\t\t\t\t<Name>${m.name}</Name>\n\t\t\t\t<Source>${cdata(`\n${m.source}\n\n`)}</Source>\n\t\t\t</Method>\n`).join('');
  return `\t<SourceCode>\n\t\t<Declaration>${cdata(`\n${declaration}\n`)}</Declaration>\n${list ? `\t\t<Methods>\n${list}\t\t</Methods>\n` : '\t\t<Methods />\n'}\t</SourceCode>\n`;
};

const optional = (tag: string, text: string, tabs = 1): string => (text ? `${'\t'.repeat(tabs)}<${tag}>${encode(text)}</${tag}>\n` : '');

function enumXml({ extensible, elements }: { extensible: boolean; elements: { name: string; label: string; value: number }[] }): string {
  const list = elements.map((e) => `\t\t<AxEnumValue>\n\t\t\t<Name>${encode(e.name)}</Name>\n${optional('Label', e.label, 3)}\t\t\t<Value>${e.value}</Value>\n\t\t</AxEnumValue>\n`).join('');
  return `\t<UseEnumValue>${extensible ? 'No' : 'Yes'}</UseEnumValue>\n${list ? `\t<EnumValues>\n${list}\t</EnumValues>\n` : '\t<EnumValues />\n'}${extensible ? '\t<IsExtensible>true</IsExtensible>\n' : ''}`;
}

const FIELD_KIND: Record<string, string> = { str: 'String', int: 'Int', int64: 'Int64', real: 'Real', date: 'Date', utcdatetime: 'UtcDateTime', guid: 'Guid', container: 'Container', enum: 'Enum' };

function fieldXml({ name, type, label, mandatory }: FieldDesign): string {
  const [word, length] = type.trim().split(/\s+/);
  const extended = EXTENDED_TYPES[word.toLowerCase()];
  const kind = FIELD_KIND[extended?.k ?? word.toLowerCase()] ?? 'Enum';
  const own = kind === 'Enum' && !extended ? optional('EnumType', word, 3) : optional('StringSize', kind === 'String' && !extended ? (length ?? '') : '', 3);
  return `\t\t<AxTableField i:type="AxTableField${kind}">\n\t\t\t<Name>${encode(name)}</Name>\n${extended ? optional('ExtendedDataType', word, 3) : ''}${optional('Label', label, 3)}${mandatory ? optional('Mandatory', 'Yes', 3) : ''}${own}\t\t</AxTableField>\n`;
}

function tableXml(d: TableDesign): string {
  const yes = (tag: string, isOn: boolean): string => (isOn ? `\t<${tag}>Yes</${tag}>\n` : '');
  const list = (tag: string, items: string[]): string => (items.length ? `\t<${tag}>\n${items.join('')}\t</${tag}>\n` : `\t<${tag} />\n`);
  const groups = ['AutoReport', 'AutoLookup', 'AutoIdentification', 'AutoSummary', 'AutoBrowse'].map((g) => `\t\t<AxTableFieldGroup>\n\t\t\t<Name>${g}</Name>\n\t\t\t<Fields />\n\t\t</AxTableFieldGroup>\n`);
  const isKey = (x: IndexDesign): boolean => d.periods?.index.toLowerCase() === x.name.toLowerCase();
  const indexes = d.indexes.map((x) => `\t\t<AxTableIndex>\n\t\t\t<Name>${encode(x.name)}</Name>\n${x.unique ? '' : '\t\t\t<AllowDuplicates>Yes</AllowDuplicates>\n'}${isKey(x) ? `\t\t\t<AlternateKey>Yes</AlternateKey>\n\t\t\t<ValidTimeStateKey>Yes</ValidTimeStateKey>\n\t\t\t<ValidTimeStateMode>${d.periods!.gaps ? 'Gap' : 'NoGap'}</ValidTimeStateMode>\n` : ''}\t\t\t<Fields>\n${x.fields.map((f) => `\t\t\t\t<AxTableIndexField>\n\t\t\t\t\t<DataField>${encode(f)}</DataField>\n\t\t\t\t</AxTableIndexField>\n`).join('')}\t\t\t</Fields>\n\t\t</AxTableIndex>\n`);
  const relation = d.extends ? undefined : relationOf(d);
  return [
    optional('Label', d.label), yes('Abstract', d.abstract === true), yes('CreatedBy', d.created), yes('CreatedDateTime', d.created),
    optional('Extends', d.extends ?? ''), optional('InstanceRelationType', relation?.name ?? ''), yes('ModifiedBy', d.modified), yes('ModifiedDateTime', d.modified),
    d.company ? '' : '\t<SaveDataPerCompany>No</SaveDataPerCompany>\n', yes('SupportInheritance', relation !== undefined || d.extends !== undefined), d.type === 'Regular' ? '' : `\t<TableType>${d.type}</TableType>\n`, optional('ValidTimeStateFieldType', d.periods?.type ?? ''),
    '\t<DeleteActions />\n', list('FieldGroups', groups), list('Fields', d.fields.map(fieldXml)), '\t<FullTextIndexes />\n', list('Indexes', indexes), '\t<Mappings />\n\t<Relations />\n\t<StateMachines />\n',
  ].join('');
}
