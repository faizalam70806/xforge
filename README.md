<img src=".github/banner.svg" width="100%" alt="XFORGE++. Write X++ in your browser and see what it does. An anvil, and the two plus signs fly off it as sparks.">

# XFORGE++

A playground for X++: write it in the browser, press Run and see the result. No Dynamics 365 environment, no login, no server.

**Open it: https://faizalam70806.github.io/xforge/**

> **This is a learning tool.** It is not Microsoft's compiler, and it is not affiliated with Microsoft. Code that runs here must still be compiled in F&O.

Running X++ normally needs a development environment for Dynamics 365 Finance & Operations. That is a lot of money for somebody who only wants to learn the language, and Microsoft's free trial environments [do not support development with Visual Studio](https://learn.microsoft.com/en-us/power-platform/admin/unified-experience/admin-trials).

## What it can do

- **Editor** with X++ colours, suggestions and red underlines while you type. The mouse on a word explains it, F12 goes to its definition, F2 renames it in all files, and Shift+Alt+F puts the code in order. Phones and tablets have an editor of their own, with a row of signs and suggestions above the keyboard.
- **Errors in plain words.** Many have a button that repairs the line. Habits from Java, C#, Python and JavaScript, such as `System.out.println` or `elif`, are recognised and get the X++ way of writing it.
- **Build, Run and Stop.** The output appears in an Infolog. An endless loop does not freeze the page.
- **Paste and run.** Methods copied from a page or a book start without a class around them. The code stays as it is, and a button puts it into a class, as F&O needs it. If a method needs values, another button writes the call.
- **Debugger** with the keys of Visual Studio. A click beside a line sets a breakpoint, F10 and F11 go through the program step by step, and the Variables view shows every value and marks what the last step has changed. After an error it shows what the variables held at that moment.
- **Projects** with folders, classes, enums, tables, label files, SQL scripts and text files that a program can read and write. Everything saves itself in the browser.
- **Folders on your computer.** In Chrome and Edge, a project can be a real folder: the page reads and writes its `.xpp` and `.sql` files, so that other editors and Git can use them too. Other browsers can import a folder. All of them can download and upload a project as a .zip file.
- **Tables** with fields, indexes and methods, `select` with joins, groups and transactions, and a panel that shows the rows. A table can extend another one, and a view reads its rows from other tables. Small practice versions of CustTable, SalesLine and 26 more tables, such as CustTrans, InventSum and LedgerJournalTrans, are there from the start, with made-up rows.
- **Simple forms.** A form file shows the rows of one table in a grid, with buttons. Its form class, data source and buttons have the methods that F&O developers know, such as `init`, `active`, `validateWrite` and `clicked`. Chain of Command and event handlers work on them too. A form of F&O can do far more and looks different.
- **System classes** that real code uses: SysDa, Query and QueryRun, NumberSeq, UserConnection, SysExtensionAppClassFactory, FormJsonSerializer, RunBase, RecordInsertList, Set, Map and more.
- **T-SQL.** A `.sql` file runs SELECT, INSERT, UPDATE, DELETE, MERGE, CREATE TABLE, procedures and more on the same rows. X++ can send SQL too, with `Connection` and `Statement`.
- **Working versions.** Each run without an error keeps that version of the file, the last 20 of them. You can open, compare and restore them.
- **Unit tests.** A class that extends SysTestCase shows for each test method whether it passed.
- **Files from Visual Studio.** Choose the folder of an F&O model, and its classes, enums and tables become a project here. The page lists what it had to leave out, such as forms and security. A project can go back as the XML files of F&O. A file with half-written code goes along whole, or the page says why it cannot. Nobody has built such files in F&O yet, so check them there.
- **Share a program as a link.** The code is packed into the address itself, behind the `#`, which a browser does not send to any server. Whoever opens it gets the files as a new project. Nothing starts by itself.
- **Works without internet.** After the first visit, the page is on your computer and opens offline. Chrome and Edge can install it like an app, with the button under the files. On an iPhone or iPad, use Share and then Add to Home Screen.
- **26 exercises that check themselves**, from the first `info` to joins and transactions. Run calls your code with more values, says in plain words what is still wrong, and there are hints and a solution.
- **32 examples** from easy to hard.

## What it cannot do

Forms with more than a grid and buttons, reports, data entities, batch jobs, security and Microsoft's business logic are not part of it. The program then stops with "Not supported yet" and the line, because a wrong result would be worse.

So most programs from a real F&O project do not run here as they are, because they call Microsoft's code. Programs that need only the language, the system classes and the practice tables do.

[COMPATIBILITY.md](COMPATIBILITY.md) says for each function whether it was checked against the real compiler, only against the docs, or against no source at all.

Of .NET it knows the types that programs use most: `System.DateTime`, `TimeSpan`, `String`, `StringBuilder`, `Math`, `Convert`, collections, `Regex`, streams in memory and exceptions, with `using` and `byref`. Other types say "Not supported yet".

## How the results are checked

I have no F&O environment. The most important source is therefore a file with 817 X++ snippets and what the real compiler did with them. It is part of [MXTXppInterpreter](https://github.com/milnet92/MXTXppInterpreter) by Oriol Ribes Amenós, an X++ interpreter that runs inside of F&O. The file is here with its [MIT License](tests/conformance/LICENSE-MXTXppInterpreter).

| Snippets | |
| --- | --: |
| Same result as the real compiler | 744 |
| Left out, each with a [written reason](COMPATIBILITY.md#snippets-that-are-left-out-and-why) | 73 |
| Different result | 0 |

No other source is as good as this one, and it cannot grow without an F&O environment. So the rest is checked against other sources that do not come from this project's engine. `npm run cases` counts them, one case for each program or expression:

| Where the right answer comes from | Same result | Left out |
| --- | --: | --: |
| The real X++ compiler, see above | 744 | 73 |
| .NET 8, for the .NET types | 1,005 | 27 |
| SQLite, for select, join, group by, queries, views, changes of many rows and T-SQL | 1,010 | 0 |
| A second, simple calculation in the tests: numbers, texts, dates, collections, programs | 1,006 | 4 |
| Mathematics, the standard library of Python, or worked out by hand | 283 | 0 |
| The same work written in two ways, or done step by step in the debugger | 429 | 2 |
| Pages that say what the compiler refuses, and limits | 325 | 10 |
| Results that Microsoft has written on its pages | 236 | 12 |
| All | 5,038 | 128 |

No case gives a different result. Left out means that the playground says "Not supported yet", or that the source is about another version. These cases show that the engine does what the source says. **Only the 744 of the first line were checked against the real compiler.** Every example, exercise and business program also runs 20 times in a random order and must give the same result each time (`npm run repeat`).

The files from Visual Studio were compared with real ones: 89 tables with 112 indexes from [XppTools](https://github.com/TrudAX/XppTools) by Denis Trunin (MIT License). The test fetches them once, they are not part of this repo.

Twenty of the cases are [business programs](tests/programs) of 150 to 390 lines: from a stock reservation to a month-end report, with several classes, tables, transactions, events and unit tests. What they must print was worked out by hand first. Their rules are simple ones of our own, not Microsoft's posting logic.

Whatever these snippets do not cover follows [Microsoft's reference](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-language-reference). Of its 438 code examples, 226 run here as they are. Most of the others need tables or classes of F&O, or are only a part of a program. The reference names the messages of 34 of those that run: 28 are the same here, and [each of the other 6 has a reason](tests/learn.ts), such as the day of today. Points that no source answers are listed as [unverified](PROGRESS.md#unverified).

The .NET types were compared with .NET 8, in [1,124 small pieces of code](tests/dotnet/cases.txt). F&O runs on the older .NET Framework 4. Where the two differ, the playground follows the documentation of the older one, and [a list](tests/dotnet/differences.ts) names these points.

The T-SQL part was not compared with a real SQL Server. It follows [Microsoft's T-SQL reference](https://learn.microsoft.com/en-us/sql/t-sql/language-reference), and each test run compares random queries with SQLite.

## Your code stays with you

The code runs in your browser and is stored only there, or in the folder that you choose. The page sends it nowhere. A browser can clear its storage, so use a folder or download a project as .zip when it matters to you.

## Run it on your computer

You need Node.js 24.

```bash
npm install
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm test` | runs all tests |
| `npm run conformance` | compares with the results of the real compiler |
| `npm run cases` | runs every case with an answer from outside of the engine, and counts them for each source |
| `npm run compatibility` | runs all tests and writes COMPATIBILITY.md |
| `npm run learn` | fetches the code examples of Microsoft's X++ reference, runs them and counts why the others stop |
| `npm run stress` | runs heavy and endless programs with fixed limits for time and memory |
| `npm run repeat` | runs every example, exercise and business program 20 times in a random order and compares the results |
| `npm run build` | builds the page into `dist` |

## How it is built

TypeScript and Vite, without a framework. The engine in `src/engine` has no code for the page. It reads the text (lexer and parser), checks names and types, makes bytecode and runs it in a small virtual machine inside a Web Worker. Tables live in the memory of the worker, with joins and groups of its own. The T-SQL part has its own parser and works on the same rows. [PROGRESS.md](PROGRESS.md) has the details and the decisions.

The editor is [Monaco](https://github.com/microsoft/monaco-editor) (MIT License). Monaco does not support phones, so they get a smaller editor that is part of this project. The fonts are [Inter](https://fontsource.org/fonts/inter) for the page and [Atkinson Hyperlegible Mono](https://fontsource.org/fonts/atkinson-hyperlegible-mono) for the code (both SIL Open Font License). The dark and the red theme use the colours of "Rimuru Tempest" and "Rias: Crimson" from [Doki Theme](https://github.com/doki-theme/doki-master-theme) by Alex Simons (MIT License); a few are lighter here, so that every text is easy to read. The white and the navy theme have colours of their own. The artwork of that project is not used. The names of the practice tables and their fields come from Microsoft's [Common Data Model](https://github.com/microsoft/CDM) (CC BY 4.0), the names and numbers of the enums from [VS2022FO_OData](https://github.com/NathanClouseAX/VS2022FO_OData).

## License

[MIT](LICENSE)
