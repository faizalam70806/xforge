# Progress

Read this first in a new session. "Continue" means: go on with the first open step.

## Steps

1. **Done: a thin version of the whole thing.** Editor, Run, Stop, Infolog, Error List, files and folders, a small part of the language.
2. **Next: the whole language**, until the cases without D365 pass. Start with the most frequent gaps: `npm run conformance -- open` lists them (try, macros, local functions, arrays, const, containers).
3. Classes, system classes, SysTestCase and the six rule tests from D365FO-Vendor-Delivery-Management.
4. Tables and data, with the cases that need a few tables.
5. Working versions, examples, .zip, README, COMPATIBILITY.md, CI. Look at the page in light, dark and at 375 px.
6. Show everything. Only after a yes: public repo, push, GitHub Pages, check the live page.

## Commands

- `npm run dev`: the page at http://localhost:5173/xpp-playground/
- `npm test`: all tests, in Node without a build
- `npm run conformance`: counts and wrong results against the real compiler; add `-- open` for the gaps
- `npm run build`: type check and the page in `dist`

## State after step 1

- Conformance: 817 cases, 96 pass, 0 wrong. The other 721 end with "Not supported yet" or an unknown name. `tests/conformance.test.ts` fails as soon as one case gives a wrong result, or when fewer pass than before.
- One million loop steps with an addition and a mod: about 60 ms in Node on this laptop.
- The language: int, int64, real, str, str with a length, boolean, var, all operators except like, as and is, if, while, do while, for, switch, break, continue, return, `? :`, static methods with parameters and default values, calls between files.
- Functions: info, warning, error, strFmt, int2Str, int642Str, strLen, strUpr, strLwr.

## How it is built

- `src/engine`: no UI code. `lexer` → `parser` (syntax tree in `ast`) → `checker` (names and types, writes into the tree) → `codegen` → `vm`. `engine.ts` is the way in, `complete.ts` makes the suggestions.
- The numbers in the switch of `vm.ts` are those of `Op` in `bytecode.ts`. A test compares them.
- `src/worker`: the same worker runs twice, once to check code while typing and once to run programs. Stop asks the program to end, and after 0.7 s throws its worker away.
- `src/store`: `workspace.ts` holds projects, folders and files and knows nothing of the browser. `db.ts` writes them to IndexedDB and tells other tabs.
- `src/ui` and `app.ts`: the page, without a framework.

## Decisions

- An unknown type, class or function is not called wrong. The message says that it may belong to Dynamics 365. This keeps "your code is wrong" apart from "the playground does not know this".
- Run is stopped only by errors in the open file and in files it uses, not by a half-written file next to it.
- Renaming a file also renames its class, because in F&O both always have the same name. Other files that use the class are not changed.
- Tests run with Node's own test runner and type stripping, so there is no test library. A method cannot be called `declare`, Node stumbles over it.
- Limits of the playground: 5,000 open calls, 16 million characters in one text, 10,000 messages in the Infolog.
- Fonts: Atkinson Hyperlegible Next and Mono (OFL), because 0, O, 1, l and I must look different to somebody who learns to code.
- `dompurify` is raised to 3.5.2 in package.json, because npm audit reports the version that Monaco asks for.
- Monaco 0.58 lost the colours of the open text at the first change of the theme. `setDark` in `monaco-editor.ts` works around it.

## Unverified

No source answers these. The behaviour here is an assumption:

- A variable declared inside a loop starts again with its empty value in every round.
- A method that ends without return gives the empty value of its type, without a compile error.
- strFmt rounds a half away from zero (the documentation only says "rounded"). A value that contains %2 is not replaced again.
- Two blocks next to each other can use the same variable name. `for (;;)` is allowed.
- `<` and `>` between texts: letters are confirmed (case pD09), the order of digits, signs and accents is not.

These stop with "Not supported yet" at run time, because the right result is unknown: the smallest int or int64 divided by -1, and a real that is too large for the int or int64 it goes into.

## Known gaps

- After an unsupported declaration, such as an array, each use of the variable is reported as not declared.
- Undo after a delete brings the files back, but not their open tabs. A reload ends the chance to undo.
- On phones and tablets there is a plain text area: no colours, suggestions or underlines.
- The Infolog names the place of a runtime error, not of each info line.
- Drag and drop in the tree, the coloured underline of a text in dark and two tabs at the same time were not tried by hand.
