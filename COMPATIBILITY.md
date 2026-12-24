# Compatibility

This file comes out of the test run (`npm run compatibility`). Please do not change it by hand.

The playground is not Microsoft's compiler, and nobody has compared it with a running Dynamics 365 F&O. What it has instead:

- **Checked against the real compiler**: [817 snippets](tests/conformance/conformance.txt) with the result that the real X++ compiler gave. They are part of [MXTXppInterpreter](https://github.com/milnet92/MXTXppInterpreter) by Oriol Ribes Amenós.
- **Checked against the docs only**: a test of this project compares the result with [Microsoft's reference](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-language-reference). No snippet of the real compiler uses it.
- **Not supported**: the playground stops with a message and the line. It does not guess.

A function counts as checked when at least one snippet that uses it gives the right result. That does not cover every combination of values. [PROGRESS.md](PROGRESS.md#unverified) lists the points that no source answers.

## The snippets of the real compiler

| Snippets | All | Same result | Need .NET, not supported | Left out, see below | Wrong result |
| --- | --: | --: | --: | --: | --: |
| Without Dynamics 365 | 381 | 223 | 150 | 8 | 0 |
| With tables or classes of Dynamics 365 | 436 | 322 | 85 | 29 | 0 |

36 of the snippets with the same result are code that the real compiler refuses. The playground refuses it too.

## Language

The number says how many snippets with the same result use this part of the language.

| Part | Real compiler | Reference |
| --- | --- | --- |
| Whole numbers that wrap at 32 and 64 bits, `div` and `mod` | 43 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-operators) |
| `real` with 28 digits | 20 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data-primitive) |
| `str`, also with a length | 156 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data-primitive) |
| `date`, `timeOfDay` and `utcdatetime` | 18 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data-primitive) |
| `boolean`, `guid` and `anytype` | 17 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data-primitive) |
| `var` and constants | 10 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-variables-data-types) |
| Enums | 148 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data-primitive) |
| Arrays | 20 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data-collection) |
| Containers | 22 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data-collection) |
| `&&` and `||` with the same precedence, left to right | 7 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-operators) |
| Shifts and operators for bits | 21 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-operators) |
| `? :` | 25 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-operators) |
| `like` | 46 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-operators) |
| `is` and `as` | 5 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-operators) |
| `if`, `switch`, `while`, `do while` and `for` | 48 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-language-reference) |
| `try`, `catch`, `finally`, `throw` and `retry` | 62 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-exceptions) |
| Macros | 40 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-macros) |
| Functions inside of a function | 32 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-classes-methods) |
| Default parameters and `prmIsDefault` | 1 case | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-classes-methods) |
| Classes, inheritance, `abstract` and `super` | docs only | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-inheritance) |
| Interfaces | docs only | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-interfaces) |
| Attributes | docs only | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-attribute-classes) |
| Delegates and `eventhandler` | docs only | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-events) |
| Extension methods | docs only | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/extensibility/class-extensions) |
| Chain of Command with `next` | docs only | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/extensibility/method-wrapping-coc) |
| `select` and `while select` | 141 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-select) |
| `join`, `outer join`, `exists join` and `notexists join` | 24 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-select-statement) |
| `order by`, `group by`, `sum`, `avg`, `count`, `minof` and `maxof` | 71 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-select-statement) |
| `insert`, `update` and `delete` | 64 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-insert) |
| `insert_recordset`, `update_recordset` and `delete_from` | 16 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-update) |
| `ttsbegin`, `ttscommit` and `ttsabort` | 84 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-transaction) |
| `changecompany` and `crosscompany` | 14 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-select-statement) |

The parts with "docs only" cannot be in the snippets, because each snippet is the inside of a method. The project has tests of its own for them.

## Functions

Checked against the real compiler: `abs`, `any2Int`, `any2Int64`, `any2Real`, `any2Str`, `char2Num`, `checkFailed`, `classId2Name`, `classIdGet`, `className2Id`, `con2Buf`, `con2Str`, `conDel`, `conFind`, `conIns`, `conLen`, `conPeek`, `conPoke`, `curExt`, `curUserId`, `date2Num`, `date2Str`, `dateNull`, `dayName`, `dayOfMth`, `dayOfWk`, `dayOfYr`, `decRound`, `dimOf`, `emptyGuid`, `endMth`, `enum2int`, `enum2Str`, `error`, `exp10`, `fieldId2Name`, `fieldName2Id`, `frac`, `guid2Str`, `info`, `infologLine`, `int2Str`, `int642Str`, `log10`, `max`, `min`, `mkDate`, `mthOfYr`, `newGuid`, `nextMth`, `num2Char`, `num2Date`, `num2Str`, `num2Str0`, `power`, `prevYr`, `queryValue`, `round`, `sessionId`, `setPrefix`, `sign`, `sqrt`, `str2Con`, `str2Date`, `str2Enum`, `str2Guid`, `str2Int`, `str2Int64`, `str2Num`, `strAlpha`, `strCmp`, `strDel`, `strFind`, `strFmt`, `strIns`, `strKeep`, `strLen`, `strLine`, `strLTrim`, `strLwr`, `strNFind`, `strPoke`, `strRem`, `strRep`, `strReplace`, `strRTrim`, `strScan`, `strUpr`, `subStr`, `symbol2Enum`, `tableId2Name`, `tableName2Id`, `time2Str`, `today`, `trunc`, `typeOf`, `utcDateTimeNull`, `warning`, `wkOfYr`, `year`

Checked against the docs only: `acos`, `any2Date`, `any2Enum`, `any2Guid`, `anyToDate`, `anyToEnum`, `anyToGuid`, `anyToInt`, `anyToInt64`, `anyToReal`, `anyToStr`, `asin`, `atan`, `buf2Con`, `conNull`, `cos`, `cosh`, `cTerm`, `datetime2Str`, `ddb`, `dg`, `exp`, `fV`, `idg`, `int64Max`, `intMax`, `literalStr`, `logN`, `match`, `maxInt`, `mthName`, `nextQtr`, `nextYr`, `pmt`, `prevMth`, `prevQtr`, `pt`, `pV`, `rate`, `sin`, `sinh`, `sln`, `str2Datetime`, `str2Time`, `strColSeq`, `strContains`, `strEndsWith`, `strLRTrim`, `strPrompt`, `strStartsWith`, `syd`, `systemDateGet`, `tan`, `tanh`, `term`, `timeNow`, `uint2Str`

## Classes of the system

| Class | Checked against the real compiler | Checked against the docs only |
| --- | --- | --- |
| Application | `ttsLevel`, `globalCache` | none |
| Args | `new`, `parm`, `parmEnum` | `parmObject`, `caller` |
| Array | `new`, `value`, `exists`, `lastIndex` | `typeId`, `pack`, `create` |
| Box | none | `yesNo`, `okCancel`, `yesNoCancel`, `info`, `warning`, `stop` |
| ClassFactory | none | `globalCache` |
| Common | `insert`, `doInsert`, `update`, `doUpdate`, `delete`, `doDelete`, `clear`, `data`, `orig`, `RowCount`, `selectForUpdate`, `validateWrite`, `initValue`, `isTmp`, `isTempDb`, `setTmp`, `setTmpData`, `linkPhysicalTableInstance`, `skipDataMethods`, `skipEvents`, `skipDatabaseLog` | `write`, `validateField`, `validateDelete`, `modifiedField`, `skipDeleteActions`, `skipAosValidation` |
| DateTimeUtil | `newDateTime`, `getToday`, `utcNow`, `getUserPreferredTimeZone`, `toStr`, `year`, `day`, `hour`, `addDays`, `getDifference` | `month`, `minute`, `second`, `date`, `time`, `addHours`, `addMinutes`, `addSeconds` |
| Debug | `assert` | none |
| Dialog | none | `new`, `caption`, `addField`, `addText`, `run`, `closedOk` |
| DialogField | none | `value`, `label` |
| DictClass | `new` | `name`, `callStatic` |
| DictEnum | `new`, `values`, `index2Symbol`, `index2Value` | `name`, `index2Label` |
| DictField | `new`, `name`, `type` | `id`, `label`, `mandatory`, `baseType` |
| DictTable | `new`, `name`, `fieldCnt`, `makeRecord` | `id`, `label`, `fieldCnt2Id`, `fieldName2Id`, `fieldName` |
| DictType | `new`, `stringLen` | `name` |
| Info | `num`, `text`, `clear` | `globalCache` |
| List | `new`, `addEnd`, `addStart`, `elements`, `toString`, `getEnumerator` | `empty`, `typeId`, `appendList`, `merge`, `pack`, `create` |
| ListEnumerator | `moveNext`, `current` | `new`, `reset` |
| ListIterator | none | `new`, `more`, `next`, `begin`, `end`, `delete`, `value` |
| Map | `new`, `insert`, `lookup`, `exists`, `elements`, `toString`, `definitionString`, `pack`, `create`, `getEnumerator` | `remove`, `empty`, `keyType`, `valueType`, `keySet`, `valueSet` |
| MapEnumerator | `moveNext`, `currentKey`, `currentValue` | `new`, `reset` |
| MapIterator | `new`, `more`, `begin`, `key`, `value` | `next`, `end`, `delete`, `domainValue`, `rangeValue`, `find`, `valuePair` |
| Query | `new`, `addDataSource` | `dataSourceCount`, `dataSourceNo`, `dataSourceTable`, `allowCrossCompany` |
| QueryBuildDataSource | `addRange` | `addDataSource`, `table`, `name`, `findRange`, `rangeCount`, `range`, `clearRanges`, `addSortField`, `addLink`, `joinMode`, `fetchMode`, `update` |
| QueryBuildRange | `value` | `field` |
| QueryRun | `new`, `next`, `get` | `getNo`, `query` |
| RecordInsertList | `new`, `add`, `insertDatabase` | none |
| RecordSortedList | `new`, `sortOrder`, `ins`, `len`, `first` | `next` |
| Set | `new`, `add`, `in`, `elements`, `getEnumerator` | `remove`, `empty`, `typeId`, `union`, `intersection`, `difference`, `pack`, `create` |
| SetEnumerator | `moveNext`, `current` | `new`, `reset` |
| SetIterator | none | `new`, `more`, `next`, `begin`, `end`, `delete`, `value` |
| Struct | `new`, `value`, `add`, `exists`, `fields`, `fieldName`, `fieldType`, `toString` | `valueIndex`, `index`, `remove`, `pack`, `create` |
| SysDictTable | `new`, `name`, `isSql` | `id`, `label`, `fieldCnt`, `fieldCnt2Id`, `fieldName2Id`, `fieldName`, `makeRecord` |
| SysGlobalCache | `set`, `get`, `remove` | `isSet` |
| SysQuery | `value`, `range`, `valueEmptyString` | none |
| SysTestCase | none | `assertEquals`, `assertNotEqual`, `assertTrue`, `assertFalse`, `assertNull`, `assertNotNull`, `fail`, `setUp`, `tearDown` |
| TextBuffer | `new`, `setText`, `getText`, `size` | none |
| xSession | `currentRetryCount`, `new`, `userId` | none |

A method that is not in this list gives an error. The practice tables have the names and the main fields of tables in F&O, but their rows and most of their methods are made up for this project.

## Not supported

Some examples and what the playground says about them:

| What | Code | Message |
| --- | --- | --- |
| .NET types | `System.Text.StringBuilder text;` | Not supported yet: .NET types |
| Generic types of .NET | `var list = new System.Collections.Generic.List<int>();` | Not supported yet: .NET types |
| The statement `using` | `using (var a = 1) { }` | Not supported yet: using |
| `breakpoint` | `breakpoint;` | Not supported yet: breakpoint |
| Forms and reports | `FormRun form;` | The type FormRun does not exist in this project. If it belongs to Dynamics 365, it is not supported yet. |
| Tables that extend another table | `DirPerson person;` | The type DirPerson does not exist in this project. If it belongs to Dynamics 365, it is not supported yet. |
| Data entities | `CustCustomerGroupEntity entity;` | The type CustCustomerGroupEntity does not exist in this project. If it belongs to Dynamics 365, it is not supported yet. |
| Label files | `info("@SYS1");` | Not supported yet: label files |
| `validTimeState` | `CustGroup g; select validtimestate(today()) g;` | Not supported yet: validTimeState |
| Full text search and SysDa | `SysDaQueryObject query;` | The type SysDaQueryObject does not exist in this project. If it belongs to Dynamics 365, it is not supported yet. |
| Batch jobs | `BatchHeader header;` | The type BatchHeader does not exist in this project. If it belongs to Dynamics 365, it is not supported yet. |
| Number sequences | `NumberSeq number;` | The type NumberSeq does not exist in this project. If it belongs to Dynamics 365, it is not supported yet. |
| Business logic of Microsoft | `SalesFormLetter letter;` | The type SalesFormLetter does not exist in this project. If it belongs to Dynamics 365, it is not supported yet. |

## Snippets that are left out, and why

- `pB03_usingDirective`: Path is the .NET class System.IO.Path. The test only looks like X++ because its using line is not part of the snippet.
- `pF87_changeCompany`: The first value is USMF only because the test session was opened with capital letters. All later ones are usmf.
- `pG23_mapMethod`, `pG24_mapAssignment`, `pI76_mapToMethod`, `pI78_mapBackToTable`, `pI79_mapInLocalFunction`, `pI80_mapWithArgument`: CustVendTable is a table map of Microsoft. Table maps are not part of the playground, and the engine says so.
- `pG34_classConst`: IfxAuditHelper is a class of Microsoft whose code does not belong in this project.
- `pG35_globalPrefix`: The case only shows that Global::strMax is not empty. Which text it gives is not known.
- `pG37_labels`, `pH53_labelSingleQuote`, `pH55_labelVerbatim`, `pH56_labelNewFormat`, `pH57_labelUnknown`, `pH58_labelConcat`, `pH59_labelInSelect`, `pH60_labelInSwitch`: The texts behind @SYS1 are in label files of Microsoft, which do not belong in this project. The engine says so.
- `pH07_queryRange`: The query Cust is a query file of Microsoft. The playground has no query files, and the engine says so.
- `pH08_sysDa`: The SysDa classes are not part of the playground, and the engine says so.
- `pH71_selectGenerateOnly`: The case shows the SQL text that goes to the database server. The playground has no SQL, and the engine says so.
- `pI19_applCompany`: The case only shows that appl.company() is an object. Which one is not known.
- `pK31_retryThroughFinallyInCatch`: The real compiler crashes, so there is no value to compare. The engine says that it does not support this.
- `pM53_modInWhere`: The real kernel ends with an internal error, so there is no value to compare. The engine says that it does not support this.
- `pM32_polymorphicBuffer`, `pN01_derivedTableNullAssign`, `pN03_derivedTableFieldsOfBase`, `pN04_derivedTableFieldWrite`, `pN05_derivedTablePassedAsBase`, `pN06_derivedTableAsCommon`, `pN07_derivedTableNullArgument`, `pN08_derivedTableMethods`: DirPerson and its relatives are tables that extend another table. The playground has no table inheritance, and the engine says so.
- `pM33_validTimeStateEqualsRangeWhere`, `pM87_validTimeStateDateCounts`: The table keeps records with a validity period (validTimeState). The playground has none of these, and the engine says so.
- `pN15_selectFromView`: DirPartyView is a view. The playground has no views, and the engine says so.
- `pN17_selectFromEntity`, `pN18_countFromEntity`: CustCustomerGroupEntity is a data entity. The playground has no data entities, and the engine says so.
