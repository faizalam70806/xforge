# Progress

Read this first in a new session. "Continue" means: go on with the first open step.

## Steps

1. **Done: a thin version of the whole thing.** Editor, Run, Stop, Infolog, Error List, files and folders, a small part of the language.
2. **Done: the whole language.** 221 of the 229 cases that need neither D365 nor .NET pass, the other 8 are in the skip list with a reason.
3. **Done: classes**, system classes, SysTestCase. The six rule tests from D365FO-Vendor-Delivery-Management pass (`tests/rules.test.ts`).
4. **Done: tables and data.** All 545 cases in scope pass, 37 more are in the skip list with a reason.
5. **Done: working versions, examples, .zip, README, COMPATIBILITY.md, CI.** The page was looked at in light, dark and at 375 px.
6. **Done: better for beginners.** T-SQL, real folders, help in the editor, more system classes, a new design. See "State after step 6".
7. **Done: the .NET part**, and a calmer red theme. See "State of step 7".
8. **Done: published.** Repo https://github.com/faizalam70806/xforge, page https://faizalam70806.github.io/xforge/. Each push to main runs all tests and then updates the page.

9. **In work: more upgrades**, in this order. Each one is tested and committed before the next.
   - Done: the debugger, exercises that check themselves, share links, F&O files in and out, offline use, a better editor for phones.
   - Done, more of X++: label files, text files, tables that extend a table, views, tables with validity periods, simple forms.
   - Not started, needs a decision: accounts and cloud storage. See "Accounts: what to decide".

10. **In work: version 2**, in stages, on the branch develop-v2. "next" means the next stage. One stage at a time, then show it to the owner. See "Step 10: the stages".

## Step 10: the stages

Rules for all of them:

- Only the page with the compiler. XFORGE Studio has a repo of its own. Its files are read there and never changed from here.
- Work and commit on develop-v2. Push only after the owner says yes. A push to main updates the live page, so each stage goes into main as one merge commit, and one `git revert -m 1` takes it back.
- No server, no login, no new dependency without asking. The browser database stays at version 3, and the ids of the exercises never change.
- X++ behaviour only from a source: the 817 snippets of the real compiler, Microsoft Learn, real F&O files. The rest goes under "Unverified". "Not supported yet" is better than a wrong result.
- A stage is done when `npm test`, `npm run conformance` (743 right, 0 wrong) and `npm run build` pass, the page was looked at in the browser at 1366x768 and 375 px, light and dark, a file saved with the live version still opens, and README, COMPATIBILITY.md and this file are up to date.

The stages:

1. **Done: repairs.** The index rule of F&O tables, an export that says what it cannot take along, a preview for links to the page. See "State of stage 1".
2. **Done: paste and run.** See "State of stage 2".
   - Run starts pasted methods without a class, whatever modifiers they have. The code in the editor stays as it is. A quiet line says that in F&O this belongs into a class, with a button that does it. If a method needs values, the page says so and has a button that writes the call.
   - `npm run learn` fetches the code examples of Microsoft's X++ reference (learn.microsoft.com, dynamics365/fin-ops-core/dev-itpro/dev-ref, pages listed in dev-itpro/toc.json) into node_modules/.cache, runs them and counts the reasons why the others stop. Microsoft's texts do not go into the repo.
   - Baseline: 438 examples with code, 119 run as pasted, 221 with the methods put into a class.
   - Done when at least 221 run and each other one has a reason. "Runs" is not "right": compare the output where the page names it.

   Before stage 3 come R1 to R4. Their goal: from 743 to 5,000 checked cases, more complex programs that run, strong limits, and an engine that never crashes or gives a silent wrong result. A stage of these is done when `npm test`, `npm run conformance` (743 right, 0 wrong), `npm run compatibility -- check`, `npm run stress` and `npm run build` pass, no older test was removed or made weaker, and this file is up to date. Commit in small steps, then show before and after numbers in a short table.

- **R1, done: strong engine.** See "State of R1".
   - Repair the causes of the slow cases. Keep an index between selects and update it on insert, update, delete, rollback and change of company. Targets on the owner's laptop: 100,000 times `container +=` under 2 s, a Map with 200,000 text keys under 2 s, 20,000 selects by key in 20,000 rows under 2 s.
   - One memory budget for everything a program holds: texts, containers, collections, objects, rows, Infolog. At the limit the program ends with a plain message that names the line and the likely cause. Smaller budget on phones.
   - No slice over 100 ms. Stop works within 300 ms, also inside of a large select, sort or insertDatabase.
   - Raise a limit only where a measurement shows that it is safe: open calls (5,000 before R1), rows per table (100,000).
   - If the worker still dies: the code stays, the rows are those from before the run, the page says what happened, and the next Run works.
   - `npm run stress` with fixed time and memory limits, also in CI.
- **R2, done: test system, first 2,500 cases.** See "State of R2". One case is one program or expression with an answer that does not come from this engine. Each case stores its source. Never write an expected value by copying what the engine prints.
   - Sources and targets for all 5,000: real compiler 743 (cannot grow without F&O); .NET 1,000 (588 exist), only where X++ and .NET mean the same; X++ select, join, group and set-based changes against node:sqlite 1,000 (the idea is in `tests/sql-compare.ts`, its 2,000 T-SQL queries do not count here); numbers, texts, dates, containers and collections against a second, separate and simple calculation in the tests 1,000; complex programs with an answer known from mathematics or worked out by hand 400; the same program written in two ways, or run normally and step by step in the debugger 400; code that must be refused and limits that must hold, with a page as source 457.
   - Generated cases use a fixed seed. Cases that differ only in their numbers count once. If a source gives fewer good cases, report the lower total. Never fill up with weak ones.
   - A wrong result found on the way: repair the engine, keep the case. If no source decides who is right, list it under "Unverified".
   - `npm run cases` prints the count for each source, and right, wrong and left out. Test files run in parallel. The laptop has 8 GB memory. The whole CI run takes less than 5 minutes.
- **R3, done: complex programs.**
   - Language gaps found in real F&O code: a boolean as value of NoYes, `? :` with an anytype and another type, sleep, breakpoint, pack and unpack of Query and QueryRun.
   - Practice tables with fields and relations: InventSum, InventDim, CustTrans, VendTrans, CustInvoiceJour, CustInvoiceTrans, LedgerJournalTable, LedgerJournalTrans, HcmWorker. Fields from github.com/microsoft/CDM (CC BY 4.0, name it in the README), rows made up, load only when used.
   - Classes, each only as far as a source describes it: NumberSeq, SysDa, MenuFunction, FormJsonSerializer, CommaTextIo, UserConnection, SysExtensionAppClassFactory.
   - Chain of Command and event handlers on the simple forms.
   - Do not copy or guess Microsoft's business logic.
   - Targets: 40 of 50 typical programs (now 16), all 10 complex ones (now 9), and 20 new programs of 150 to 400 lines with several classes, tables, transactions, events and unit tests, such as stock reservation, invoice matching and journal posting with rollback. Show the owner the list of the 20 before writing them.
   - The list, approved on 2026-12-30. The rules in the programs are simple ones of our own, and each expected value is worked out before the engine runs the program:
      1. Stock reservation by warehouse; too little stock takes the whole order back.
      2. Invoice matching: order, receipt and invoice, with a tolerance.
      3. Journal posting: debit equals credit, one wrong voucher takes everything back.
      4. Customer settlement: oldest invoice first, part payments, and undo.
      5. From the order to the invoice: several deliveries, discount, tax, rounding.
      6. Vendor payment run: due invoices, totals for each vendor, a limit of the bank.
      7. Stock value: FIFO and moving average, both with the same total quantity.
      8. Material planning: bill of materials with levels, lead times.
      9. Production order: states, material, scrap.
      10. Warehouse picking: one pick list for several orders, the way through the locations, shortages.
      11. Price engine: the discount class comes from an attribute, prices by date.
      12. Number sequence: a rollback gives the number back, gaps are found.
      13. Approval workflow: levels by amount, delegates, history.
      14. Credit control: Chain of Command and events of a table stop an order.
      15. Bank statement: read a CSV file, match it with transactions, list the wrong lines.
      16. Fixed assets: purchase, years of depreciation, profit or loss when sold.
      17. Batch job: pack and unpack, retry after a conflict, go on in the middle.
      18. Foreign currency: rates by date, revaluation at the end of a month and its reversal.
      19. Order desk: a form with a grid, buttons and event handlers.
      20. Report at the end of a month: aging, best customers, CSV, compared with SQLite.
   - Done on 2026-12-30, see "State of R3". The target of 40 typical programs was not reached: 27 of 50.
- **R4, done: 5,038 cases, and proof.** See "State of R4".
   - Fill the remaining cases from the table in R2.
   - Reliability run: every example, exercise and complex program 20 times in random order, with the same result each time.
   - In the browser: Run, Stop, reload during a run, two tabs, offline, a file saved with the live version, 1366x768 and 375 px.
   - README and COMPATIBILITY.md show the count for each source. Write "743 checked against the real compiler", never "5,000 checked against the real compiler".

3. **Open: learning path.**
   - Chapters in order, from the first info to tables, Chain of Command, events, unit tests and forms. A lesson has at most 8 short sentences, one example that runs, and one exercise that checks itself.
   - The 26 exercises get their place in it. New ones for enum, switch, group by, delete, ttsabort, Query, Chain of Command, event handler, SysTestCase, form.
   - Progress is visible, "Continue" opens the next lesson, each lesson has a link. A new visitor sees two ways: learn step by step, or just write code. Lessons load when needed and work offline.
   - First show the list of lessons and one finished lesson, and wait for the OK.
   - Done when a test solves every exercise, no starter code passes, and every example runs.
4. **Open: language gaps.**
   - Rank them by how often they stop an example in `npm run learn`, then by "Known gaps". Show the list, then build from the top what has a source.
   - Candidates: extended data types as files of their own (the engine of Studio can do it, commit 43f4f87), missing functions such as weekOfYear, guidFromString and real2Int, SysDa, CommaTextIo, number sequences.
5. **Open: check against real F&O.**
   - One X++ class out of the points under "Unverified" that a program can test. Somebody with an environment builds and runs it once. It writes lines such as "E07=1010" to the Infolog and leaves no data behind.
   - On the page: paste these lines, see what differs, open a GitHub issue with them. The page itself sends nothing.
   - "Not supported yet" gets a link that opens an issue with the missing name only, never with the code.
6. **Open: debugger and phone.**
   - Breakpoints with a condition, own expressions to watch, the breakpoint statement.
   - Phone: search in a file, rename, go to definition. Give the owner 10 things to try on a real phone and repair what comes back.

Not in step 10: accounts, cloud storage, reports, batch jobs, data entities, anything of Studio.

### State of stage 1

- F&O tables: an index without `AllowDuplicates` is unique, and a non-unique one says `AllowDuplicates` Yes. Source: the 112 indexes of github.com/TrudAX/XppTools (MIT), 59 of them unique. `tests/xpptools.ts` fetches one fixed commit into node_modules/.cache, `tests/fo-real.test.ts` compares. Without internet the test is left out, but in CI it fails then.
- A table that somebody imported before this repair keeps the wrong "unique" in its file. It has to be imported again, or changed in the grid. The same goes for F&O files that an earlier version of this page has written: there, no `AllowDuplicates` meant "not unique".
- Export: `splitCode` in `src/store/fo-files.ts` gives a reason for brackets that are not closed, a missing `;`, a method or class without a name. Before, an open bracket stopped the whole export with an error. What stands below the last class goes along with it. `tests/export-code.test.ts` breaks a class in thousands of ways and counts the letters.
- Both repairs come from Studio (02beb32, only the index rule, and 85207d5). The reason for a class without a name is new.
- Still lost without a word in the export: a comment above or between `using` lines, and a second class in a table file (which the page marks as an error). The first one is repaired in the rest of 02beb32.
- Preview for links: the tags in `index.html`, the picture `public/preview.png`. Its source is `.github/preview.svg`, made from the parts of the banner and turned into a PNG with librsvg; ImageMagick's own renderer makes corners in the curves. The picture is not in the list of offline files. A share link shows the same preview, because its code stands behind the `#`.

### State of stage 2

- Methods without a class go into a hidden class with the name of the file (`ClassDecl.pasted`, made in the parser, named by `namePasted` in `src/engine/pasted.ts`). The checker lets the statements beside them call them by their bare name. The text in the editor does not change, and other files cannot use this class.
- What Run starts: the statements outside of the methods if there are some, else `main(Args)`, else each method that no other one calls and that needs no values, one after the other. A parameter of the type `Args` needs none, Run gives it one.
- The quiet line below the messages is a `Note` with a text and buttons (`noteFor`, `nothingFor`). "Put it into a class" writes a `main` that does what Run did. "Write a call of ..." writes one with sample values, such as 1 and "text". Both can be undone with Ctrl+Z. After a change of the code, the button asks for a new run.
- An exercise still wants a function without modifiers and a call below it. The export for Visual Studio leaves such a file out and names the button.
- `npm run learn` (`tests/learn.ts`): 438 examples with code on 48 pages, fetched on 2026-12-27. **225 run** (before: 119, goal: 221). The others: 119 need something of F&O, 38 are a part of something, 22 have only a class or a method that somebody has to call, 16 use something that is not supported yet, 11 end with an error, 7 have a mistake. `-- open` lists each one with its reason, `-- page:line` shows one, `-- fresh` fetches again. The pages are in node_modules/.cache/learn and not in the repo.
- Of the examples that run, the reference names the messages of 35. 29 are the same. The other 6 are in `DIFFERENT` with the reason. For the remaining 190 nobody knows if the result is right.
- "Put it into a class" was tried on all 128 examples that offer it: each class compiles and gives the same messages as Run did. The script for it is not in the repo.
- Looked at in the browser: 1366x768 and 375 px, light and dark, step by step in a pasted method, and a file that the live version had saved. Not tried: a real phone.

### State of R1

Measured on the owner's laptop with Node 24, before (c925990) and after:

| Program | Before | After | Longest slice after |
| --- | --- | --- | --- |
| 100,000 times `container +=` | 29.6 s | 0.2 s | 14 ms |
| Map with 200,000 text keys | 13.7 s | 0.3 s | 8 ms |
| 20,000 selects by key in 20,000 rows | over 14 s | 0.5 s | 30 ms |
| 5,000 selects by key in 5,000 rows | 9.8 s | 0.1 s | 22 ms |
| 10 million loop steps | 0.9 s | 0.9 s | 3 ms |
| Endless List, endless Map of Lists | no message, memory full | a plain message after 0.7 s and 1.2 s | 42 ms |

- **Index.** `KNOWN` in `src/engine/data/store.ts` holds what is known about the rows of a table: unique keys, rows by value for each field that a search used, and if the RecIds are in order. Every change of a row goes through `exchange`, which updates it. An open transaction keeps only the rows that it changed (`Before`), not a copy of the table.
- **Long steps in parts.** An operation on many rows or elements is a generator (`Steps`). The VM runs it with `advance`, and goes on with `state.work` in the next slice. `finish` runs one to its end. A new function that can take long needs `steps` instead of `run` (see `inParts` in `src/engine/library/builtin.ts`).
- **Memory.** `src/engine/memory.ts`. The VM adds up what each instruction makes. When that reaches the budget, `countMemory` walks through everything that the program can still reach and counts it, in parts. The budget is 256 MB on a computer, 160 MB with 4 GB of memory, 96 MB on a phone. The count is an estimate, 0.8 to 1.3 times of what V8 uses; rows are counted up to 3 times too high.
- **Limits.** Open calls went from 5,000 to 50,000: 84 ms, 24 MB. A List may have 5 million elements. Rows per table stay at 100,000: at 90,000 rows the page stands still for 120 to 136 ms while it takes them over, and twice as many would break the 300 ms for Stop.
- **Stop.** The worker answers `stopping` at once, takes back a statement that is half done (`Execution.end`), and sends the rows. Without an answer after 250 ms the page throws the worker away and says that the rows are those from before the run. Measured in the browser: 11 to 24 ms in a loop or a sort of 90,000 rows, 83 to 230 ms in an update of 90,000 rows, 256 ms when the worker had to go.
- **Dead worker.** A running program says `alive` each second. After 12 silent seconds, or an error of the worker, the page starts a new worker and says what happened (outcome `lost`). Tried in the browser with a worker that ended itself: the message came, the rows were the old ones, the next Run worked. A worker that V8 ends because of its memory was not seen, because the budget ends the program before.
- **Repaired on the way.** After Stop, an error or `ttsabort` inside of a transaction the page said "Rows changed in ..." although nothing was stored. Now it says so only for committed changes.
- **Tests.** `tests/strong.test.ts` (12 tests, one of them compares 960 random changes with a model made of plain lists) and `npm run stress` (`tests/stress.ts`, 32 programs, limits for time, slice, Stop and memory, about 35 s, also in CI). The programs of the owner gave the list of cases. They were written anew with answers from arithmetic, none was copied. In CI all 32 were within their limits on 2026-12-30 (longest slices 145 and 102 ms, the limit there is 250 ms).

### State of R2

`npm run cases` on 2026-12-30, 13 s on the owner's laptop:

| Where the answer comes from | File in `tests/cases` | Before | Right | Wrong | Left out | Goal |
| --- | --- | --: | --: | --: | --: | --: |
| the real X++ compiler | `compiler.ts` | 743 | 743 | 0 | 74 | 743 |
| .NET 8 | `dotnet.ts` | 588 pieces of code | 759 | 0 | 26 | 1,000 |
| SQLite | `sqlite.ts` | 0 | 640 | 0 | 0 | 1,000 |
| a second calculation | `second*.ts` | 0 | 576 | 0 | 4 | 1,000 |
| mathematics or by hand | `known.txt`, `business.txt` | 0 | 154 | 0 | 0 | 400 |
| two ways, or step by step | `twice.ts`, `pairs.txt` | 0 | 429 | 0 | 2 | 400 |
| must be refused, limits | `refused.txt` | 0 | 185 | 0 | 5 | 457 |
| written on Microsoft's pages | `documented.txt` | 0 | 236 | 0 | 12 | none |
| All | | | 3,722 | 0 | 123 | 5,000 |

- **What counts.** `case.ts` says what a case is, `run.ts` counts. A case counts once for programs that differ only in their numbers (81 more do). In a kind with a generator, other names and texts do not count either. A kind runs in a process of its own, four at a time.
- **To look closer:** `npm run cases -- sqlite` for one kind, `-- sqlite:join` for the cases with "join" in their name together with code and source, `-- left` for the reasons why cases are left out.
- **Generators** (`Dice` in `case.ts`) have a fixed seed. For .NET the code is in `tests/dotnet/cases.txt`; `node tests/dotnet/cases.ts --write` asks the .NET SDK again.
- **Left out** means that the engine says "Not supported yet", or that .NET 8 and the .NET Framework of F&O differ. It never means a wrong result.
- **Do the cases notice a mistake?** Tried in a copy of the engine with six mistakes, one at a time: `<=` turned into `<` in a where (33 cases wrong), `addEnd` at the wrong end (34), notexists turned round (77), decRound with one place more (17), `is` with null (1), `#if.X()` (1).
- **Microsoft's pages.** `documented.txt` holds small expressions and programs in own words, each with its page: five pages of functions, the pages about operators, syntax and types, 32 pages of the handbook of AX 2012, five pages about collections. The handbook is about an older compiler, so the real compiler and the reference stand above it. The pages of single methods of the collections were not read, because the site refused so many requests.
- **Public code on GitHub.** The unit tests that were found there (`SysTestCase`) test classes of their own project or need tables of F&O, so none became a case.
- `tests/empty.test.ts` uses empty objects, records and values in 320 places. None may crash the engine.

Repaired in R2, each with a case:

- `is` with an object that is null read the program from the wrong place. The result was an empty text, and sometimes a crash.
- `Dictionary.TryGetValue(key, byref value)` with a number crashed the engine.
- Accepted before and refused now, as Microsoft's pages say: a readonly field that is changed outside of its constructor, `new` of a static class, a default value for a parameter of a delegate, an X++ object in a container (also while the program runs, when it comes out of an anytype).
- `@class`, a keyword as a name, was not read.
- `null` for a number or a text, an object for a number, and date + date are mistakes now. Before, the message was "Not supported yet".
- `#if.X()` asks only whether X is there (handbook of AX 2012).
- `DateTimeUtil::newDateTime` takes a time zone, and an unknown zone says that the playground has only UTC.
- The number of DateSeparator::Dot is 2 (handbook of AX 2012).

Gaps that the cases showed, for R3 or later: `retry` together with `finally`; `? :` with an anytype or a container and another type; `mod` on a field in a where; start values for arrays; `dimOf` for an array of objects; a class that inherits a constructor with values; `throw` with a str; toString of a Map; a container in a Set; a str in a collection of integers; strKeep with letters that differ in case; hex numbers over 32 bits; `<=3` and ranges of dates in a QueryBuildRange; time zones other than UTC; `Global::weekOfYear`, `guidFromString`, `utcDateTime2SystemDateTime`, `real2double`, `corrFlagGet`; `definitionString` of Struct and MapEnumerator; of .NET BitConverter, SortedList, SortedDictionary and some members of String and Math.

### State of R3

| | Before R3 | After R3 |
| --- | --- | --- |
| Typical F&O programs that run, of 50 | 16 | 27 |
| Complex programs without tables, of 10 | 9 | 9 |
| Business programs of the approved list, of 20 | 0 | 20 |
| Checked cases, all sources | 3,723 | 3,743 |

- **The 20 programs** are in `tests/programs`, 150 to 390 lines each, and run with `npm test` and `npm run cases`. The head of `read.ts` explains the format. The answers were worked out by hand and stand in the head of each file. For number 20, `tests/big-programs.test.ts` adds up the same numbers with SQLite. The rules in them are simple ones of our own, not Microsoft's posting logic, and nobody has compiled them in F&O.
- **New in the engine:** eight business tables with rows, Ledger, SysDa, UserConnection, NumberSeq, SysExtensionAppClassFactory, FormJsonSerializer, SRSReportDataProviderBase, `join forupdate`, `parmExceptionExpected` of SysTestCase, Chain of Command and event handlers on forms.
- **Wrong results that the programs showed, all repaired:** a DataEventHandler did not see a table without code. `parmValidateResult(false)` in a Validating event did nothing without a word, now it is refused. The events Written and Deleted of a form came although the row was not valid or somebody had said no.
- **Mistakes in our own programs, where the engine was right:** the order of groups without `order by`, `orig()` after the update, a file that was read before it was closed, and the place of a new row in a grid.
- **What the other 23 typical programs need:** Microsoft's own business code (SalesFormLetter, ledger journals, dimensions, createLine, the standard forms), a server (batch, HttpClient, workflow, files of the browser), or a source that nobody has found (CommaTextIo in quotes, MenuFunction). One of them is wrong X++: its attribute does not implement SysExtensionIAttribute.
- **Unverified since R3:** a number of a continuous sequence after abort() comes first again. Handlers of form events run after the code behind super() in the form. The order of members in JSON is known from one payload that Microsoft's support team shows. A test with an expected message passes when the last error in the Infolog has this text.

### State of R4

`npm run cases` on 2026-12-30, 18 s on the owner's laptop. `npm run cases` fails when the table in the README has other numbers, and COMPATIBILITY.md takes its table from there.

| Where the answer comes from | File in `tests/cases` | After R3 | Right | Wrong | Left out | Goal |
| --- | --- | --: | --: | --: | --: | --: |
| the real X++ compiler | `compiler.ts` | 744 | 744 | 0 | 73 | 743 |
| .NET 8 | `dotnet.ts`, `tests/dotnet/cases.txt` | 759 | 1,005 | 0 | 27 | 1,000 |
| SQLite | `sqlite.ts`, `sqlite-more.ts` | 640 | 1,010 | 0 | 0 | 1,000 |
| a second calculation | `second*.ts` | 576 | 1,006 | 0 | 4 | 1,000 |
| mathematics, Python or by hand | `known.txt`, `business.txt`, `python.txt`, `tests/programs` | 174 | 283 | 0 | 0 | 400 |
| two ways, or step by step | `twice.ts`, `pairs.txt` | 429 | 429 | 0 | 2 | 400 |
| must be refused, limits | `refused.txt` | 185 | 325 | 0 | 10 | 457 |
| written on Microsoft's pages | `documented.txt` | 236 | 236 | 0 | 12 | none |
| All | | 3,743 | 5,038 | 0 | 128 | 5,000 |

- **Only 744 of them were checked against the real compiler.** The rest shows that the engine does what another source says. It is no proof for F&O.
- **Two kinds are below their goal:** 283 of 400 and 325 of 457. More programs of these kinds would have repeated what is there. Kinds with a generator give the difference.
- **Python** (`python.ts`, `python.txt`): each program does by hand what the standard library of Python does, such as MD5, calendars, statistics and fractions. `node tests/cases/python.ts --write` asks python3 again. 15 programs were thrown away, because another case does the same work.
- **Do the new cases notice a mistake?** Tried one at a time: sum of a view (6 cases wrong), notexists (85), notexists in SysDa (15), the last day of a month (55), `&&` turned round (the run does not end).
- **Reliability** (`tests/repeat.ts`): 32 examples, 26 exercises with the solution and with the first code, and 20 business programs are 124 different runs. 20 rounds in random order, 2,480 runs in one process, gave the same messages, errors, steps and rows each time. The clock stands still in this test: rows keep the time at which they were made, and that was the only difference with the real clock.
- **In the browser** (the build of this state, at 1366x768 and 375 px, light and dark): a file that the live version had saved opens after the update and says the same. Stop ends an endless loop with inserts after 28 ms, and its finished transactions stay. A reload in the middle of a run brings back the code and the rows from before the run; what the run had written until then is lost, because rows are stored when a run ends. Two tabs show the same code and the same rows. With the server switched off, the page opens, runs programs and stores rows. No errors in the console. Not tried: a real phone, Firefox and Safari.

Repaired in R4, each with a case:

- An enumerator of a List, Queue or Dictionary of .NET in a variable of the type System.Collections.IEnumerator crashed the engine.
- A MemoryStream made from an array did not see changes of the array. Math.Min of two equal decimals gives the second one, as .NET does (1.1 and 1.10).
- Accepted before and refused now, as Microsoft's pages say: `delete_from` with an inner join, a join in a select inside of an expression, `public` in front of a delegate, a method that is not static in a static extension class, a variable as the value of an attribute, `toString` of an Object with a value.
- Refused before and accepted now: `const container Pair = [1, 2]` and `const Object Nothing = null`.
- New: encodings UTF-32, UTF-16 big endian and Latin 1, dates of OLE and of files, `Math.IEEERemainder`, source and help link of an exception.

## State of step 9

- Debugger, engine (`src/engine/debug.ts`): a program that starts with `debug` gets a `HALT` in front of each statement, all others stay as they are and lose no time. `state.debug` holds the breakpoints and how to go on. `Inspector` turns the values into text and gives what is inside of them on request. `linesToStop` tells which lines have a statement.
- Debugger, page: `src/debugger.ts` (breakpoints, bar with the steps, values under the pointer), `ui/debug-view.ts` (Variables). The breakpoints are part of the look of the page (`view-state.ts`), not of the project. Run uses them when there are some.
- Not in the debugger: conditions on breakpoints, changing a value, own expressions to watch, SQL scripts.

- Exercises: `src/exercises.ts` has the tasks, `src/engine/judge.ts` checks an answer (output, calls with expected values, small programs that look closer, words that the code must have; 3 seconds at most), `ui/task-view.ts` is the sheet beside the code. In the tree they are items with `task`: the text can change and is stored, the name and the place cannot. Each one runs alone, on fresh practice rows.
- `tests/exercises.test.ts` solves each exercise and checks that nobody passes with the first code. To add one, add it to the list; its `id` must never change, because the answers are stored with it.

- Share links: `src/store/share.ts` packs the files (`#program=1.` and base64url of a checksum and the deflated JSON) and checks what comes in, because anybody can write a link. `ui/links.ts` copies and opens them. A link to a file takes along what `neededFiles` finds. Rows and folders are not in it. Longer than 60,000 characters is refused, from 8,000 on the page warns.

- F&O files: `src/store/fo-files.ts` reads and writes the XML of classes, enums and tables, `store/xml.ts` is a small XML reader without DTD. Ways in: a folder, a .zip, single files, dropping them. `readModel` lists what stays out. Extended data types of a model become the plain type of the field. Label files in en-US come along, other languages do not.
- Export cuts a class only at its braces, so code goes along that the playground cannot run. Statements without a class become a class with `main`. Methods without a class stay out, with a reason (stage 2 of step 10).
- `tests/rules.test.ts` and `tests/fo-files.test.ts` use the files of a real project: 14 objects go in and out without a change.
- Offline: `src/offline/service-worker.js` keeps the files of a version, `offline/build.ts` puts the list and `index.html` into it (`dist/sw.js`), `offline/page.ts` registers it, only in a build. A new version waits: a message offers it, or the next visit with a single tab brings it in. The files of the version before stay for other tabs. Phones do not load the big editor.
- Looked at in a real browser with the server's files taken away: opening, running a program, changing to a new version. The browser says that the page can be installed. Not tried: a real installation, Safari and Firefox.
- Phones: `ui/touch-editor.ts` is a transparent text field over the coloured text, so every phone keyboard works as usual. `ui/grammar.ts` has the colour rules for it and for Monaco, `ui/typing.ts` indents, snippets and undo. With the keyboard open, the page shows only the code (`typing` on the html element).
- Phones, why no other editor: CodeMirror works on phones too, but it would be about 13 more packages. The own one has 500 lines.
- Phones, looked at in Brave as an emulated phone (375 px, touch, open words as phone keyboards send them). Not tried: a real phone. For Safari on iPhones there is a correction of 3 points in the style that nobody has checked.
- The icons in `public` are the logo as PNG, made once with ImageMagick. In `icon-maskable.png` it is smaller, because phones cut the edges off.
- Unverified: no F&O environment has read an exported file. `.axpp` packages are not supported.

- Label files: `src/engine/labels.ts` reads `Key=Text` lines, the checker puts the text in the place of `"@File:Key"`. The eight label cases of the real compiler pass with a label file of the project (`tests/labels.test.ts`). Only English (`.en-us.label.txt`), and a renamed label file or key does not change the code.
- Text files: a program reads and writes the files of its project that end in .txt, .csv, .tsv, .json or .log (`src/engine/data/disk.ts`), with TextIo and AsciiIo (`library/files.ts`) and with .NET (`clr/library/files.ts`). `StoredData.files` carries them in, and out only what changed. A path is a name, or a name in `C:\` or `C:\Temp`.
- Microsoft's pages about TextIo leave gaps. The program stops where the standard delimiter between fields would count, and for reals, dates and enums. Unverified: the status at the end of a file (here FileTooShort), an empty line (one empty field), null for a missing file (the examples of Microsoft test for it).
- Table inheritance: the design of a table has `extends`, `abstract` and `relation` (the field that F&O calls InstanceRelationType). `inherit` in `hierarchy.ts` puts the base table into the class chain, so fields, methods and casts work as for classes. All rows of an inheritance are together under the name of the first table (`TableCode.root`), and `kinds` tells which of them a table sees. Each table is stored for itself.
- A select into a variable of the base table changes the class of the record to that of its row (`Buffer.declared` keeps the one of the variable). Rules and tests come from Microsoft's pages about AX 2012 and from eight snippets of the real compiler. The practice table DirPartyTable can be a base table, so a DirPerson of one's own works.
- Views: a view is a table file whose design has `sources` and `ranges` instead of indexes (`src/engine/views.ts`, `ui/view-form.ts`). `linkViews` finds the fields behind it and their types, `viewRows` in `data/query.ts` reads the rows new for each search. Rules from Microsoft's page "View Basics": inner joins only, totals for each field, read-only. Without a company in the first table, the view has none.
- Tables with validity periods: `periods` in the settings line of the design (type, index with the key, gaps), checked in `src/engine/periods.ts`. `data/periods.ts` finds the valid rows for a search and keeps the periods apart in an update. The rules come from Microsoft's pages "Effects of Valid Time State Tables on Read and Write Operations" and "Date effectivity". What they leave open stops the program: an insert that overlaps, a change that covers a whole other period, a new period for a row that is not valid now or that starts today.
- Unverified for validity periods: after an update with CreateNewTimePeriod the variable holds the new row, the new row has the new RecId, and the old one ends a day (or a second) before now. SQL scripts see and change all rows without these rules, as a database does.
- Unverified for views: with totals, the fields without one make the groups, no rows give no group, and RecId is 1010 for each row. Not there: views from a query object, computed columns, outer joins, T-SQL on a view of X++, and views in F&O files.
- Simple forms: a form file is a class that extends FormRun, with a design behind it as in a table file (`src/engine/forms.ts`: caption, table, what somebody may do, fields, buttons). The checker gives the form the hidden variables `Table`, `Table_ds` and one for each button, and turns the classes inside of it into classes such as `Form.CustTable`. FormRun, FormDataSource, FormButtonControl, FormDataObject and FormDesign are X++ (`system/forms.ts`). `library/forms.ts` makes the parts and the `FormView` that the page shows.
- The form and the page take turns: `formEvent` stops the program with a question of the kind `form`, and the answer is one thing that somebody did (`row`, `edit`, `new`, `save`, `undo`, `delete`, `click`, `close`). `ui/form-window.ts` shows it over the editor and keeps what somebody does while the program is busy. An error in a method goes to the Infolog, and the form stays open.
- The record of a form is one object, shared by the form and its data source. So these stop with "Not supported yet": another value for it, a select into it, and `update` or `delete` of it in the code. `Table_ds.write()` and `delete()` do that.
- Not in forms: more than one data source, other controls, lookups, a check of foreign keys, choosing several rows, temporary tables, menu items, form extensions and event handlers, forms in F&O files.
- Unverified for forms, because only two pages about AX 2012 describe the order: `init` and `run` of the form run around those of the data source. A changed row is saved in front of another row, a click on a button and closing. `active` also runs when there is no row. What the code changes shows without `refresh`. `validateDelete` asks the question. A form reads 1,000 rows at most.
- Not with inheritance: temporary tables, T-SQL, handlers for events of tables, `insert` of a record that was read through the base table. Unverified: a derived table takes over company, created and modified from the first table.

- Before a push: the version that is live was opened, a program changed and run, then this version at the same address. The code, the kept version and the rows were still there. All tests pass in a fresh clone too.

## Accounts: what to decide

Nothing of this is built. The page still has no login and no server, and says so. Looked up in December 2026:

- **Stay without accounts.** Costs nothing, and nobody else's data is in our hands. To take work to another computer there are the .zip file, a real folder (Chrome and Edge) and the share link.
- **Firebase, plan Spark.** 1 GiB and each day 50,000 reads and 20,000 writes without cost; over that it stops instead of sending a bill (https://firebase.google.com/docs/projects/billing/firebase-pricing-plans, https://firebase.google.com/pricing).
- **Supabase, plan Free.** 50,000 users a month and 500 MB, but a project pauses after a week with little use (https://supabase.com/pricing). For a small page that can happen often.
- **Files in the GitHub account of the student.** The storage would be theirs, but the way back from the login needs a secret that a page without a server cannot keep (https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps). Not settled whether it works without one.

Proposal: stay without accounts until students ask for it. If it is wanted, take Firebase, as something that nobody has to use. It then needs a project that the owner creates, a privacy page (which data, where, how long), a button that deletes the account with all files, rules that let everybody read only their own files, and a way to deal with two computers that changed the same file.

## State of step 7

- Works: the types in `src/engine/clr/library/`, `using`, `byref`, `catch (e)`, CLRInterop, AifUtil. `clr/check.ts` checks, `clr/run.ts` runs.
- Conformance: 732 pass, 85 skipped, 0 open, 0 wrong. Correction: earlier notes say that 235 snippets need .NET. It was 200. The other 35 compare the SQL text for the database server and are in the skip list now.
- `tests/dotnet/` holds 588 pieces of code with the results of .NET 8. `node tests/dotnet/cases.ts --write` makes them again and needs the .NET SDK.
- Help in the editor: `clr/help.ts` gives the suggestions, explanations and parameters of .NET. Members that the playground does not have are explained, but not suggested.
- Examples 25 and 26 use .NET.
- Looked at by hand in all three themes and at 375 px: running, Stop, versions after a reload, the Error List, a program that asks for input.
- Unverified: the messages of .NET exceptions follow the .NET Framework from its documentation, not from a run.

## Commands

- `npm run dev`: the page at http://localhost:5173/xforge/
- `npm test`: all tests, in Node without a build
- `npm run conformance`: counts and wrong results against the real compiler; add `-- open` for the gaps
- `npm run cases`: every case with an answer that does not come from this engine, counted for each source
- `npm run compatibility`: runs all tests and writes COMPATIBILITY.md; add `-- check` to only compare, as CI does
- `npm run learn`: runs the code examples of Microsoft's X++ reference and counts why the others stop; add `-- open` for each one
- `npm run repeat`: every example, exercise and business program 20 times in a random order; a number behind `--` is another count of rounds
- `npm run stress`: heavy and endless programs with fixed limits for time, the longest slice, Stop and memory; `npm run stress -- endless` runs only the cases with that word in their name
- `node tests/examples.test.ts --write`: writes the expected output of the examples again, after a wanted change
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

## State after step 5

- Working versions (`src/store/versions.ts`): a run without an error keeps a version of each own file it used, with time and output, the last 20 per file. A run with the same text replaces the newest version. They can be opened, compared and restored.
- .zip (`src/store/zip.ts`, `archive.ts`): files, folders and the changed rows of a project. The old versions are not in it.
- `src/examples.ts`: the 20 examples. `tests/examples.txt` holds the expected output. The results with rows were calculated by hand from `practice/rows.ts`. A copy of each example is tested too.
- `src/fixed.ts`: the examples and the practice tables are projects that nobody can change. They are not stored.
- COMPATIBILITY.md is made by `tests/compatibility.ts`. It stops when a function has no test, or when a snippet without .NET is open. The numbers of functions that are checked stand at its top.
- `.github/workflows/tests.yml` runs all tests on each push. It also fetches the public vendor project for the six rule tests.
- The same workflow puts the page on GitHub Pages after a push to main, but only when all tests pass. The repo needs Pages with the source "GitHub Actions".

## State after step 6

- T-SQL (`src/engine/sql`): lexer, parser, `bind.ts` (names and types), `run.ts`, `stored.ts` (procedures and functions), `session.ts` (variables, transactions, errors). It works on the rows of the practice tables, the tables of the project and those that a script creates. `library/sql.ts` has the classes that X++ uses for it.
- `tests/sql-compare.ts` makes random queries and compares the results with SQLite, which is part of Node. No SQL Server was used.
- Folders on the computer: `store/folder.ts` compares three states (file, page, last time) and decides what to write, `folder-links.ts` keeps the handle of the folder in IndexedDB. When both sides changed, the page asks. Only Chrome and Edge can do this, others import a folder.
- System classes written in X++ (`src/engine/system/files.ts`): RunBase, SysOperation, RandomGenerate, Stack and others. Events of tables, pre and post handlers are in `handlers.ts`.
- Help in the editor: `insight.ts` says what stands at a place (hover, parameters, definition), `word-help.ts` explains the keywords, `habits.ts` knows words of other languages, `rename.ts` and `format.ts` change the code. A `Diagnostic` can have `fixes`, which the Error List shows as a button.
- `rename.ts` compiles the result again and refuses it when it would break something.
- Ctrl+P finds files, F1 finds commands (`ui/palette.ts`), Ctrl+Shift+B checks the whole project.
- Look: four themes, white, dark, red and navy. Until somebody chooses, the page is light or dark as the computer is. Dark has the colours of "Rimuru Tempest" and red those of "Rias: Crimson" from Doki Theme (MIT); comments, keywords and the accent are lighter than there, because every text needs a contrast of at least 4.5. The keys go down when they are pressed, Run stays down while a program runs. A phone gives a short tap on each key. Without motion when the computer asks for it. All colours are variables at the top of `style.css`; those of the code are in `code-colours.ts`. The navy theme has colours of its own. Up to 480 px width, one button goes from theme to theme, because the header has no room for four samples. `tests/themes.test.ts` measures the contrast in each theme.

## How it is built

- `src/engine`: no UI code. `lexer` → `parser` (syntax tree in `ast`) → `checker` (names and types, writes into the tree) → `codegen` → `vm`. `engine.ts` is the way in, `complete.ts` makes the suggestions.
- The numbers in the switch of `vm.ts` are those of `Op` in `bytecode.ts`. A test compares them.
- `lexer.ts` replaces macros while it reads. Each token keeps the place in the file, so an error inside of a macro is shown where the macro is used.
- `runtime.ts` holds what a value is and how it becomes text. date and utcdatetime are plain numbers, and `Box` keeps their type inside of an anytype or a container.
- `library`: one file per group of functions. The list drives the checker, the VM and the suggestions.
- An enum file is JSON with one element per line, so that line 2 is the first element (`enums.ts`).
- `src/worker`: the same worker runs twice, once to check code while typing and once to run programs. Stop asks the program to end. A worker that does not answer within 0.25 s is thrown away.
- `src/store`: `workspace.ts` holds projects, folders and files and knows nothing of the browser. `db.ts` writes them to IndexedDB and tells other tabs.
- `src/ui` and `app.ts`: the page, without a framework.

## Decisions

- An unknown type, class or function is not called wrong. The message says that it may belong to Dynamics 365. This keeps "your code is wrong" apart from "the playground does not know this".
- Run is stopped only by errors in the open file and in files it uses, not by a half-written file next to it.
- Renaming a file also renames its class, because in F&O both always have the same name. When other files use the class, the page offers to change them too.
- Tests run with Node's own test runner and type stripping, so there is no test library. A method cannot be called `declare`, Node stumbles over it.
- A real result beats the reference. `num2Date` is one example: the reference is wrong by one day (case pG87).
- An error of the playground itself, such as "Not supported yet" or a limit, never reaches a catch. Otherwise a program could hide it and go on with a wrong result.
- A function stops with "Not supported yet" for values whose result no source tells, such as `subStr` from position 0 or `strCmp("a", "B")`.
- `retry` and `infolog.clear` take messages back, so the Infolog also removes them from the screen.
- Start values of class variables that call functions run in front of the constructor, those of the base class first. Static ones run before the program.
- The Object variable of X++ finds methods while the program runs (`SEND_LATE`).
- A constructor that takes values is not inherited, and a constructor without super() is refused when the base class has one. The documentation does not say what the real compiler does.
- curUserId gives Admin and sessionId gives 1. The company is dat, the snippets run in usmf as the real ones did.
- Limits of the playground: 256 MB for everything that a program holds (less on phones and small computers), 50,000 open calls, 16 million characters in one text, 1 million elements in a container, 5 million in a List, 10,000 messages in the Infolog with 10 million characters together. 512 MB were too many: V8 then needs up to 0.4 s in one piece to tidy up, and meanwhile nobody hears Stop.
- The name is XFORGE++. The logo is an anvil, and the ++ flies off it as sparks. An address cannot hold a +, so the repo is `xforge`. The folder on the computer, the storage in the browser (`NAME` in `db.ts`, `KEY` in `view-state.ts`) keep the old name `xpp-playground`, so that nobody loses files.
- Fonts: Inter for the page and Atkinson Hyperlegible Mono for the code (both OFL). In the code font 0, O, 1, l and I look different, which helps somebody who learns to code.
- `dompurify` is raised to 3.5.2 in package.json, because npm audit reports the version that Monaco asks for.
- Monaco 0.58 lost the colours of the open text at the first change of the theme. `setTheme` in `monaco-editor.ts` works around it.
- The page can be open in two browser tabs. Each one remembers its own open files (`view-state.ts`).
- One database per project. The rows are stored by the name of the field, so a field can move or get a new neighbour without losing them.
- Joined data sources of a Query need `fetchMode(QueryFetchMode::One2One)`. Without it, the real QueryRun gives the records in a different way, which no source shows exactly, so the playground stops with a message.
- A `div` in a where calculates with decimals, as the case of the real compiler shows.
- Examples run on fresh practice rows each time and store nothing, so that they always give the same result.
- The code for .zip files is part of this project (140 lines), so there is no dependency for it. It uses the browser's own compression.
- The storage in the browser has version 2 (`items`, `data`, `versions`). Files from version 1 stay.
- Limits for tables: 100,000 rows in a table, 30 million rows looked at in one search.
- "Did you mean" needs a close name, at most one wrong letter in four. Otherwise the message hides that a class belongs to Dynamics 365.
- Methods on a text such as `.length()` are refused, with the X++ function in the message. The real compiler may allow some of them through .NET.
- The width of the file list and the height of the results are limited by the stylesheet, so that a small window does not change what somebody has chosen.

## Unverified

No source answers these. The behaviour here is an assumption:

- The order in which the values of one call, or the elements of one container, are worked out. Here it is from left to right. No page says it, so no case checks it.
- A blank after the comma in `#Macro(a, b)`, when the macro puts the value into a text. The handbook of AX 2012 keeps the blank. Whether the compiler of F&O does the same is not known, so it stops here.
- `#if.X()` with nothing between the brackets, and the number of DateSeparator::Dot: only the handbook of AX 2012 tells them.
- Array element 0, and which catch gets the error for an element that is not there. The handbook of AX 2012 says Exception::Error. Here both stop.
- A class that leaves an abstract method of its base class open is refused here at once. Microsoft's page speaks of an error when an object is created.
- `>=` between two System.Int32 compares the numbers here. The handbook of AX 2012 shows that it did not there; F&O compiles to .NET, so this was not taken over.
- A variable declared inside a loop starts again with its empty value in every round.
- A method that ends without return gives the empty value of its type, without a compile error.
- strFmt rounds a half away from zero (the documentation only says "rounded"). A value that contains %2 is not replaced again.
- Pasted methods without a class: that they start one after the other is a decision of the playground. F&O has no such thing. The button writes `internal final class`, and no source was looked up for these two words.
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
- What the variable of a `while select` holds after the loop ends (here it is empty).
- List, Set, Map, Array and Struct keep a copy of a record, and give a copy. For a container this is confirmed (case pM88). Until December 2026 they shared it, so a list that a `while select` had filled held the same record many times.
- update_recordset, delete_from and insert_recordset outside of a transaction work here when the table has no method of its own for it.
- Reals are stored with all their digits. A real database cuts them at the number of decimals of the field.
- Only CustGroup gives all fields for a `select` with a list of fields over its unique index (case pM24). Other cached tables of F&O probably do the same.
- `data()` copies the fields of the system too. `fieldCnt` counts only the fields of the table file.
- Two ranges of a Query on the same field: one of them must hold. Ranges on different fields: all of them.
- The text of the warning that validateWrite gives, and the texts of all error messages.
- The names of the enum CustVendorBlocked are from the docs, its numbers are not known.

For the names in "Without a source" of COMPATIBILITY.md, nobody has compared anything. The main points:

- setPrefix and getPrefix, infologData, str2Con, and how relations between the practice tables work in a Query.
- RunBase and the SysOperation classes: the order of the calls, and what the dialog shows.
- The order of data events, pre and post handlers, and that typeNew runs in front of the program. The reference only says that it runs once, before any other method of its class.
- The macro `#OCCRetryCount` with RetryNum 5.

For T-SQL:

- The exact texts of the errors. The numbers are those of the reference.
- Numbers of RAND with a start value, and the names of constraints without a name.
- Cursors see the rows as they were when they were opened.
- A transaction that is still open at the end of a script is rolled back.
- Reals of X++ are decimal(32,6). Enums are their numbers.
- From X++: getInt and its sisters refuse columns of another type, NULL gives the empty value, and permissions are not checked.

These stop with "Not supported yet" at run time, because the right result is unknown: the smallest int or int64 divided by -1, and a real that is too large for the int or int64 it goes into.

## Known gaps

- Steps that cannot be cut into parts and take longer than 100 ms: `match` with a pattern that tries very many ways (`a*b` on 65,000 times "a" takes 3.2 s), the .NET sort of 1 million elements (0.3 s), .NET `Regex.Replace` and `Split` on texts of 8 million characters (0.2 to 0.4 s), and a single long T-SQL statement. Stop still works within 300 ms, but by throwing the worker away: the rows are then those from before the run, and messages of the last 24 ms are missing.
- The time limits of `npm run stress` are 2.5 times as long in CI, because the machines there are slower. The first run in CI, on 2026-12-30, was within all of them.
- Not there yet: most types of .NET, CommaTextIo and CommaIo, the correction flag of a real, systemDateSet, numeralsToTxt, real2Int, Set.toString, Query.toString, DateTimeUtil::toFormattedStr, Common.caption, xUserInfo.
- datetime2Str has no text form, because the reference does not show one. strFmt and DateTimeUtil::toStr work.
- Undo after a delete brings the files back, but not their open tabs. A reload ends the chance to undo.
- On phones and tablets the editor has no renaming, no jump to a definition and no search inside of a file.
- The Infolog names the place of a runtime error, not of each info line.
- Not tried by hand: the folder window and the question for permission of a real Chrome (a stand-in was used), dropping a folder on the page, drag and drop in the tree, and a real phone.
