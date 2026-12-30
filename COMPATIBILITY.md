# Compatibility

This file comes out of the test run (`npm run compatibility`). Please do not change it by hand.

The playground is not Microsoft's compiler, and nobody has compared it with a running Dynamics 365 F&O. What it has instead:

- **Checked against the real compiler**: [817 snippets](tests/conformance/conformance.txt) with the result that the real X++ compiler gave. They are part of [MXTXppInterpreter](https://github.com/milnet92/MXTXppInterpreter) by Oriol Ribes Amenós.
- **Checked against the docs only**: a test of this project compares the result with [Microsoft's reference](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-language-reference). No snippet of the real compiler uses it.
- **Without a source**: a test of this project runs it, but no source confirms the result.
- **Not supported**: the playground stops with a message and the line. It does not guess.

A function counts as checked when at least one snippet that uses it gives the right result. That does not cover every combination of values. [PROGRESS.md](PROGRESS.md#unverified) lists the points that no source answers.

## The snippets of the real compiler

| Snippets | All | Same result | Left out, see below | Wrong result |
| --- | --: | --: | --: | --: |
| Without Dynamics 365 | 381 | 366 | 15 | 0 |
| With tables or classes of Dynamics 365 | 436 | 378 | 58 | 0 |

54 of the snippets with the same result are code that the real compiler refuses. The playground refuses it too.

## The other sources

The snippets cannot grow without an F&O environment. So more programs and expressions are checked against sources that do not come from this project's engine (`npm run cases`):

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

No case gives a different result. **Only the 744 of the first line were checked against the real compiler.** The others show that the engine does what their source says.

## Language

The number says how many snippets with the same result use this part of the language.

| Part | Real compiler | Reference |
| --- | --- | --- |
| Whole numbers that wrap at 32 and 64 bits, `div` and `mod` | 51 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-operators) |
| `real` with 28 digits | 31 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data-primitive) |
| `str`, also with a length | 178 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data-primitive) |
| `date`, `timeOfDay` and `utcdatetime` | 29 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data-primitive) |
| `boolean`, `guid` and `anytype` | 30 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data-primitive) |
| `var` and constants | 24 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-variables-data-types) |
| Enums | 244 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data-primitive) |
| Arrays | 33 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data-collection) |
| Containers | 24 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data-collection) |
| `&&` and `||` with the same precedence, left to right | 7 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-operators) |
| Shifts and operators for bits | 26 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-operators) |
| `? :` | 35 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-operators) |
| `like` | 46 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-operators) |
| `is` and `as` | 8 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-operators) |
| `if`, `switch`, `while`, `do while` and `for` | 55 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-language-reference) |
| `try`, `catch`, `finally`, `throw` and `retry` | 84 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-exceptions) |
| Macros | 40 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-macros) |
| Functions inside of a function | 36 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-classes-methods) |
| Default parameters and `prmIsDefault` | 1 case | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-classes-methods) |
| Classes, inheritance, `abstract` and `super` | docs only | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-inheritance) |
| Interfaces | docs only | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-interfaces) |
| Attributes | docs only | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-attribute-classes) |
| Delegates and `eventhandler` | docs only | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-events) |
| Extension methods | docs only | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/extensibility/class-extensions) |
| Chain of Command with `next` | docs only | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/extensibility/method-wrapping-coc) |
| `select` and `while select` | 147 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-select) |
| `join`, `outer join`, `exists join` and `notexists join` | 25 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-select-statement) |
| `order by`, `group by`, `sum`, `avg`, `count`, `minof` and `maxof` | 74 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-select-statement) |
| Tables that extend a table | 8 cases | [page](https://learn.microsoft.com/en-us/previous-versions/dynamicsax-2012/developer/selecting-data-from-a-table-inheritance-hierarchy) |
| Views | 1 case | [page](https://learn.microsoft.com/en-us/previous-versions/dynamicsax-2012/developer/view-basics) |
| Tables with validity periods and `validTimeState` | 2 cases | [page](https://learn.microsoft.com/en-us/previous-versions/dynamicsax-2012/developer/effects-of-valid-time-state-tables-on-read-and-write-operations) |
| `insert`, `update` and `delete` | 64 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-insert) |
| `insert_recordset`, `update_recordset` and `delete_from` | 16 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-update) |
| `ttsbegin`, `ttscommit` and `ttsabort` | 86 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-transaction) |
| `changecompany` and `crosscompany` | 14 cases | [page](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-data/xpp-select-statement) |

The parts with "docs only" cannot be in the snippets, because each snippet is the inside of a method. The project has tests of its own for them.

## Functions

Checked against the real compiler: `abs`, `any2Int`, `any2Int64`, `any2Real`, `any2Str`, `char2Num`, `checkFailed`, `classId2Name`, `classIdGet`, `className2Id`, `con2Buf`, `con2Str`, `conDel`, `conFind`, `conIns`, `conLen`, `conPeek`, `conPoke`, `curExt`, `curUserId`, `date2Num`, `date2Str`, `dateNull`, `dayName`, `dayOfMth`, `dayOfWk`, `dayOfYr`, `decRound`, `dimOf`, `emptyGuid`, `endMth`, `enum2int`, `enum2Str`, `error`, `exp10`, `fieldId2Name`, `fieldName2Id`, `frac`, `guid2Str`, `info`, `infologLine`, `int2Str`, `int642Str`, `log10`, `max`, `min`, `mkDate`, `mthOfYr`, `newGuid`, `nextMth`, `num2Char`, `num2Date`, `num2Str`, `num2Str0`, `power`, `prevYr`, `queryValue`, `round`, `sessionId`, `setPrefix`, `sign`, `sqrt`, `str2Con`, `str2Date`, `str2Enum`, `str2Guid`, `str2Int`, `str2Int64`, `str2Num`, `strAlpha`, `strCmp`, `strDel`, `strFind`, `strFmt`, `strIns`, `strKeep`, `strLen`, `strLine`, `strLTrim`, `strLwr`, `strNFind`, `strPoke`, `strRem`, `strRep`, `strReplace`, `strRTrim`, `strScan`, `strUpr`, `subStr`, `symbol2Enum`, `tableId2Name`, `tableName2Id`, `time2Str`, `today`, `trunc`, `typeOf`, `utcDateTimeNull`, `warning`, `wkOfYr`, `year`

Checked against the docs only: `acos`, `any2Date`, `any2Enum`, `any2Guid`, `anyToDate`, `anyToEnum`, `anyToGuid`, `anyToInt`, `anyToInt64`, `anyToReal`, `anyToStr`, `asin`, `atan`, `buf2Con`, `conNull`, `cos`, `cosh`, `cTerm`, `datetime2Str`, `ddb`, `dg`, `exp`, `fieldId2PName`, `fV`, `getPrefix`, `idg`, `indexId2Name`, `indexName2Id`, `int64Max`, `intMax`, `intvMax`, `intvName`, `intvNo`, `intvNorm`, `literalStr`, `logN`, `match`, `maxInt`, `mthName`, `nextQtr`, `nextYr`, `pmt`, `prevMth`, `prevQtr`, `pt`, `pV`, `rate`, `sin`, `sinh`, `sleep`, `sln`, `str2Datetime`, `str2Time`, `strColSeq`, `strContains`, `strEndsWith`, `strLRTrim`, `strPrompt`, `strStartsWith`, `syd`, `systemDateGet`, `tableId2PName`, `tan`, `tanh`, `term`, `timeNow`, `uint2Str`

## Classes of the system

| Class | Checked against the real compiler | Checked against the docs only |
| --- | --- | --- |
| Application | `ttsLevel`, `globalCache` | none |
| Args | `new`, `parm`, `parmEnum` | `parmObject`, `caller` |
| Array | `new`, `value`, `exists`, `lastIndex` | `typeId`, `pack`, `create` |
| AsciiIo | none | `new`, `write`, `writeExp`, `read`, `status`, `inFieldDelimiter`, `inRecordDelimiter`, `outFieldDelimiter`, `outRecordDelimiter`, `finalize` |
| Box | none | `yesNo`, `okCancel`, `yesNoCancel`, `info`, `warning`, `stop` |
| ClassFactory | none | `globalCache`, `formRunClass` |
| Common | `insert`, `doInsert`, `update`, `doUpdate`, `delete`, `doDelete`, `clear`, `data`, `orig`, `RowCount`, `selectForUpdate`, `validateWrite`, `initValue`, `isTmp`, `isTempDb`, `setTmp`, `setTmpData`, `linkPhysicalTableInstance`, `skipDataMethods`, `skipEvents`, `skipDatabaseLog` | `write`, `setConnection`, `validTimeStateUpdateMode`, `validateField`, `validateDelete`, `modifiedField`, `skipDeleteActions`, `skipAosValidation` |
| DateTimeUtil | `newDateTime`, `getToday`, `utcNow`, `getUserPreferredTimeZone`, `toStr`, `year`, `day`, `hour`, `parse`, `addDays`, `getDifference` | `month`, `minute`, `second`, `date`, `time`, `addHours`, `addMinutes`, `addSeconds` |
| Debug | `assert` | none |
| Dialog | none | `new`, `caption`, `addField`, `addText`, `run`, `closedOk` |
| DialogField | none | `value`, `label` |
| DictClass | `new`, `callStatic` | `name` |
| DictEnum | `new`, `values`, `index2Symbol`, `index2Value` | `name`, `index2Label` |
| DictField | `new`, `name`, `type` | `id`, `label`, `mandatory`, `baseType` |
| DictTable | `new`, `name`, `fieldCnt`, `makeRecord` | `id`, `label`, `fieldCnt2Id`, `fieldName2Id`, `fieldName` |
| DictType | `new`, `stringLen` | `name` |
| Info | `num`, `text`, `clear` | `globalCache` |
| List | `new`, `addEnd`, `addStart`, `elements`, `toString`, `getEnumerator` | `empty`, `typeId`, `appendList`, `merge`, `pack`, `create` |
| ListEnumerator | `moveNext`, `current` | `new`, `reset` |
| ListIterator | none | `new`, `more`, `next`, `begin`, `end`, `delete`, `value` |
| Map | `new`, `insert`, `lookup`, `exists`, `elements`, `toString`, `definitionString`, `pack`, `create`, `getEnumerator` | `add`, `remove`, `empty`, `keyType`, `valueType`, `keySet`, `valueSet` |
| MapEnumerator | `moveNext`, `currentKey`, `currentValue` | `new`, `reset` |
| MapIterator | `new`, `more`, `begin`, `key`, `value` | `next`, `end`, `delete`, `domainValue`, `rangeValue`, `find`, `valuePair` |
| Query | `new`, `addDataSource` | `pack`, `dataSourceCount`, `dataSourceNo`, `dataSourceTable`, `allowCrossCompany`, `validTimeStateAsOfDate`, `validTimeStateDateRange`, `validTimeStateAsOfDateTime`, `validTimeStateDateTimeRange` |
| QueryBuildDataSource | `addRange` | `addDataSource`, `table`, `name`, `findRange`, `rangeCount`, `range`, `clearRanges`, `addSortField`, `addLink`, `joinMode`, `fetchMode`, `update` |
| QueryBuildRange | `value` | `field` |
| QueryRun | `new`, `next`, `get` | `pack`, `getNo`, `query` |
| RecordInsertList | `new`, `add`, `insertDatabase` | none |
| RecordSortedList | `new`, `sortOrder`, `ins`, `len`, `first` | `next` |
| ResultSet | none | `next`, `getString`, `getInt`, `getInt64`, `getReal`, `getBoolean`, `getDate`, `getDateTime`, `getGuid`, `wasNull`, `getMetaData`, `close` |
| ResultSetMetaData | none | `getColumnCount`, `getColumnName` |
| Set | `new`, `add`, `in`, `elements`, `getEnumerator` | `remove`, `empty`, `typeId`, `union`, `intersection`, `difference`, `pack`, `create` |
| SetEnumerator | `moveNext`, `current` | `new`, `reset` |
| SetIterator | none | `new`, `more`, `next`, `begin`, `end`, `delete`, `value` |
| Statement | none | `new`, `executeQuery`, `executeQueryWithParameters`, `executeUpdate`, `executeUpdateWithParameters`, `close` |
| Struct | `new`, `value`, `add`, `exists`, `fields`, `fieldName`, `fieldType`, `toString` | `valueIndex`, `index`, `remove`, `pack`, `create` |
| SysDictTable | `new`, `name`, `isSql` | `id`, `label`, `fieldCnt`, `fieldCnt2Id`, `fieldName2Id`, `fieldName`, `makeRecord` |
| SysGlobalCache | `set`, `get`, `remove` | `isSet` |
| SysQuery | `value`, `range`, `valueEmptyString` | `isPackedOk` |
| SysTestCase | none | `assertEquals`, `assertNotEqual`, `assertTrue`, `assertFalse`, `assertNull`, `assertNotNull`, `fail`, `parmExceptionExpected`, `setUp`, `tearDown` |
| TextBuffer | `new`, `setText`, `getText`, `size` | none |
| TextIo | none | `new`, `write`, `writeExp`, `read`, `status`, `inFieldDelimiter`, `inRecordDelimiter`, `outFieldDelimiter`, `outRecordDelimiter`, `finalize` |
| xSession | `currentRetryCount`, `new`, `userId` | none |

A method that is not in this list gives an error. The practice tables have the names and the main fields of tables in F&O, but their rows and most of their methods are made up for this project.

## Without a source

Typical programs for F&O use these names, but no page of the reference describes them. Each one has a test here. Nobody has compared the result with F&O, so check it there.

- Functions and methods: `Info.line`, `Info.add`, `Info.infologData`, `Info.copy`, `Info.cut`, `Info.view`, `DateTimeUtil.addMonths`, `DateTimeUtil.addYears`, `DateTimeUtil.minValue`, `DateTimeUtil.maxValue`, `DateTimeUtil.getSystemDateTime`, `DateTimeUtil.getSystemDate`, `DateTimeUtil.getTimeNow`, `DateTimeUtil.getCompanyTimeZone`, `DateTimeUtil.applyTimeZoneOffset`, `DateTimeUtil.removeTimeZoneOffset`, `Args.name`, `Args.record`, `Args.dataset`, `Args.menuItemName`, `DictEnum.id`, `DictEnum.value2Symbol`, `DictEnum.value2Label`, `DictEnum.symbol2Value`, `SysDictEnum.new`, `SysDictClass.new`, `DictClass.id`, `DictClass.makeObject`, `DictClass.callObject`, `DictClass.extend`, `DictClass.isAbstract`, `SysDictClass.isEqualOrSuperclass`, `SysDictClass.isSuperclass`, `ClassFactory.globalObjectCache`, `SysGlobalObjectCache.new`, `SysGlobalObjectCache.insert`, `SysGlobalObjectCache.find`, `SysGlobalObjectCache.remove`, `DialogRunbase.new`, `Dialog.addFieldValue`, `Dialog.addGroup`, `Dialog.addTabPage`, `DialogGroup.caption`, `DialogField.enabled`, `DialogField.helpText`, `Common.reread`, `Common.disableCache`, `Common.selectLocked`, `Common.concurrencyModel`, `Common.getFieldValue`, `Common.setFieldValue`, `DictTable.fieldNext`, `DictTable.indexCnt`, `SysDictTable.fieldNext`, `SysDictTable.indexCnt`, `DictField.isSystem`, `DictField.isSql`, `DictField.arraySize`, `DictField.stringLen`, `DictField.enumId`, `SysDictField.new`, `QueryBuildDataSource.addOrderByField`, `QueryBuildDataSource.addGroupByField`, `QueryBuildDataSource.orderMode`, `QueryBuildDataSource.addSelectionField`, `QueryBuildDataSource.relations`, `QueryBuildDataSource.enabled`, `QueryBuildDataSource.firstOnly`, `QueryBuildDataSource.firstFast`, `QueryBuildDataSource.clearLinks`, `QueryBuildDataSource.sortClear`, `QueryBuildDataSource.parentDataSource`, `QueryBuildRange.status`, `SysQuery.valueNot`, `SysQuery.valueUnlimited`, `SysQuery.valueNotEmptyString`, `SysQuery.findOrCreateDataSource`, `SysQuery.findOrCreateRange`, `SysQuery.countTotal`, `queryRange`, `queryNotValue`, `queryRangeConcat`, `dateStartWk`, `dateEndWk`, `dateStartMth`, `dateEndMth`, `dateStartQtr`, `dateEndQtr`, `dateStartYr`, `dateEndYr`, `dateMthFwd`, `dateMax`, `maxDate`, `date2StrUsr`, `roundUp`, `roundDown`, `minInt`, `strSplit`, `con2List`, `list2Con`, `buf2Buf`, `buf2BufByName`, `exceptionTextFallThrough`, `enum2Symbol`
- Classes, written in X++ for this project: `SRSReportDataProviderBase`, `RunBase`, `RunBaseBatch`, `SysOperationServiceBase`, `SysOperationValidatable`, `SysOperationInitializable`, `SysOperationController`, `SysOperationServiceController`, `SysInfologEnumerator`, `SysInfologMessageStruct`, `XppPrePostArgs`, `DataEventArgs`, `ValidateEventArgs`, `ValidateFieldEventArgs`, `ModifyFieldEventArgs`, `Error`, `Connection`, `CodeAccessPermission`, `FileIoPermission`, `SqlStatementExecutePermission`, `SqlParams`, `StackBase`, `Stack`, `Random`, `RandomGenerate`, `xFormRun`, `FormEventArgs`, `FormDataSourceEventArgs`, `FormControlEventArgs`, `FormRun`, `FormDesign`, `FormControl`, `FormButtonControl`, `FormDataObject`, `FormDataSource`, `SysDaQueryExpression`, `SysDaFieldExpression`, `SysDaValueExpression`, `SysDaNotExpression`, `SysDaAndExpression`, `SysDaOrExpression`, `SysDaEqualsExpression`, `SysDaNotEqualsExpression`, `SysDaLessThanExpression`, `SysDaLessThanOrEqualsExpression`, `SysDaGreaterThanExpression`, `SysDaGreaterThanOrEqualsExpression`, `SysDaLikeExpression`, `SysDaInExpression`, `SysDaPlusExpression`, `SysDaMinusExpression`, `SysDaMultiplyExpression`, `SysDaDivideExpression`, `SysDaModExpression`, `SysDaSelection`, `PlaygroundSysDaFields`, `PlaygroundSysDaOrder`, `PlaygroundSysDaSettings`, `SysDaQueryObject`, `SysDaCrossCompany`, `SysDaCrossCompanyAll`, `SysDaCrossCompanyContainer`, `SysDaValidTimeState`, `SysDaValidTimeStateAsOfDate`, `SysDaValidTimeStateAsOfDateTime`, `SysDaValidTimeStateDateRange`, `SysDaValidTimeStateDateTimeRange`, `SysDaSearchObject`, `SysDaSearchStatement`, `SysDaUpdateObject`, `SysDaInsertObject`, `SysDaDeleteObject`, `SysDaUpdateStatement`, `SysDaInsertStatement`, `SysDaDeleteStatement`, `SysDaQueryObjectBuilder`, `PlaygroundSysDaWhere`, `UserConnection`, `NumberSeq`, `SysExtensionIAttribute`, `SysExtensionAppClassFactory`, `PlaygroundExtension`, `FormJsonSerializer`
- Forms: a form here is a file of its own with one table, a grid and buttons. A form of F&O has far more, and looks different. The names and the order of the methods follow two pages about AX 2012: [the order when a form opens](https://learn.microsoft.com/en-us/previous-versions/dynamicsax-2012/developer/event-method-sequences-when-a-form-is-opened) and [the methods of a data source](https://learn.microsoft.com/en-us/previous-versions/dynamicsax-2012/developer/methods-on-a-form-data-source). PROGRESS.md lists the points that they leave open.
- Attributes: `Form`, `DataSource`, `Control`, `DataEventHandler`, `PreHandlerFor`, `PostHandlerFor`, `SysOperationLabel`, `SysOperationHelpText`, `SysOperationDisplayOrder`

## Not supported

Some examples and what the playground says about them:

| What | Code | Message |
| --- | --- | --- |
| Other types of .NET, such as XML | `System.Xml.XmlDocument document;` | Not supported yet: the .NET type System.Xml.XmlDocument |
| Files with commas and quotes | `CommaTextIo file = new CommaTextIo("a.csv", "r");` | Not supported yet: CommaTextIo, because no source tells how it puts texts in quotes. Use TextIo with inFieldDelimiter(",") or outFieldDelimiter(",") |
| `flush` | `flush CustTable;` | Not supported yet: flush |
| Reports | `SrsReportRun report;` | The type SrsReportRun does not exist in this project. If it belongs to Dynamics 365, it is not supported yet. |
| Menu items | `MenuFunction item;` | The type MenuFunction does not exist in this project. If it belongs to Dynamics 365, it is not supported yet. |
| Data entities | `CustCustomerGroupEntity entity;` | The type CustCustomerGroupEntity does not exist in this project. If it belongs to Dynamics 365, it is not supported yet. |
| Labels of Microsoft | `info("@SYS1");` | Not supported yet: the labels of F&O. The project has no label file SYS |
| Full text search | `SysDaFullTextSearch search;` | The type SysDaFullTextSearch does not exist in this project. If it belongs to Dynamics 365, it is not supported yet. |
| Batch jobs | `BatchHeader header;` | The type BatchHeader does not exist in this project. If it belongs to Dynamics 365, it is not supported yet. |
| Number sequences with a scope or a voucher | `NumberSeqScope scope;` | The type NumberSeqScope does not exist in this project. If it belongs to Dynamics 365, it is not supported yet. |
| Business logic of Microsoft | `SalesFormLetter letter;` | The type SalesFormLetter does not exist in this project. If it belongs to Dynamics 365, it is not supported yet. |

## Snippets that are left out, and why

- `pB22_nestedType`: The real compiler crashes here, so there is no value to compare. The playground runs it, because other cases use the same type.
- `pB24_utcFromDateTime`: The real compiler loses the value and gives an empty text. The engine says so and shows how to write it.
- `pB82_genericDictionary`: The real compiler loses the value that TryGetValue puts into the variable. The engine says so and shows how to write it.
- `pB93_staticMemberAssign`: The case reads the folder that the server runs in. The playground has none, and the engine says so.
- `pC03_nullableParam`: The real compiler stops here, so there is no value to compare. The engine says that it does not support System.Nullable.
- `pC07_implicitOperatorOnAssign`: The real compiler makes the year 1 out of the date. The engine says so and shows how to write it.
- `pC33_clrPropertyChainThroughInterface`, `pC34_clrPropertyChainNoGet`: EnvironmentFactory tells about the installation of a real environment, which the playground does not have. The engine says so.
- `pC39_xmlDoc`: The XML classes of .NET are not part of the playground, and the engine says so.
- `pE11_httpRangeNullableArgs`: Azure.HttpRange belongs to a library of Azure, not to .NET. The engine says that it does not support it.
- `pF87_changeCompany`: The first value is USMF only because the test session was opened with capital letters. All later ones are usmf.
- `pG23_mapMethod`, `pG24_mapAssignment`, `pI76_mapToMethod`, `pI78_mapBackToTable`, `pI79_mapInLocalFunction`, `pI80_mapWithArgument`: CustVendTable is a table map of Microsoft. Table maps are not part of the playground, and the engine says so.
- `pG34_classConst`: IfxAuditHelper is a class of Microsoft whose code does not belong in this project.
- `pG35_globalPrefix`: The case only shows that Global::strMax is not empty. Which text it gives is not known.
- `pG37_labels`, `pH53_labelSingleQuote`, `pH55_labelVerbatim`, `pH56_labelNewFormat`, `pH57_labelUnknown`, `pH58_labelConcat`, `pH59_labelInSelect`, `pH60_labelInSwitch`: The texts behind @SYS1 are in label files of Microsoft, which do not belong in this project. The engine says so. tests/labels.test.ts runs the case with a label file of its own.
- `pH07_queryRange`: The query Cust is a query file of Microsoft. The playground has no query files, and the engine says so.
- `pH71_selectGenerateOnly`, `pM54_sqlDivInWhere`, `pM55_sqlModInWhere`, `pM56_sqlOuterJoinConditionOnJoined`, `pM57_sqlWherePrecedence`, `pM58_sqlJoinWithoutWhere`, `pM59_sqlWhereReferencesLaterJoinedTable`, `pM60_sqlGroupByAcrossJoin`, `pM61_sqlAggregateWithJoin`, `pM62_sqlFieldListOnJoin`, `pM63_sqlOrderByJoinedField`, `pM64_sqlExistsJoin`, `pM65_sqlNotExistsJoin`, `pM66_sqlLikeLiteralCharacters`, `pM67_sqlTruthiness`, `pM68_sqlEnumAndFieldArithmetic`, `pM69_sqlValidTimeState`, `pM70_sqlCrossCompanyFirstOnly10`, `pM71_sqlForUpdateAndIndexHint`, `pM72_sqlProjectionSingleField`, `pM73_sqlOrInJoinCondition`, `pM74_sqlReverseAndFunctionValue`, `pM75_sqlThreeTableJoin`, `pM76_sqlNestedParenthesesAndNot`, `pM77_sqlDateAndUtcCompare`, `pM79_sqlIndexPlain`, `pM80_sqlIndexWithReverseAndJoin`, `pM81_sqlIndexWithJoin`, `pM82_sqlIndexWithReverse`, `pM83_sqlIndexOnJoinedTable`, `pM84_sqlValidTimeStateDateRange`, `pM85_sqlValidTimeStateAsOfDate`, `pM86_sqlValidTimeStateDateTimeRange`, `pN16_sqlSelectFromView`, `pN23_extensibleEnumInWhere`, `pN09_sqlDerivedTable`: The case compares the SQL text that goes to the database server of a real environment. The playground has its own data store and no such text, and the engine says so.
- `pI19_applCompany`: The case only shows that appl.company() is an object. Which one is not known.
- `pK13_doubleNegate`: The real compiler ends the whole server here. The engine says so and shows how to write it.
- `pK31_retryThroughFinallyInCatch`: The real compiler crashes, so there is no value to compare. The engine says that it does not support this.
- `pL20_eventSubscribe`: Events of .NET objects are not part of the playground, so it says "Not supported yet" where the real compiler refuses the handler.
- `pL26_jObjectIndexer`: Newtonsoft.Json is a library of its own. The engine says "Not supported yet" where the real compiler refuses the [ ].
- `pL33_dateToDateTimeKind`: The Kind of a System.DateTime depends on how the utcdatetime was made, which a value does not show. The engine stops when a program asks for it.
- `pM53_modInWhere`: The real kernel ends with an internal error, so there is no value to compare. The engine says that it does not support this.
- `pN17_selectFromEntity`, `pN18_countFromEntity`: CustCustomerGroupEntity is a data entity. The playground has no data entities, and the engine says so.
