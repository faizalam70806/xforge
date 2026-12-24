# X++ Playground

Write X++ in the browser, press Run and see the result. No Dynamics 365 environment, no login, no server.

> **This is a learning tool.** It is not Microsoft's compiler, and it is not affiliated with Microsoft. Code that runs here must still be compiled in F&O.

Running X++ normally needs a development environment for Dynamics 365 Finance & Operations. That is a lot of money for somebody who only wants to learn the language, and Microsoft's free trial environments [do not support development with Visual Studio](https://learn.microsoft.com/en-us/power-platform/admin/unified-experience/admin-trials).

## What it can do

- **Editor** with X++ colours, suggestions, red underlines while you type and an error list in plain words.
- **Run and Stop.** The output appears in an Infolog. An endless loop does not freeze the page.
- **Projects** with folders, classes, enums and tables. Everything saves itself in the browser. A project can be downloaded and uploaded as a .zip file.
- **Tables** with fields, indexes and methods, `select` with joins, groups and transactions, and a panel that shows the rows. Small practice versions of CustTable, SalesLine and eight more tables are there from the start, with made-up rows.
- **Working versions.** Each run without an error keeps that version of the file, the last 20 of them. You can open, compare and restore them.
- **Unit tests.** A class that extends SysTestCase shows for each test method whether it passed.
- **20 examples** from easy to hard.

## What it cannot do

Forms, reports, data entities, .NET types, label files, batch jobs, security and Microsoft's business logic are not part of it. The program then stops with "Not supported yet" and the line, because a wrong result would be worse.

[COMPATIBILITY.md](COMPATIBILITY.md) says for each function whether it was checked against the real compiler or only against the docs.

## How the results are checked

I have no F&O environment. The most important source is therefore a file with 817 X++ snippets and what the real compiler did with them. It is part of [MXTXppInterpreter](https://github.com/milnet92/MXTXppInterpreter) by Oriol Ribes Amenós, an X++ interpreter that runs inside of F&O. The file is here with its [MIT License](tests/conformance/LICENSE-MXTXppInterpreter).

| Snippets | |
| --- | --: |
| Same result as the real compiler | 545 |
| Need .NET, so the playground says "not supported" | 235 |
| Left out, each with a [written reason](COMPATIBILITY.md#snippets-that-are-left-out-and-why) | 37 |
| Different result | 0 |

Whatever these snippets do not cover follows [Microsoft's reference](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-language-reference). Points that no source answers are listed as [unverified](PROGRESS.md#unverified).

## Your code stays with you

The code runs in your browser and is stored only there. The page sends it nowhere. A browser can clear its storage, so download a project as .zip when it matters to you.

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
| `npm run compatibility` | runs all tests and writes COMPATIBILITY.md |
| `npm run build` | builds the page into `dist` |

## How it is built

TypeScript and Vite, without a framework. The engine in `src/engine` has no code for the page. It reads the text (lexer and parser), checks names and types, makes bytecode and runs it in a small virtual machine inside a Web Worker. Tables live in the memory of the worker, with joins and groups of its own. [PROGRESS.md](PROGRESS.md) has the details and the decisions.

The editor is [Monaco](https://github.com/microsoft/monaco-editor) (MIT License). Phones get a plain text field, because Monaco does not support them. The font is [Atkinson Hyperlegible Next](https://fontsource.org/fonts/atkinson-hyperlegible-next) (SIL Open Font License).

## License

[MIT](LICENSE)
