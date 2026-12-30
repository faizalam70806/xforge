// Forms: a grid over one table with buttons. A real form of F&O has much more, so these tests only follow Microsoft's pages about the methods.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeFormFile, type FormDesign } from '../src/engine/forms.ts';
import type { Answer } from '../src/engine/library/dialogs.ts';
import { writeTableFile } from '../src/engine/tables.ts';
import { suggest } from '../src/engine/complete.ts';
import { compile, start as startProgram, type Shown } from '../src/engine/engine.ts';
import { Scene } from '../src/engine/insight.ts';
import { applied, rename, usesOfType } from '../src/engine/rename.ts';
import type { SourceFile } from '../src/engine/source.ts';
import { retable, splitFormFile, withPart } from '../src/engine/forms.ts';
import { newFileText } from '../src/samples.ts';
import { addProject, projectEntries } from '../src/store/archive.ts';
import { writeModel } from '../src/store/fo-files.ts';
import { linesOf, Workspace } from '../src/store/workspace.ts';
import { run, type Run } from './helpers.ts';

const FRUIT = writeTableFile(`public class Fruit extends common
{
    public boolean validateWrite()
    {
        boolean ret = super();
        if (ret && this.Price < 0)
        {
            ret = checkFailed("The price must not be negative.");
        }
        return ret;
    }

    public void initValue()
    {
        super();
        this.Price = 1;
    }

    public void modifiedField(FieldId _fieldId)
    {
        super(_fieldId);
        if (_fieldId == fieldNum(Fruit, Name) && !this.Id)
        {
            this.Id = strUpr(subStr(this.Name, 1, 3));
        }
    }
}
`, {
  label: 'Fruit', type: 'Regular', company: true, created: false, modified: false,
  fields: [
    { name: 'Id', type: 'str 10', label: '', mandatory: true }, { name: 'Name', type: 'str 30', label: 'Fruit name', mandatory: false },
    { name: 'Price', type: 'real', label: '', mandatory: false }, { name: 'Fresh', type: 'NoYes', label: '', mandatory: false }, { name: 'Since', type: 'date', label: '', mandatory: false }, { name: 'Boxes', type: 'int', label: '', mandatory: false },
  ],
  indexes: [{ name: 'IdIdx', fields: ['Id'], unique: true }],
});

const DESIGN: FormDesign = {
  caption: 'Fruits', table: 'Fruit', edit: true, create: true, delete: true,
  fields: [{ name: 'Id', label: '', edit: false }, { name: 'Name', label: '', edit: true }, { name: 'Price', label: 'Euro', edit: true }, { name: 'Fresh', label: '', edit: true }, { name: 'Since', label: '', edit: true }],
  buttons: [{ name: 'RaiseButton', text: 'Raise prices' }],
};

const START = `Fruit fruit;
ttsbegin;
fruit.Id = "APP"; fruit.Name = "Apple"; fruit.Price = 2; fruit.insert();
fruit.clear(); fruit.Id = "PEA"; fruit.Name = "Pear"; fruit.Price = 3.5; fruit.Fresh = NoYes::Yes; fruit.Since = 24\\12\\2026; fruit.insert();
ttscommit;
Args args = new Args();
args.name(formStr(Fruits));
FormRun form = classFactory.formRunClass(args);
form.init();
form.run();
form.wait();
info(strFmt("closed %1", form.closedOk()));
fruit = null;
while select fruit { info(strFmt("%1 %2 %3 %4", fruit.Id, fruit.Name, fruit.Price, fruit.Fresh)); }`;

const code = (inside = ''): string => `[Form]
public class Fruits extends FormRun
{
${inside}
}
`;

const act = (button: string, ...values: string[]): Answer => ({ button, values });
const CLOSE = act('close');

function open(form: string, answers: Answer[], design: Partial<FormDesign> = {}, start = START): Run {
  const r = run(start, { 'Fruit.table': FRUIT, 'Fruits.form': writeFormFile(form, { ...DESIGN, ...design }) }, {}, answers);
  assert.deepEqual(r.errors, []);
  return r;
}

test('a form shows the rows of its table and closes', () => {
  const r = open(code(), [CLOSE]);
  assert.equal(r.failure, undefined);
  const [view] = r.views;
  assert.deepEqual([view.title, view.current, view.isNew, view.isChanged, view.canCreate, view.canDelete], ['Fruits', 0, false, false, true, true]);
  assert.deepEqual(view.columns.map((c) => [c.name, c.label, c.isNumber, c.mandatory]), [
    ['Id', 'Id', false, true], ['Name', 'Fruit name', false, false], ['Price', 'Euro', true, false], ['Fresh', 'Fresh', false, false], ['Since', 'Since', false, false],
  ]);
  assert.deepEqual(view.rows.map((r) => r.slice(0, 4)), [['APP', 'Apple', '2', 'No'], ['PEA', 'Pear', '3.5', 'Yes']]);
  assert.deepEqual(view.fields.map((f) => [f.input, f.value, f.isLocked ?? false]), [['text', 'APP', true], ['text', 'Apple', false], ['number', '2', false], ['choice', '0', false], ['date', '', false]]);
  assert.deepEqual(view.buttons, [{ name: 'RaiseButton', label: 'Raise prices', isOff: false }]);
  assert.deepEqual(r.log, ['closed false', 'APP Apple 2.00 No', 'PEA Pear 3.50 Yes']);
});

test('a changed row is saved when somebody leaves it', () => {
  const r = open(code(), [act('edit', 'Price', '2.75'), act('edit', 'Fresh', '1'), act('row', '1'), act('edit', 'Name', 'Peach'), CLOSE]);
  assert.deepEqual(r.views.map((v) => [v.current, v.isChanged]), [[0, false], [0, true], [0, true], [1, false], [1, true]]);
  assert.deepEqual(r.views[3].rows.map((x) => x.slice(0, 4)), [['APP', 'Apple', '2.75', 'Yes'], ['PEA', 'Pear', '3.5', 'Yes']]);
  assert.deepEqual(r.log, ['closed false', 'APP Apple 2.75 Yes', 'PEA Peach 3.50 Yes']);
});

test('undo brings the values back that the row had', () => {
  const r = open(code(), [act('edit', 'Name', 'X'), act('undo'), CLOSE]);
  assert.deepEqual(r.views.map((v) => v.rows[0][1]), ['Apple', 'X', 'Apple']);
  assert.equal(r.log[1], 'APP Apple 2.00 No');
});

test('a new row starts with initValue, and modifiedField runs after typing', () => {
  const r = open(code(), [act('new'), act('edit', 'Name', 'Banana'), act('save'), CLOSE]);
  const [, fresh, typed, saved] = r.views;
  assert.deepEqual([fresh.current, fresh.isNew, fresh.isChanged, fresh.rows.length, fresh.rows[0][2], fresh.fields[0].isLocked], [0, true, false, 3, '1', undefined]);
  assert.deepEqual([typed.rows[0][0], typed.isChanged], ['BAN', true]);
  assert.deepEqual(saved.rows.map((x) => x[0]), ['BAN', 'APP', 'PEA']);
  assert.deepEqual([saved.isNew, saved.isChanged, saved.fields[0].isLocked], [false, false, true]);
  assert.deepEqual(r.log.slice(1), ['APP Apple 2.00 No', 'PEA Pear 3.50 Yes', 'BAN Banana 1.00 No']);
});

test('a new row that nobody has touched goes when somebody leaves it', () => {
  const r = open(code(), [act('new'), act('row', '2'), CLOSE]);
  assert.deepEqual(r.views.map((v) => [v.rows.length, v.current]), [[2, 0], [3, 0], [2, 1]]);
  assert.equal(r.log.length, 3);
});

test('a row that is not valid stays, and the form does not close without a question', () => {
  const no = { button: 'No' };
  const r = open(code(), [act('edit', 'Price', '-1'), act('row', '1'), CLOSE, no, act('undo'), act('new'), act('edit', 'Price', '5'), act('save'), CLOSE, { button: 'Yes' }]);
  assert.deepEqual(r.views.map((v) => v.current), [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(r.questions[0].text, 'The changes of this row are not saved. Close the form without them?');
  assert.deepEqual(r.log.filter((l) => /negative/.test(l)).length, 2);
  assert.ok(r.log.includes('The field Id needs a value.'));
  assert.deepEqual(r.log.slice(-2), ['APP Apple 2.00 No', 'PEA Pear 3.50 Yes']);
});

test('a row goes after a question', () => {
  const r = open(code(), [act('delete'), { button: 'No' }, act('delete'), { button: 'Yes' }, act('delete'), { button: 'Yes' }, CLOSE]);
  assert.deepEqual(r.views.map((v) => [v.rows.map((row) => row[0]).join(), v.current, v.canDelete]), [['APP,PEA', 0, true], ['APP,PEA', 0, true], ['PEA', 0, true], ['', -1, false]]);
  assert.equal(r.questions[0].text, 'Delete this row?');
  assert.deepEqual(r.log, ['closed false']);
});

test('the methods of the form, its data source and its button run in Microsoft\'s order', () => {
  const r = open(code(`    int count;

    public void init()
    {
        info("form init");
        super();
        info("form init done");
    }

    public void run()
    {
        info("form run");
        super();
    }

    public void close()
    {
        info(strFmt("close after %1", count));
        super();
    }

    [DataSource]
    class Fruit
    {
        public void init()
        {
            info("source init");
            super();
            this.query().dataSourceTable(tableNum(Fruit)).addSortField(fieldNum(Fruit, Id), SortOrder::Descending);
        }

        public void executeQuery()
        {
            info("executeQuery");
            super();
        }

        public int active()
        {
            int ret = super();
            info(strFmt("active %1", Fruit.Id));
            RaiseButton.enabled(Fruit.Price < 3);
            return ret;
        }

        public void write()
        {
            info("write " + Fruit.Id);
            super();
        }
    }

    [Control("Button")]
    class RaiseButton
    {
        public void clicked()
        {
            super();
            count++;
            Fruit.Price = Fruit.Price * 2;
            Fruit_ds.write();
            element.design().caption(strFmt("%1 raised", count));
            Fruit_ds.research(true);
        }
    }`), [act('row', '1'), act('click', 'RaiseButton'), CLOSE]);
  assert.equal(r.failure, undefined);
  assert.deepEqual(r.log.slice(0, 13), [
    'form init', 'source init', 'form init done', 'form run', 'executeQuery', 'active PEA', 'active APP', 'write APP', 'active APP', 'close after 1', 'closed false', 'APP Apple 4.00 No', 'PEA Pear 3.50 Yes',
  ]);
  assert.deepEqual(r.views.map((v) => [v.title, v.rows.map((x) => x[0]).join(), v.current, v.buttons[0].isOff]), [['Fruits', 'PEA,APP', 0, true], ['Fruits', 'PEA,APP', 1, false], ['1 raised', 'PEA,APP', 1, true]]);
});

test('an error in a button shows its line, and the form stays open', () => {
  const r = open(code(`    [Control("Button")]
    class RaiseButton
    {
        public void clicked()
        {
            Object nothing;
            if (Fruit.Id == "APP")
            {
                Fruit_ds.first();
                nothing.toString();
            }
            throw error("Not today");
        }
    }`), [act('click', 'RaiseButton'), act('row', '1'), act('click', 'RaiseButton'), act('close')]);
  assert.equal(r.failure, undefined);
  assert.equal(r.views.length, 4);
  assert.equal(r.places[0], 'Fruits.form:13');
  assert.equal(r.log[1], 'Not today');
  assert.deepEqual(r.levels.slice(0, 3), ['error', 'error', 'info']);
});

test('the program can lock, hide and refuse', () => {
  const r = open(code(`    public void init()
    {
        super();
        Fruit_ds.object(fieldNum(Fruit, Price)).allowEdit(false);
        Fruit_ds.object(fieldNum(Fruit, Since)).visible(false);
        Fruit_ds.allowCreate(false);
        Fruit_ds.allowDelete(false);
        RaiseButton.visible(false);
        Fruit_ds.queryBuildDataSource().addRange(fieldNum(Fruit, Id)).value("PEA");
    }

    public boolean canClose()
    {
        boolean ret = super();
        return ret && Fruit.Name == "Nashi";
    }`), [CLOSE, act('edit', 'Name', 'Nashi'), CLOSE]);
  const [view] = r.views;
  assert.deepEqual(view.columns.map((c) => c.name), ['Id', 'Name', 'Price', 'Fresh']);
  assert.deepEqual([view.fields[2].isLocked, view.canCreate, view.canDelete, view.buttons.length, view.rows.length], [true, false, false, 0, 1]);
  assert.equal(r.views.length, 3);
  assert.equal(r.log.at(-1), 'PEA Nashi 3.50 Yes');
});

test('Run on a form opens it, also without a table and without code', () => {
  const design: FormDesign = { ...DESIGN, caption: '', table: '', fields: [], buttons: [{ name: 'HelloButton', text: '' }] };
  const r = run('', { 'Hello.form': writeFormFile(`[Form]
public class Hello extends FormRun
{
    [Control("Button")]
    class HelloButton
    {
        public void clicked()
        {
            super();
            info(element.name() + " " + element.args().name() + " " + this.name());
            this.text("Bye");
            element.closeOk();
        }
    }
}
`, design) }, {}, [act('click', 'HelloButton')], {}, 'Hello.form');
  assert.deepEqual([r.errors, r.failure, r.log], [[], undefined, ['Hello Hello HelloButton']]);
  assert.deepEqual([r.views[0].title, r.views[0].hasRows, r.views[0].buttons[0].label], ['Hello', false, 'HelloButton']);
  const empty = run('', { 'Hello.form': writeFormFile('', design) }, {}, [CLOSE], {}, 'Hello.form');
  assert.deepEqual([empty.errors, empty.failure, empty.views.length], [[], undefined, 1]);
});

test('a form can open another one, and new FormRun works too', () => {
  const r = run('info("not used");', {
    'Fruit.table': FRUIT, 'Fruits.form': writeFormFile(code(), DESIGN),
    'Menu.form': writeFormFile(`[Form]
public class Menu extends FormRun
{
    [Control("Button")]
    class OpenButton
    {
        public void clicked()
        {
            Args args = new Args(formStr(Fruits));
            args.caller(element);
            FormRun fruits = new FormRun(args);
            fruits.init();
            fruits.run();
            fruits.wait();
            info("back");
        }
    }
}
`, { ...DESIGN, caption: 'Menu', table: '', fields: [], buttons: [{ name: 'OpenButton', text: 'Fruits' }] }),
  }, {}, [act('click', 'OpenButton'), act('new'), CLOSE, CLOSE], {}, 'Menu.form');
  assert.deepEqual([r.errors, r.failure, r.log], [[], undefined, ['back']]);
  assert.deepEqual(r.views.map((v) => v.title), ['Menu', 'Fruits', 'Fruits', 'Menu']);
  assert.notEqual(r.views[0].id, r.views[1].id);
});

test('mistakes in a form are reported in plain words', () => {
  const errors = (form: string, design: Partial<FormDesign> = {}): string[] => run('', { 'Fruit.table': FRUIT, 'Fruits.form': writeFormFile(form, { ...DESIGN, ...design }) }, {}, [], {}, 'Fruits.form').errors;
  assert.deepEqual(errors('[Form] public class Fruit2 extends FormRun\n{\n}\n'), ['1:21 The code of this form must be the class Fruits.']);
  assert.deepEqual(errors('[Form] public class Fruits\n{\n}\n'), ['1:21 Write public class Fruits extends FormRun.']);
  assert.deepEqual(errors('public class Fruits extends FormRun\n{\n}\n'), ['1:14 Write [Form] in front of the class Fruits.']);
  assert.match(errors(code(), { table: 'Nothing' })[0], /The table Nothing does not exist in this project\./);
  assert.match(errors(code(), { fields: [{ name: 'Colour', label: '', edit: true }] })[0], /The table Fruit has no field Colour\./);
  assert.match(errors(code(), { table: '' })[0], /The grid needs a table\./);
  assert.match(errors(code(), { buttons: [{ name: 'Fruit', text: '' }] })[0], /The name Fruit is there twice/);
  assert.match(errors(code('    [Control("Button")]\n    class Other\n    {\n    }'))[0], /The form Fruits has no button Other\. Add it to the buttons of the design\./);
  assert.match(errors(code('    [Control("String")]\n    class Other\n    {\n    }'))[0], /Not supported yet: a control of the kind String/);
  assert.match(errors(code('    class Other\n    {\n    }'))[0], /Write \[DataSource\] or \[Control\("Button"\)\] in front of the class Other\./);
  assert.match(errors(code('    [DataSource]\n    class Other\n    {\n    }'))[0], /The table of this form is Fruit, so this class must have that name\./);
  assert.match(errors(code('    [DataSource]\n    class Fruit\n    {\n        int x;\n        [DataField]\n        class Name\n        {\n        }\n    }')).join('\n'), /variables in a class inside of a form[\s\S]*methods of a field of a data source/);
  assert.match(errors(code('    void test()\n    {\n        select Fruit;\n        Fruit = null;\n    }')).join('\n'), /Not supported yet: a search with Fruit, which is the record that the form shows[\s\S]*another value for Fruit, which belongs to the form/);
  assert.match(errors(code('    [DataSource]\n    class Fruit\n    {\n        public int write()\n        {\n            return 1;\n        }\n    }'))[0], /write must return the same type as FormDataSource\.write: void\./);
});

test('a form belongs into a file of its own kind', () => {
  const r = run('[Form]\npublic class Fruits extends FormRun\n{\n}');
  assert.ok(r.errors.every((e) => /A form needs a file of its own kind\. Make one with New form\./.test(e)) && r.errors.length, r.errors.join('\n'));
  assert.match(run('Args a = new Args(); a.name("Nothing"); FormRun f = classFactory.formRunClass(a);').failure!.message, /This program knows no form/);
});

test('changing the record of a form past its data source is refused', () => {
  const r = open(code(`    [Control("Button")]
    class RaiseButton
    {
        public void clicked()
        {
            ttsbegin;
            Fruit.Price = 9;
            Fruit.update();
            ttscommit;
        }
    }`), [act('click', 'RaiseButton')]);
  assert.match(r.failure!.message, /Not supported yet: update of the record of a form in the code\. Use Fruit_ds\.write\(\)/);
});

test('a mistake while typing has no line, because no code has made it', () => {
  const fields = [...DESIGN.fields, { name: 'Boxes', label: '', edit: true }];
  const r = open(code(), [act('edit', 'Price', 'much'), act('edit', 'Since', '0202-01-01'), act('edit', 'Boxes', '1.5'), act('edit', 'Boxes', '99999999999'), act('new'), act('edit', 'Id', 'APP'), act('save'), act('undo'), CLOSE], { fields });
  assert.deepEqual(r.log.slice(0, 5), ['much is not a number.', 'X++ has no date for 0202-01-01. Its dates go from 1900-01-01 to 2154-12-31.', '1.5 is not a whole number.', 'The number 99999999999 is too large for this field.', 'Fruit has a record with Id APP already. The index IdIdx is unique.']);
  assert.deepEqual(r.places.slice(0, 5), Array(5).fill(undefined));
  assert.deepEqual(r.views.map((v) => v.isRefused), [false, true, true, true, true, false, false, true, false]);
});

const WITH_BUTTON = code(`    int pressed;

    public void raise(int _by)
    {
    }

    [DataSource]
    class Fruit
    {
        public int active()
        {
            return super();
        }
    }

    [Control("Button")]
    class RaiseButton
    {
        public void clicked()
        {
            super();
            pressed++;
            element.raise(2);
            Fruit.Price = pressed;
            Fruit_ds.write();
        }
    }`);
const project = (form = WITH_BUTTON): SourceFile[] => [
  { id: 'form', name: 'Fruits', kind: 'form', text: writeFormFile(form, DESIGN) }, { id: 'table', name: 'Fruit', kind: 'table', text: FRUIT },
];

test('the debugger stops in a button and shows the form without the parts of the playground', () => {
  const line = WITH_BUTTON.split('\n').findIndex((l) => l.includes('element.raise')) + 1;
  const { ...started } = startProgram(compile(project()), 'form', { log: () => undefined }, undefined, { debug: { step: false, breaks: [{ file: 'form', line }] } });
  if (!started.ok) assert.fail(JSON.stringify(started));
  const { execution } = started;
  assert.equal(execution.run(1_000_000), 'waiting');
  execution.answer(act('click', 'RaiseButton'));
  assert.equal(execution.run(1_000_000), 'paused');
  const [top] = execution.stop!.calls;
  assert.deepEqual([top.name, top.line, execution.stop!.calls.length], ['Fruits.RaiseButton.clicked', line, 1]);
  assert.deepEqual(top.variables.map((v) => v.name), ['this', 'element']);
  const inside: Shown[] = execution.inside(top.variables[1].ref!);
  assert.deepEqual(inside.map((v) => v.name), ['Fruit', 'Fruit_ds', 'RaiseButton', 'pressed']);
  assert.equal(inside[3].text, '1');
  assert.ok(!JSON.stringify([top, inside]).includes('playground'));
});

test('inside of a button, the variables of the form are suggested and explained', () => {
  const at = (marked: string): { files: SourceFile[]; offset: number; text: string } => {
    const text = WITH_BUTTON.replace('pressed++;', marked);
    const offset = text.indexOf('|');
    return { files: project(text.replace('|', '')), offset, text: text.replace('|', '') };
  };
  const labels = (marked: string): string[] => {
    const { files, offset, text } = at(marked);
    return suggest(compile(files), 'form', text, offset).map((s) => s.label);
  };
  const all = labels('|');
  for (const name of ['element', 'pressed', 'Fruit_ds', 'RaiseButton', 'Fruit']) assert.ok(all.includes(name), name);
  assert.ok(!all.some((l) => /playground|\./i.test(l)));
  assert.ok(labels('Fruit.|').includes('Price'));
  assert.ok(labels('element.|').includes('raise') && labels('element.|').includes('close'));
  assert.ok(labels('Fruit_ds.|').includes('research') && labels('RaiseButton.|').includes('enabled'));
  assert.ok(labels('this.|').includes('text') && !labels('this.|').includes('pressed'));
  const hint = (word: string): { title: string; help?: string } => {
    const { files, offset, text } = at(`${word}|;`);
    return new Scene(compile(files), 'form', text).hint(offset)!;
  };
  assert.match(hint('Fruit_ds').help!, /data source of the form/i);
  assert.match(hint('element').help!, /form itself/i);
  assert.match(hint('pressed').title, /int .*pressed/);
});

test('a new name for the table or for a method reaches the form too', () => {
  const files = project();
  const design = splitFormFile(files[0].text);
  const places = usesOfType(files, 'table');
  const text = applied(files, places, 'Apple')[0].text;
  assert.match(text, /class Apple\n/);
  assert.match(text, /Apple\.Price = pressed;\n\s+Apple_ds\.write\(\);/);
  assert.match(text, /"table":"Apple"/);
  assert.ok(!/\bFruit(_ds)?\b/.test(text));
  assert.equal(retable(design.code, 'Fruit', 'Apple'), splitFormFile(text).code);
  const renamed = rename(files, 'form', files[0].text.indexOf('raise(2)'), 'lift');
  assert.ok(renamed.ok && renamed.uses.length === 2);
  const no = rename(files, 'form', files[0].text.indexOf('RaiseButton\n'), 'Other');
  assert.equal(no.ok, false);
});

test('the design writes the class of a button into the code', () => {
  const made = withPart(code(), 'button', 'RaiseButton');
  assert.match(made.code, /\[Control\("Button"\)\]\n    class RaiseButton\n    \{\n        public void clicked\(\)\n        \{\n            super\(\);\n            \n        \}/);
  assert.equal(made.code.split('\n')[made.line - 1], ' '.repeat(12));
  assert.deepEqual(compile(project(made.code)).diagnostics, []);
  assert.equal(withPart(made.code, 'button', 'RaiseButton').code, made.code);
  assert.match(made.code.split('\n')[withPart(made.code, 'button', 'RaiseButton').line - 1], /class RaiseButton/);
});

test('a new form runs, and goes into a .zip and back', () => {
  const w = new Workspace();
  const top = w.create('project', 'Shop', null).id;
  const form = w.create('form', 'Groups', top, newFileText('form', 'Groups'));
  const r = run('', { 'Groups.form': form.text! }, {}, [act('click', 'HelloButton'), CLOSE], {}, 'Groups.form');
  assert.deepEqual([r.errors, r.failure, r.log], [[], undefined, ['Hello from Groups']]);
  const entries = projectEntries(w, top);
  assert.deepEqual(entries.map((e) => e.path), ['Shop/Groups.form.xpp']);
  const other = new Workspace();
  const { project: back } = addProject(other, entries, 'x');
  assert.deepEqual(other.files(back.id).map((f) => [f.kind, f.name, f.text]), [['form', 'Groups', form.text]]);
  assert.match(w.rename(form.id, 'Parts').text!, /class Parts extends FormRun/);
  assert.ok(linesOf(form).includes('Button HelloButton (Say hello)'));
  assert.match(writeModel('Shop', [{ kind: 'form', name: 'Groups', text: form.text! }]).left[0], /much simpler than one of F&O/);
});

/** A form and other files of the project. */
function extended(inside: string, others: Record<string, string>, answers: Answer[]): Run {
  return run(START, { 'Fruit.table': FRUIT, 'Fruits.form': writeFormFile(code(inside), DESIGN), ...others }, {}, answers);
}

test('Chain of Command wraps the methods of a form, its data source and its buttons', () => {
  // The three kinds of Microsoft's page about method wrapping. element leads to the form, and a method that the form has not overridden can be wrapped too.
  const others = {
    FormX: `[ExtensionOf(formStr(Fruits))]
final class FruitsForm_Extension
{
    int opened;
    public void init() { info("before init"); next init(); opened++; info(strFmt("after init %1", Fruit_ds.name())); }
    public void close() { next close(); info(strFmt("closed after %1, total %2", opened, element.total(2))); }
    public int fromExtension() { return 42; }
}`,
    SourceX: `[ExtensionOf(formDataSourceStr(Fruits, Fruit))]
final class FruitsFormFruit_Extension
{
    public int active() { int ret = next active(); info(strFmt("active %1", this.cursor().(fieldNum(Fruit, Id)))); return ret; }
    public boolean validateWrite()
    {
        boolean ret = next validateWrite();
        return ret && (element.total(1) > 0 || checkFailed("no total"));
    }
}`,
    ButtonX: `[ExtensionOf(formControlStr(Fruits, RaiseButton))]
final class FruitsFormRaise_Extension
{
    public void clicked() { next clicked(); info(strFmt("%1 pressed, %2", this.name(), element.fromExtension())); }
}`,
  };
  const r = extended(`public int total(int _times) { return _times * 10; }
    public void init() { super(); info("own init"); }
    [Control("Button")] class RaiseButton { public void clicked() { super(); info("own clicked"); } }`, others, [act('click', 'RaiseButton'), act('row', '1'), CLOSE]);
  assert.deepEqual([r.errors, r.failure?.message], [[], undefined]);
  assert.deepEqual(r.log.slice(0, -2), ['before init', 'own init', 'after init Fruit', 'active APP', 'own clicked', 'RaiseButton pressed, 42', 'active PEA', 'closed after 1, total 20', 'closed false']);
});

test('handlers for the events of a form', () => {
  const others = {
    Handlers: `class Handlers
{
    [FormEventHandler(formStr(Fruits), FormEventType::Initializing), FormEventHandler(formStr(Fruits), FormEventType::Initialized)]
    public static void onInit(xFormRun sender, FormEventArgs e) { info(strFmt("init %1", sender.name())); }
    [FormEventHandler(formStr(Fruits), FormEventType::PostRun)]
    public static void onRun(xFormRun sender, FormEventArgs e) { FormRun form = sender as FormRun; sender.design().controlName(formControlStr(Fruits, RaiseButton)).enabled(false); info(strFmt("run %1", form.dataSource(formDataSourceStr(Fruits, Fruit)).name())); }
    [FormDataSourceEventHandler(formDataSourceStr(Fruits, Fruit), FormDataSourceEventType::Activated)]
    public static void onActive(FormDataSource sender, FormDataSourceEventArgs e) { Fruit f = sender.cursor(); info(strFmt("active %1 of %2", f.Name, sender.formRun().name())); }
    [FormDataSourceEventHandler(formDataSourceStr(Fruits, Fruit), FormDataSourceEventType::Written)]
    public static void onWritten(FormDataSource sender, FormDataSourceEventArgs e) { info("written"); }
}`,
    Buttons: `[ExtensionOf(formStr(Fruits))]
final class FruitsForm_Extension
{
    [FormControlEventHandler(formControlStr(Fruits, RaiseButton), FormControlEventType::Clicked)]
    public void RaiseButton_OnClicked(FormControl sender, FormControlEventArgs e) { info(strFmt("%1 on %2", sender.name(), Fruit.Name)); }
}`,
  };
  const r = extended('', others, [act('edit', 'Name', 'Fig'), act('save'), CLOSE]);
  assert.deepEqual([r.errors, r.failure?.message], [[], undefined]);
  assert.deepEqual(r.log.slice(0, -3), ['init Fruits', 'init Fruits', 'active Apple of Fruits', 'run Fruit', 'written']);
  assert.equal(r.views[0].buttons[0].isOff, true);
  const pressed = extended('', { Buttons: others.Buttons }, [act('click', 'RaiseButton'), CLOSE]);
  assert.deepEqual(pressed.log[0], 'RaiseButton on Apple');
});

test('Written and Deleted only come when a row was written or deleted', () => {
  const others = {
    Handlers: `class Handlers
{
    [FormDataSourceEventHandler(formDataSourceStr(Fruits, Fruit), FormDataSourceEventType::Written)]
    public static void onWritten(FormDataSource sender, FormDataSourceEventArgs e) { info("written"); }
    [FormDataSourceEventHandler(formDataSourceStr(Fruits, Fruit), FormDataSourceEventType::Deleted)]
    public static void onDeleted(FormDataSource sender, FormDataSourceEventArgs e) { info("deleted"); }
}`,
  };
  const r = extended('', others, [act('edit', 'Price', '-1'), act('save'), act('edit', 'Price', '4'), act('save'), act('delete'), { button: 'No' }, act('delete'), { button: 'Yes' }, CLOSE]);
  assert.deepEqual([r.errors, r.failure?.message], [[], undefined]);
  assert.deepEqual(r.log, ['The price must not be negative.', 'written', 'deleted', 'closed false', 'PEA Pear 3.50 Yes']);
});

test('what an extension of a form cannot do', () => {
  const wrong = (others: string, message: RegExp, inside = ''): void => {
    const files: SourceFile[] = [
      { id: 'Fruit', name: 'Fruit', kind: 'table', text: FRUIT }, { id: 'Fruits', name: 'Fruits', kind: 'form', text: writeFormFile(code(inside), DESIGN) }, { id: 'A', name: 'A', text: others },
    ];
    assert.match(compile(files).diagnostics[0]?.message ?? 'nothing', message, others);
  };
  wrong('[ExtensionOf(formStr(Nothing))] final class A_Extension { }', /The form Nothing does not exist/);
  wrong('[ExtensionOf(formControlStr(Fruits, Nothing))] final class A_Extension { }', /has no button Nothing/);
  wrong('[ExtensionOf(formDataSourceStr(Fruits, Nothing))] final class A_Extension { }', /has no data source Nothing/);
  wrong('[ExtensionOf(formDataFieldStr(Fruits, Fruit, Name))] final class A_Extension { }', /Not supported yet: ExtensionOf\(formdatafieldstr/i);
  // Microsoft's page: only root methods from the extension of the form, variables of the form only through element, and no pure X++ methods of a control.
  wrong('[ExtensionOf(formControlStr(Fruits, RaiseButton))] final class A_Extension { public void clicked() { next clicked(); info(Fruit.Name); } }', /no variable Fruit|Fruit/);
  wrong('[ExtensionOf(formControlStr(Fruits, RaiseButton))] final class A_Extension { public void mine() { next mine(); } }', /which the form itself has added/, '[Control("Button")] class RaiseButton { public void mine() { } }');
  wrong('class A { [FormControlEventHandler(formControlStr(Fruits, RaiseButton), FormControlEventType::Lookup)] public static void x(FormControl sender, FormControlEventArgs e) { } }', /Not supported yet: FormControlEventType::Lookup/);
  wrong('class A { [FormControlEventHandler(formControlStr(Fruits, RaiseButton), FormControlEventType::Clicked)] public static void x(FormControl sender) { } }', /needs two parameters/);
  wrong('class A { [FormControlEventHandler(formControlStr(Fruits, RaiseButton), FormControlEventType::Clicked)] public void x(FormControl sender, FormControlEventArgs e) { } }', /must be static/);
  wrong('class A { [FormEventHandler(formStr(Nothing), FormEventType::Initialized)] public static void x(xFormRun sender, FormEventArgs e) { } }', /The form Nothing does not exist/);
});
