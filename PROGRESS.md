# Progress

Read this first in a new session. "Continue" means: go on with the first open step.

## Steps

1. **Done: a thin version of the whole thing.** Editor, Run, Stop, Infolog, Error List, files and folders, a small part of the language.
2. **Done: the whole language.** 221 of the 229 cases that need neither D365 nor .NET pass, the other 8 are in the skip list with a reason.
3. **Done: classes**, system classes, SysTestCase. The six rule tests from D365FO-Vendor-Delivery-Management pass (`tests/rules.test.ts`).
4. **Done: tables and data.** All 545 cases in scope pass, 37 more are in the skip list with a reason.
5. **Next:** working versions, examples, .zip, README, COMPATIBILITY.md, CI. Look at the page in light, dark and at 375 px.
6. Show everything. Only after a yes: public repo, push, GitHub Pages, check the live page.

## Commands

- `npm run dev`: the page at http://localhost:5173/xpp-playground/
- `npm test`: all tests, in Node without a build
- `npm run conformance`: counts and wrong results against the real compiler; add `-- open` for the gaps
- `npm run build`: type check and the page in `dist`

## State after step 2

- Conformance: 817 cases, 324 pass, 9 skipped, 484 open, 0 wrong. Without D365 and .NET: 221 of 229 pass, 8 skipped. The skip list with the reasons is in `tests/conformance/cases.ts`: six cases need label files of Microsoft, one is .NET without saying so, one crashes the real compiler. The ninth, with a D365 type, only differs in upper and lower case.
- `tests/conformance.test.ts` fails when a case gives a wrong result, when one of the 229 is open without a reason, or when fewer pass than before.
- One million loop steps with an addition and a mod: about 50 ms in Node on this laptop, with reals or a method call 60 to 70 ms, with anytype 170 ms.
- The language: all primitive types, containers, arrays, enums, date, utcdatetime, guid, anytype, four extended data types, all operators except as and is, all statements except those for tables, macros, const, local functions, try, catch, finally, throw and retry, transactions, changecompany.
- Classes, as far as the cases needed them: objects, new, this, variables and methods with and without static, const, default values, prmIsDefault.
- 166 functions and methods of the system in `src/engine/library`. The examples of the reference are in `tests/library.test.ts`.
- Enum files with a table for name, label and value.

## State after step 3

- Conformance: 352 pass, 12 skipped, 453 open, 0 wrong. Everything that needs neither D365 nor .NET passes or has a reason.
- `hierarchy.ts` links the classes of a project and checks the rules between them. `classes.ts` answers which method or variable a name means.
- Run on a class that extends SysTestCase starts each test method with an object of its own: new, setUp, test, tearDown.
- A program that asks something with Dialog or Box waits (`waiting` in `vm.ts`). The state is plain data, so breakpoints can use the same way later.

## State after step 4

- Conformance: 545 pass, 37 skipped, 235 open, 0 wrong. The open ones all need .NET. New reasons in the skip list: table maps, tables that extend another table, validity periods, views, data entities, SysDa, a query file, the SQL text.
- `src/engine/tables.ts`: a table file is its code followed by a comment `/*@table` with the fields and indexes as JSON, one per line. So the lines of the code have the same numbers in the file and in the editor.
- `src/engine/select.ts` checks the statements for tables, `src/engine/data` runs them: `query.ts` searches and joins, `change.ts` runs the `_recordset` forms, `store.ts` holds the rows and the transactions, `show.ts` writes the rows for the Data panel.
- `src/engine/practice`: 10 practice tables and DirPartyTable (names of customers and vendors), with made-up rows for the companies `dat` and `nord`. They are part of every project, and their names cannot be used again.
- Records, Query, QueryRun, SysQuery, DictTable, DictField, RecordInsertList and RecordSortedList are in `library/records.ts` and `library/query.ts`.
- Page: a table file has a grid for its fields and indexes, and the code editor for its methods. The Data panel shows up to 500 rows of a table and has a Reset with undo. After a run, the rows of the project are stored in IndexedDB (`src/store/rows.ts`). A stopped program keeps what it committed. Test runs store nothing.

## How it is built

- `src/engine`: no UI code. `lexer` → `parser` (syntax tree in `ast`) → `checker` (names and types, writes into the tree) → `codegen` → `vm`. `engine.ts` is the way in, `complete.ts` makes the suggestions.
- The numbers in the switch of `vm.ts` are those of `Op` in `bytecode.ts`. A test compares them.
- `lexer.ts` replaces macros while it reads. Each token keeps the place in the file, so an error inside of a macro is shown where the macro is used.
- `runtime.ts` holds what a value is and how it becomes text. date and utcdatetime are plain numbers, and `Box` keeps their type inside of an anytype or a container.
- `library`: one file per group of functions. The list drives the checker, the VM and the suggestions.
- An enum file is JSON with one element per line, so that line 2 is the first element (`enums.ts`).
- `src/worker`: the same worker runs twice, once to check code while typing and once to run programs. Stop asks the program to end, and after 0.7 s throws its worker away.
- `src/store`: `workspace.ts` holds projects, folders and files and knows nothing of the browser. `db.ts` writes them to IndexedDB and tells other tabs.
- `src/ui` and `app.ts`: the page, without a framework.

## Decisions

- An unknown type, class or function is not called wrong. The message says that it may belong to Dynamics 365. This keeps "your code is wrong" apart from "the playground does not know this".
- Run is stopped only by errors in the open file and in files it uses, not by a half-written file next to it.
- Renaming a file also renames its class, because in F&O both always have the same name. Other files that use the class are not changed.
- Tests run with Node's own test runner and type stripping, so there is no test library. A method cannot be called `declare`, Node stumbles over it.
- A real result beats the reference. `num2Date` is one example: the reference is wrong by one day (case pG87).
- An error of the playground itself, such as "Not supported yet" or a limit, never reaches a catch. Otherwise a program could hide it and go on with a wrong result.
- A function stops with "Not supported yet" for values whose result no source tells, such as `subStr` from position 0 or `strCmp("a", "B")`.
- `retry` and `infolog.clear` take messages back, so the Infolog also removes them from the screen.
- Start values of class variables that call functions run in front of the constructor, those of the base class first. Static ones run before the program.
- The Object variable of X++ finds methods while the program runs (`SEND_LATE`).
- A constructor that takes values is not inherited, and a constructor without super() is refused when the base class has one. The documentation does not say what the real compiler does.
- curUserId gives Admin and sessionId gives 1. The company is dat, the snippets run in usmf as the real ones did.
- Limits of the playground: 5,000 open calls, 16 million characters in one text, 10,000 messages in the Infolog.
- Fonts: Atkinson Hyperlegible Next and Mono (OFL), because 0, O, 1, l and I must look different to somebody who learns to code.
- `dompurify` is raised to 3.5.2 in package.json, because npm audit reports the version that Monaco asks for.
- Monaco 0.58 lost the colours of the open text at the first change of the theme. `setDark` in `monaco-editor.ts` works around it.

- One database per project. The rows are stored by the name of the field, so a field can move or get a new neighbour without losing them.
- Joined data sources of a Query need `fetchMode(QueryFetchMode::One2One)`. Without it, the real QueryRun gives the records in a different way, which no source shows exactly, so the playground stops with a message.
- Limits for tables: 100,000 rows in a table, 30 million rows looked at in one search.

## Unverified

No source answers these. The behaviour here is an assumption:

- A variable declared inside a loop starts again with its empty value in every round.
- A method that ends without return gives the empty value of its type, without a compile error.
- strFmt rounds a half away from zero (the documentation only says "rounded"). A value that contains %2 is not replaced again.
- Two blocks next to each other can use the same variable name. `for (;;)` is allowed.
- `<` and `>` between texts: letters are confirmed (case pD09), the order of digits, signs and accents is not.
- The numbers of the enum Exception, except Error = 3 (case pH09). The numbers of some other system enums are not known either, and using them as a number stops with a message.
- ttsLevel while a finally block runs, and ttsabort inside of a second ttsbegin.
- changecompany to a company that does not exist works here.
- print calculates its values and shows nothing.
- In a class with several extensions, the wrappers run in the order of the files. The documentation allows any order.
- A failed assertion of SysTestCase ends the test method. The texts of the messages are those of the playground.
- Changing a collection while an enumerator goes through it stops with "Not supported yet".
- The time zone of the user is always UTC.
- An array as a parameter is shared with the caller. For an assignment this is confirmed (case pH93).

These stop with "Not supported yet" at run time, because the right result is unknown: the smallest int or int64 divided by -1, and a real that is too large for the int or int64 it goes into.

## Known gaps

- Not there yet from the reference: getPrefix, intvMax, intvName, intvNo and intvNorm, the correction flag of a real, systemDateSet, and all functions for tables, fields and classes by number.
- datetime2Str has no text form, because the reference does not show one. strFmt and DateTimeUtil::toStr work.
- Undo after a delete brings the files back, but not their open tabs. A reload ends the chance to undo.
- On phones and tablets there is a plain text area: no colours, suggestions or underlines.
- The Infolog names the place of a runtime error, not of each info line.
- Drag and drop in the tree, moving an enum file, the coloured underline of a text in dark and two tabs at the same time were not tried by hand.
- What the variable of a `while select` holds after the loop ends (here it is empty).
- update_recordset, delete_from and insert_recordset outside of a transaction work here when the table has no method of its own for it.
- Reals are stored with all their digits. A real database cuts them at the number of decimals of the field.
- Only CustGroup gives all fields for a `select` with a list of fields over its unique index (case pM24). Other cached tables of F&O probably do the same.
- `data()` copies the fields of the system too. `fieldCnt` counts only the fields of the table file.
- Two ranges of a Query on the same field: one of them must hold. Ranges on different fields: all of them.
- The text of the warning that validateWrite gives, and the texts of all error messages.
