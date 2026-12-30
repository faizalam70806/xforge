// [PreHandlerFor], [PostHandlerFor], [DataEventHandler] and the handlers for the events of a form. For each method that has handlers, this file writes X++ code
// that calls them: an extension with Chain of Command around a method, and a static class for the events of a table.

import type { Attribute, ClassDecl, MethodDecl } from '../ast.ts';
import { BUILTINS } from '../builtins.ts';
import type { FileUnit } from '../checker.ts';
import { findAttribute, nameArgument, systemAttribute, systemMember } from '../classes.ts';
import type { DiagnosticBag, SourceFile } from '../source.ts';
import { typeName } from '../types.ts';

export const HANDLER_FILE = 'system:handlers';
/** The class that raises the events of a table. */
export const eventsOf = (table: string): string => `PlaygroundEventsOf${table}`;

interface Handler {
  /** Class::method, ready for a call. */
  call: string;
  attribute: Attribute;
  bag: DiagnosticBag;
}

interface Around {
  owner: string;
  isTable: boolean;
  method: string;
  isStatic: boolean;
  before: Handler[];
  after: Handler[];
}

/** The events with -ing and -ed around a method of a table, and the parameters of that method. */
const EVENTS: Record<string, { before: string; after: string; parameters: string; returns: string; args: string }> = {
  insert: { before: 'Inserting', after: 'Inserted', parameters: '', returns: 'void', args: 'DataEventArgs' },
  update: { before: 'Updating', after: 'Updated', parameters: '', returns: 'void', args: 'DataEventArgs' },
  delete: { before: 'Deleting', after: 'Deleted', parameters: '', returns: 'void', args: 'DataEventArgs' },
  initValue: { before: 'InitializingRecord', after: 'InitializedRecord', parameters: '', returns: 'void', args: 'DataEventArgs' },
  validateWrite: { before: 'ValidatingWrite', after: 'ValidatedWrite', parameters: '', returns: 'boolean', args: 'ValidateEventArgs' },
  validateDelete: { before: 'ValidatingDelete', after: 'ValidatedDelete', parameters: '', returns: 'boolean', args: 'ValidateEventArgs' },
  validateField: { before: 'ValidatingField', after: 'ValidatedField', parameters: 'FieldId _field', returns: 'boolean', args: 'ValidateFieldEventArgs' },
  modifiedField: { before: 'ModifyingField', after: 'ModifiedField', parameters: 'FieldId _field', returns: 'void', args: 'ModifyFieldEventArgs' },
};

/**
 * The events of a form that have a method of the same meaning: an event with -ing runs before the method, the other ones after it.
 * The names come from public code of Dynamics 365. Whether a handler runs before or after code behind super() in the form itself is unverified.
 */
const FORM_EVENTS: Record<string, { type: string; sender: string; args: string; events: Record<string, [method: string, isAfter: boolean]> }> = {
  FormEventHandler: {
    type: 'formeventtype', sender: 'xformrun', args: 'FormEventArgs',
    events: { Initializing: ['init', false], Initialized: ['init', true], PostRun: ['run', true], Closing: ['close', false] },
  },
  FormDataSourceEventHandler: {
    type: 'formdatasourceeventtype', sender: 'formdatasource', args: 'FormDataSourceEventArgs',
    events: {
      Initialized: ['init', true], Activated: ['active', true], Creating: ['create', false], Created: ['create', true], InitValue: ['initValue', true], Writing: ['write', false], Written: ['write', true],
      Deleting: ['delete', false], Deleted: ['delete', true], QueryExecuting: ['executeQuery', false], QueryExecuted: ['executeQuery', true],
    },
  },
  FormControlEventHandler: { type: 'formcontroleventtype', sender: 'formcontrol', args: 'FormControlEventArgs', events: { Clicked: ['clicked', true] } },
};
/** The methods of forms with parameters or a result. */
const FORM_METHODS: Record<string, { returns: string; parameter?: [type: string, name: string] }> = { active: { returns: 'int' }, create: { returns: 'void', parameter: ['boolean', '_append'] } };

interface FormHandler {
  /** What ExtensionOf needs, such as formStr(Orders). */
  target: string;
  method: string;
  isAfter: boolean;
  args: string;
  handler: Handler;
}

export interface Generated {
  file: SourceFile;
  /** Puts what is wrong with the written code where the handlers are. */
  report(bag: DiagnosticBag): void;
}

export function writeHandlers(units: FileUnit[]): Generated | undefined {
  const around = new Map<string, Around>();
  const events = new Map<string, Map<string, { before: Handler[]; after: Handler[] }>>();
  const all: Handler[] = [];
  const onForms: FormHandler[] = [];
  type Owner = Pick<ClassDecl, 'name' | 'methods'>;
  // The file of a table can be without any code.
  const classesOf = (u: FileUnit): Owner[] => (u.table && !u.ast.classes.length ? [{ name: u.name, methods: [] }] : u.ast.classes);
  const classes = new Map(units.flatMap((u) => classesOf(u).map((c): [string, { decl: Owner; unit: FileUnit }] => [(u.table ? u.name : c.name).toLowerCase(), { decl: c, unit: u }])));

  for (const { ast, bag } of units) {
    for (const cls of ast.classes) {
      for (const method of cls.methods) {
        for (const [name, kind] of Object.entries(FORM_EVENTS)) {
          for (const attribute of method.attributes.filter((a) => systemAttribute(a.name) === name)) {
            const wrong = (message: string): void => bag.add('name', message, attribute.start, attribute.end);
            const [place, type] = attribute.args;
            const by = { FormEventHandler: 'formstr', FormDataSourceEventHandler: 'formdatasourcestr', FormControlEventHandler: 'formcontrolstr' }[name];
            const target = nameArgument(place);
            if (!target || target.by !== by || type?.k !== 'staticMember' || type.cls.toLowerCase() !== kind.type) {
              wrong(`${name} needs ${{ formstr: 'formStr(Orders) and a value such as FormEventType::Initialized', formdatasourcestr: 'formDataSourceStr(Orders, SalesTable) and a value such as FormDataSourceEventType::Activated', formcontrolstr: 'formControlStr(Orders, PostButton) and FormControlEventType::Clicked' }[by!]}.`);
              continue;
            }
            const event = Object.entries(kind.events).find(([e]) => e.toLowerCase() === type.name.toLowerCase())?.[1];
            if (!event) {
              bag.unsupported(`${type.cls}::${type.name}`, type.start, type.end);
              continue;
            }
            const [sender, args] = method.params.map((p) => p.type.name.toLowerCase());
            if (method.params.length !== 2 || sender !== kind.sender || args !== kind.args.toLowerCase()) {
              wrong(`${method.name} needs two parameters: ${{ xformrun: 'xFormRun', formdatasource: 'FormDataSource', formcontrol: 'FormControl' }[kind.sender]} sender, ${kind.args} e.`);
              continue;
            }
            const isStatic = method.modifiers.includes('static');
            const own = nameArgument(findAttribute(cls.attributes, 'ExtensionOf')?.args[0]);
            if (!isStatic && (own?.by !== 'formstr' || own.name.toLowerCase() !== target.name.toLowerCase())) {
              wrong(`A method with ${name} must be static, or belong to an extension of the form ${target.name}.`);
              continue;
            }
            const handler: Handler = { call: isStatic ? `${cls.name}::${method.name}` : `element.${method.name}`, attribute, bag };
            onForms.push({ target: bag.file.text.slice(place.start, place.end), method: event[0], isAfter: event[1], args: kind.args, handler });
            all.push(handler);
          }
        }
        for (const name of ['PreHandlerFor', 'PostHandlerFor', 'DataEventHandler'] as const) {
          const attribute = findAttribute(method.attributes, name);
          if (!attribute) continue;
          const wrong = (message: string): void => bag.add('name', message, attribute.start, attribute.end);
          if (!method.modifiers.includes('static')) {
            wrong(`A method with ${name} must be static.`);
            continue;
          }
          const handler: Handler = { call: `${cls.name}::${method.name}`, attribute, bag };
          const target = nameArgument(attribute.args[0]);
          const found = target && classes.get(target.name.toLowerCase());
          if (name === 'DataEventHandler') {
            const [, type] = attribute.args;
            if (target?.by !== 'tablestr' || type?.k !== 'staticMember' || type.cls.toLowerCase() !== 'dataeventtype') {
              wrong('DataEventHandler needs tableStr(CustTable) and a value such as DataEventType::Inserted.');
              continue;
            }
            if (!found?.unit.table) {
              wrong(`The table ${target.name} does not exist in this project. If it belongs to Dynamics 365, it is not supported yet.`);
              continue;
            }
            const event = Object.entries(EVENTS).find(([, e]) => [e.before, e.after].some((x) => x.toLowerCase() === type.name.toLowerCase()));
            if (!event) {
              bag.unsupported(`DataEventType::${type.name}`, type.start, type.end);
              continue;
            }
            if (method.params.length !== 2) {
              wrong(`${method.name} needs two parameters: Common sender, DataEventArgs e.`);
              continue;
            }
            const table = found.unit.name;
            const list = events.get(table) ?? events.set(table, new Map()).get(table)!;
            const place = list.get(event[0]) ?? list.set(event[0], { before: [], after: [] }).get(event[0])!;
            (event[1].before.toLowerCase() === type.name.toLowerCase() ? place.before : place.after).push(handler);
            all.push(handler);
            continue;
          }
          const member = nameArgument(attribute.args[1], 1);
          if (!target || !member || !/^(table|class)str$/.test(target.by) || !/^(table)?(static)?methodstr$/.test(member.by)) {
            wrong(`${name} needs classStr(Shop) and methodStr(Shop, sell).`);
            continue;
          }
          if (!found) {
            wrong(`The class ${target.name} does not exist in this project. If it belongs to Dynamics 365, it is not supported yet.`);
            continue;
          }
          if (method.params.length !== 1 || method.params[0].type.name.toLowerCase() !== 'xppprepostargs') {
            wrong(`${method.name} needs exactly this parameter: XppPrePostArgs args.`);
            continue;
          }
          const key = `${target.name}.${member.name}`.toLowerCase();
          const entry = around.get(key) ?? around.set(key, {
            owner: found.unit.table ? found.unit.name : found.decl.name, isTable: Boolean(found.unit.table), method: member.name, isStatic: member.by.includes('static'), before: [], after: [],
          }).get(key)!;
          (name === 'PreHandlerFor' ? entry.before : entry.after).push(handler);
          all.push(handler);
        }
      }
    }
  }
  if (!all.length) return undefined;

  const byOwner = new Map<string, Around[]>();
  for (const a of around.values()) byOwner.set(a.owner, [...(byOwner.get(a.owner) ?? []), a]);
  const parts: string[] = [];
  for (const [owner, list] of byOwner) {
    const methods = list.flatMap((a) => {
      const { decl } = classes.get(owner.toLowerCase())!;
      const text = wrap(a, decl);
      if (!text) for (const h of [...a.before, ...a.after]) h.bag.add('name', `${owner} has no ${a.isStatic ? 'static ' : ''}method ${a.method}.`, h.attribute.start, h.attribute.end);
      return text ?? [];
    });
    parts.push(`[ExtensionOf(${list[0].isTable ? 'tableStr' : 'classStr'}(${owner}))]\nfinal class ${owner}PlaygroundHandlers_Extension\n{\n${methods.join('\n')}}\n`);
  }
  for (const [table, list] of events) parts.push(`static class ${eventsOf(table)}\n{\n${[...list].map(([method, h]) => raise(table, method, h)).join('\n')}}\n`);
  const byTarget = new Map<string, FormHandler[]>();
  for (const h of onForms) {
    const key = h.target.toLowerCase().replace(/\s+/g, '');
    byTarget.set(key, [...(byTarget.get(key) ?? []), h]);
  }
  for (const list of byTarget.values()) {
    const methods = [...new Set(list.map((h) => h.method))].map((method) => {
      const { returns, parameter } = FORM_METHODS[method] ?? { returns: 'void' };
      const calls = (isAfter: boolean): string => list.filter((h) => h.method === method && h.isAfter === isAfter).map((h) => `        ${h.handler.call}(this, new ${h.args}());\n`).join('');
      const next = `next ${method}(${parameter?.[1] ?? ''});`;
      if (method === 'write' || method === 'delete') {
        // A row that is not valid is not written, and somebody can say no to the question before a row goes.
        return `    public void ${method}()\n    {\n        int playgroundBefore = this.playgroundChanges();\n${calls(false)}        ${next}\n        if (this.playgroundChanges() == playgroundBefore)\n        {\n            return;\n        }\n${calls(true)}    }\n`;
      }
      return `    public ${returns} ${method}(${parameter?.join(' ') ?? ''})\n    {\n${calls(false)}        ${returns === 'void' ? next : `${returns} playgroundResult = ${next}`}\n${calls(true)}${returns === 'void' ? '' : '        return playgroundResult;\n'}    }\n`;
    });
    parts.push(`[ExtensionOf(${list[0].target})]\nfinal class PlaygroundFormEvents${parts.length}_Extension\n{\n${methods.join('\n')}}\n`);
  }
  return {
    file: { id: HANDLER_FILE, name: 'handlers', text: parts.join('\n') },
    report: (bag) => {
      for (const { message } of bag.items.slice(0, 1)) for (const h of all) h.bag.add('unsupported', `This handler cannot run: ${message}`, h.attribute.start, h.attribute.end);
    },
  };
}

/** The method as it stands in the code, or one that every table has. */
function signature(a: Around, decl: Pick<ClassDecl, 'methods'>): { returns: string; parameters: { type: string; name: string }[] } | undefined {
  const own: MethodDecl | undefined = decl.methods.find((m) => m.name.toLowerCase() === a.method.toLowerCase());
  const type = (t: MethodDecl['returns']): string => (t.length ? `${t.name} ${t.length}` : t.name);
  if (own && own.modifiers.includes('static') === a.isStatic && !own.params.some((p) => p.isArray)) {
    return { returns: type(own.returns), parameters: own.params.map((p) => ({ type: type(p.type), name: p.name })) };
  }
  const index = a.isTable && !a.isStatic ? systemMember('Common', a.method) : undefined;
  if (index === undefined) return undefined;
  const { returns, params } = BUILTINS[index];
  if (typeof returns === 'function' || params.some((p) => !p.type || p.optional)) return undefined;
  return { returns: typeName(returns), parameters: params.map((p) => ({ type: typeName(p.type!), name: p.name })) };
}

function wrap(a: Around, decl: Pick<ClassDecl, 'methods'>): string | undefined {
  const found = signature(a, decl);
  if (!found) return undefined;
  const { returns, parameters } = found;
  const isVoid = returns.toLowerCase() === 'void';
  const next = `next ${a.method}(${parameters.map((p) => p.name).join(', ')})`;
  const lines = [
    `XppPrePostArgs playgroundArgs = new XppPrePostArgs(${a.isStatic || a.isTable ? '' : 'this'});`,
    ...(a.isTable && !a.isStatic ? ['playgroundArgs.playgroundRecord(this);'] : []),
    ...parameters.map((p) => `playgroundArgs.playgroundAdd('${p.name}', ${p.name});`),
    ...a.before.map((h) => `${h.call}(playgroundArgs);`),
    ...(a.before.length ? parameters.map((p) => `${p.name} = playgroundArgs.getArg('${p.name}');`) : []),
    isVoid ? `${next};` : `${returns} playgroundResult = ${next};`,
    ...(isVoid ? [] : ['playgroundArgs.setReturnValue(playgroundResult);']),
    ...a.after.map((h) => `${h.call}(playgroundArgs);`),
    ...(isVoid ? [] : ['return playgroundArgs.getReturnValue();']),
  ];
  return `    public ${a.isStatic ? 'static ' : ''}${returns} ${a.method}(${parameters.map((p) => `${p.type} ${p.name}`).join(', ')})\n    {\n${lines.map((l) => `        ${l}\n`).join('')}    }\n`;
}

function raise(table: string, method: string, { before, after }: { before: Handler[]; after: Handler[] }): string {
  const { parameters, returns, args } = EVENTS[method];
  const isCheck = returns === 'boolean';
  const passed = parameters ? ', _field' : '';
  const make = (name: string): string[] => [`${args} ${name} = new ${args}();`, ...(parameters ? [`${name}.parmFieldId(_field);`] : [])];
  const lines = [
    ...(before.length ? [...make('playgroundBefore'), ...(isCheck ? ['playgroundBefore.parmValidateResult(true);'] : []), ...before.map((h) => `${h.call}(_record, playgroundBefore);`)] : []),
    // Public code sets the result here too, but no source tells whether the check that follows takes it.
    ...(before.length && isCheck ? [`if (!playgroundBefore.parmValidateResult()) PlaygroundTools::refuse('parmValidateResult(false) in a handler for ${EVENTS[method].before}. Use ${EVENTS[method].after}');`] : []),
    isCheck ? `boolean playgroundResult = _record.playgroundRaw('${method}'${passed});` : `_record.playgroundRaw('${method}'${passed});`,
    ...(after.length
      ? [...make('playgroundAfter'), ...(isCheck ? ['playgroundAfter.parmValidateResult(playgroundResult);'] : []), ...after.map((h) => `${h.call}(_record, playgroundAfter);`),
        ...(isCheck ? ['playgroundResult = playgroundAfter.parmValidateResult();'] : [])]
      : []),
    ...(isCheck ? ['return playgroundResult;'] : []),
  ];
  return `    public static ${returns} ${method}(${table} _record${parameters ? `, ${parameters}` : ''})\n    {\n${lines.map((l) => `        ${l}\n`).join('')}    }\n`;
}
