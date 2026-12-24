// T-SQL. The results of queries are compared with SQLite, an independent database. What only T-SQL has
// comes from the examples on Microsoft's pages. No SQL Server was at hand.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkScript, compile, startScript, suggestInScript, viewTable } from '../src/engine/engine.ts';
import { practiceData } from '../src/engine/practice/rows.ts';
import type { SqlItem } from '../src/engine/sql/session.ts';
import type { SqlStore } from '../src/engine/sql/tables.ts';
import { readRows, writeRows } from '../src/store/archive.ts';
import { run } from './helpers.ts';
import { compareWithSqlite, randomQueries, runSql } from './sql-compare.ts';

/** The rows of the last result, with commas between the cells. */
const last = (sql: string): string => {
  const { rows, errors } = runSql(sql);
  return errors.length ? errors.join('\n') : (rows.at(-1) ?? []).map((row) => row.map((v) => v ?? 'NULL').join(',')).join(' ');
};
const is = (sql: string, expected: string): void => assert.equal(last(sql), expected, sql);
/** The numbers of the errors. */
const fails = (sql: string, ...numbers: number[]): void => assert.deepEqual(runSql(sql).errors.map((e) => Number(e.split(':')[0])), numbers, `${sql}\n${runSql(sql).errors.join('\n')}`);

test('2,000 random queries give the same rows as SQLite', () => {
  assert.deepEqual(compareWithSqlite(randomQueries(2000)).slice(0, 3), []);
});

test('the comparison finds a wrong result', () => {
  assert.equal(compareWithSqlite([{ sql: 'SELECT n + 1 AS c FROM a ORDER BY c', lite: 'SELECT n + 2 AS c FROM a ORDER BY c' }]).length, 1);
});

test('ROUND, as on its page', () => {
  // https://learn.microsoft.com/en-us/sql/t-sql/functions/round-transact-sql
  is('SELECT ROUND(123.9994, 3), ROUND(123.9995, 3)', '123.9990,124.0000');
  is('SELECT ROUND(123.4545, 2), ROUND(123.45, -2)', '123.4500,100.00');
  is('SELECT ROUND(150.75, 0), ROUND(150.75, 0, 1)', '151.00,150.00');
  is('SELECT ROUND(748.58, -1), ROUND(748.58, -2)', '750.00,700.00');
  fails('SELECT ROUND(748.58, -3)', 8115);
  is('SELECT ROUND(CAST(748.58 AS DECIMAL(6,2)), -3)', '1000.00');
});

test('precision and scale, as on its page', () => {
  // https://learn.microsoft.com/en-us/sql/t-sql/data-types/precision-scale-and-length-transact-sql
  is('SELECT CAST(0.0000009000 AS DECIMAL(30, 20)) * CAST(1.0000000000 AS DECIMAL(30, 20))', '0.00000090000000000');
  is('SELECT CAST(0.0000009000 AS DECIMAL(30, 10)) * CAST(1.0000000000 AS DECIMAL(30, 10))', '0.000001');
  is('SELECT 1 / 3, 1.0 / 3, 5 / 2.0, 7 % 3, 2.5 * 2.5', '0,0.333333,2.500000,1,6.25');
});

test('CAST, CONVERT, STR and DATEDIFF, as on their pages', () => {
  // https://learn.microsoft.com/en-us/sql/t-sql/functions/cast-and-convert-transact-sql
  is('SELECT CAST(10.6496 AS INT), CAST(-10.6496 AS INT), CAST(10.6496 AS NUMERIC), CAST(-10.6496 AS NUMERIC), CAST(10.3496847 AS MONEY)', '10,-10,11,-11,10.3497');
  is("SELECT CONVERT(VARCHAR(10), CAST('2026-12-24' AS DATE), 104), CONVERT(VARCHAR(8), CAST('2026-12-24' AS DATE), 112)", '24.12.2026,20261224');
  // https://learn.microsoft.com/en-us/sql/t-sql/functions/str-transact-sql
  is('SELECT STR(123.45, 6, 1), STR(123.45, 2, 2), STR(FLOOR(123.45), 8, 3)', ' 123.5,**, 123.000');
  // https://learn.microsoft.com/en-us/sql/t-sql/functions/datediff-transact-sql: each of these crosses one border.
  for (const part of ['year', 'quarter', 'month', 'dayofyear', 'day', 'week', 'weekday', 'hour', 'minute', 'second', 'millisecond', 'microsecond']) {
    is(`SELECT DATEDIFF(${part}, '2005-12-31 23:59:59.9999999', '2006-01-01 00:00:00.0000000')`, '1');
  }
  is("SELECT DATEADD(month, 1, CAST('2026-01-31' AS DATE)), EOMONTH('2028-02-05'), DATENAME(weekday, '2026-12-24'), DATEPART(quarter, '2026-12-24')", '2026-02-28,2028-02-29,Thursday,4');
});

test('NULL', () => {
  is("SELECT CASE WHEN NULL = NULL THEN 1 ELSE 0 END, 'a' + NULL, CONCAT('a', NULL, 1), ISNULL(NULL, 5), COALESCE(NULL, NULL, 'x'), NULLIF(3, 3)", '0,NULL,a1,5,x,NULL');
  is('SELECT COUNT(*), COUNT(x), SUM(x), AVG(x) FROM (VALUES (1), (NULL), (4)) t(x)', '3,2,5,2');
  is('SELECT x FROM (VALUES (1), (NULL), (4)) t(x) WHERE x NOT IN (1, NULL)', '');
  is('SELECT x FROM (VALUES (2), (NULL), (1)) t(x) ORDER BY x', 'NULL 1 2');
});

test('texts', () => {
  is("SELECT LEN('abc  '), DATALENGTH('abc  '), DATALENGTH(N'abc'), CHARINDEX('L', 'hello'), STUFF('abcdef', 2, 3, 'ijklmn'), REPLACE('Hello', 'L', 'x')", '3,5,6,3,aijklmnef,Hexxo');
  is("SELECT CASE WHEN 'ABC' = 'abc  ' THEN 'same' ELSE 'other' END", 'same');
  is("SELECT x FROM (VALUES ('a_c'), ('abc'), ('a%c')) t(x) WHERE x LIKE 'a[_]c' OR x LIKE 'a!%c' ESCAPE '!'", 'a_c a%c');
  is("SELECT value FROM STRING_SPLIT('b,a', ',') ORDER BY value", 'a b');
  is("SELECT STRING_AGG(x, '-') WITHIN GROUP (ORDER BY x DESC) FROM (VALUES ('a'), ('c'), ('b')) t(x)", 'c-b-a');
  is("SELECT ISNULL(CAST(NULL AS VARCHAR(3)), 'abcdef')", 'abc');
  is("SELECT FORMAT(1234.5, 'N2'), FORMAT(CAST('2026-12-24' AS DATE), 'dd.MM.yyyy')", '1,234.50,24.12.2026');
});

test('errors have the numbers of SQL Server', () => {
  fails('SELECT 1 / 0', 8134);
  fails('SELECT 2147483647 + 1', 8115);
  fails("SELECT 'a' + 1", 245);
  fails('SELECT * FROM Nothing', 208);
  fails('SELECT Nothing', 207);
  fails('SELECT @x', 137);
  fails('SELECT x, COUNT(*) FROM (VALUES (1)) t(x)', 8120);
  fails('SELECT x FROM (VALUES (1)) t(x) WHERE COUNT(*) > 1', 147);
  fails('SELECT x FROM (VALUES (1)) t(x) WHERE ROW_NUMBER() OVER (ORDER BY x) = 1', 4108);
  fails('SELECT (SELECT x FROM (VALUES (1), (2)) t(x))', 512);
  fails('SELECT 1 UNION SELECT 1, 2', 205);
  fails('SELECT a.x FROM (VALUES (1)) a(x), (VALUES (1)) b(x) WHERE x = 1', 209);
  fails('SELECT DISTINCT x FROM (VALUES (1, 2)) t(x, y) ORDER BY y', 145);
  fails("SELECT CAST('2026-02-30' AS DATE)", 241);
  // A word that starts no statement is the name of a procedure for SQL Server.
  fails('SELEC 1', 2812);
  assert.match(runSql('SELEC 1').errors[0], /Did you mean SELECT/);
  fails('CREATE TABLE t (a INT, a INT)', 2705);
  fails('EXEC Nothing', 2812);
});

test('which errors end the statement and which the batch', () => {
  assert.deepEqual(runSql("SELECT 1 / 0; SELECT 'next' ").rows.at(-1), [['next']]);
  assert.deepEqual(runSql("SELECT CAST('x' AS INT); SELECT 'next'").rows.flat(2).includes('next'), false);
  assert.deepEqual(runSql("SELECT CAST('x' AS INT);\nGO\nSELECT 'next'").rows.at(-1), [['next']]);
  // A wrong column keeps the whole batch from starting. A missing table stops it when it gets there.
  assert.equal(runSql('CREATE TABLE t (a INT);\nGO\nPRINT 1; SELECT b FROM t').texts.includes('1'), false);
  assert.equal(runSql('PRINT 1; SELECT b FROM Nothing; PRINT 2').texts.join(), '1');
});

const PETS = `CREATE TABLE Owner (Id INT IDENTITY PRIMARY KEY, Name NVARCHAR(20) UNIQUE);
CREATE TABLE Pet (Id INT IDENTITY(10, 5) PRIMARY KEY, OwnerId INT NULL REFERENCES Owner(Id) ON DELETE CASCADE, Name NVARCHAR(10) NOT NULL, Price DECIMAL(8,2) DEFAULT 9.5 CHECK (Price >= 0), Tax AS (Price * 0.19));
INSERT INTO Owner VALUES ('Ann'), ('Ben');
INSERT INTO Pet (OwnerId, Name) VALUES (1, 'Rex'), (2, 'Mia');
`;

test('tables with constraints', () => {
  is(`${PETS} SELECT * FROM Pet`, '10,1,Rex,9.50,1.8050 15,2,Mia,9.50,1.8050');
  fails(`${PETS} INSERT INTO Pet (OwnerId, Name) VALUES (7, 'Lost')`, 547);
  fails(`${PETS} INSERT INTO Pet (Name, Price) VALUES ('Bad', -1)`, 547);
  fails(`${PETS} INSERT INTO Pet (Name) VALUES ('A very long name')`, 2628);
  fails(`${PETS} INSERT INTO Pet (Name) VALUES (NULL)`, 515);
  fails(`${PETS} INSERT INTO Owner VALUES ('ann')`, 2627);
  fails(`${PETS} INSERT INTO Pet (Id, Name) VALUES (1, 'x')`, 544);
  fails(`${PETS} DROP TABLE Owner`, 3726);
  fails(`${PETS} TRUNCATE TABLE Owner`, 4712);
  is(`${PETS} DELETE FROM Owner WHERE Name = 'Ann'; SELECT Name FROM Pet`, 'Mia');
  is(`${PETS} SET IDENTITY_INSERT Pet ON; INSERT INTO Pet (Id, Name) VALUES (50, 'x'); SET IDENTITY_INSERT Pet OFF; INSERT INTO Pet (Name) VALUES ('y'); SELECT MAX(Id), SCOPE_IDENTITY() FROM Pet`, '55,55');
  // A failed statement leaves nothing behind.
  is(`${PETS} INSERT INTO Pet (Name) VALUES ('ok'), (NULL);\nGO\nSELECT COUNT(*) FROM Pet`, `515: Cannot insert the value NULL into column 'Name', table 'AxDB.dbo.Pet'; column does not allow nulls. INSERT fails.`);
  is(`${PETS} BEGIN TRY INSERT INTO Pet (Name) VALUES ('ok'), (NULL) END TRY BEGIN CATCH END CATCH SELECT COUNT(*) FROM Pet`, '2');
});

test('ALTER TABLE', () => {
  is(`${PETS} ALTER TABLE Pet ADD Born DATE;\nGO\nUPDATE Pet SET Born = '2026-01-31' WHERE Id = 10; SELECT Name, Born FROM Pet`, 'Rex,2026-01-31 Mia,NULL');
  is(`${PETS} ALTER TABLE Pet ADD Legs INT NOT NULL DEFAULT 4;\nGO\nSELECT Legs FROM Pet`, '4 4');
  fails(`${PETS} ALTER TABLE Pet ADD Legs INT NOT NULL`, 4901);
  fails(`${PETS} ALTER TABLE Pet ADD Legs INT;\nSELECT Legs FROM Pet`);
  fails(`${PETS} GO\nALTER TABLE Pet ADD Legs INT;\nSELECT Legs FROM Pet`, 207);
  is(`${PETS} ALTER TABLE Pet DROP COLUMN Tax;\nGO\nSELECT * FROM Pet WHERE Id = 10`, '10,1,Rex,9.50');
  fails(`${PETS} ALTER TABLE Pet DROP COLUMN OwnerId`, 5074);
});

test('UPDATE, DELETE, OUTPUT and MERGE', () => {
  is(`${PETS} UPDATE p SET Price = Price * 2 FROM Pet p JOIN Owner o ON o.Id = p.OwnerId WHERE o.Name = 'Ben'; SELECT Name, Price FROM Pet`, 'Rex,9.50 Mia,19.00');
  is(`${PETS} UPDATE Pet SET Price += 1 OUTPUT deleted.Price, inserted.Price, inserted.Tax WHERE Name = 'Rex'`, '9.50,10.50,1.9950');
  is(`${PETS} DELETE TOP (1) FROM Pet OUTPUT deleted.Name`, 'Rex');
  // Doubles go through a CTE with ROW_NUMBER.
  is(`${PETS} INSERT INTO Pet (Name) VALUES ('Mia'), ('Mia'); WITH d AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY Name ORDER BY Id) AS n FROM Pet) DELETE FROM d WHERE n > 1; SELECT Id, Name FROM Pet`, '10,Rex 15,Mia');
  is(`${PETS} MERGE Pet AS t USING (VALUES ('Mia', 1.0), ('New', 2.0)) AS s(Name, Price) ON t.Name = s.Name
    WHEN MATCHED THEN UPDATE SET Price = s.Price WHEN NOT MATCHED THEN INSERT (Name, Price) VALUES (s.Name, s.Price) WHEN NOT MATCHED BY SOURCE THEN DELETE
    OUTPUT $action, inserted.Name, deleted.Name;`, 'DELETE,NULL,Rex UPDATE,Mia,Mia INSERT,New,NULL');
  fails(`${PETS} MERGE Pet AS t USING (VALUES ('Mia'), ('mia')) AS s(Name) ON t.Name = s.Name WHEN MATCHED THEN DELETE;`, 8672);
});

test('transactions', () => {
  is(`${PETS} BEGIN TRAN; DELETE FROM Pet; ROLLBACK; SELECT COUNT(*), @@TRANCOUNT FROM Pet`, '2,0');
  is(`${PETS} BEGIN TRAN; UPDATE Pet SET Name = 'a'; SAVE TRAN s; DELETE FROM Pet; ROLLBACK TRAN s; COMMIT; SELECT Name FROM Pet`, 'a a');
  is(`${PETS} BEGIN TRAN; BEGIN TRAN; COMMIT; SELECT @@TRANCOUNT; ROLLBACK`, '1');
  is(`${PETS} BEGIN TRAN; CREATE TABLE x (a INT); ROLLBACK; SELECT OBJECT_ID('x')`, 'NULL');
  fails('COMMIT', 3902);
  fails('ROLLBACK', 3903);
  // The transaction that nobody commits ends with the script.
  assert.match(runSql(`${PETS} BEGIN TRAN; DELETE FROM Pet`).texts.at(-1)!, /still open/);
  // With XACT_ABORT, an error in TRY leaves a transaction that can only go back.
  is(`${PETS} SET XACT_ABORT ON; BEGIN TRY BEGIN TRAN; SELECT 1 / 0; COMMIT; END TRY BEGIN CATCH SELECT XACT_STATE(), ERROR_NUMBER(); ROLLBACK; END CATCH`, '-1,8134');
  // A table variable keeps its rows.
  is('DECLARE @t TABLE (a INT); BEGIN TRAN; INSERT INTO @t VALUES (1); ROLLBACK; SELECT COUNT(*) FROM @t', '1');
});

test('variables, IF, WHILE and TRY', () => {
  is('DECLARE @i INT = 0, @s INT = 0; WHILE 1 = 1 BEGIN SET @i += 1; IF @i = 3 CONTINUE; IF @i > 5 BREAK; SET @s += @i; END SELECT @s', '12');
  is("DECLARE @t VARCHAR(50) = ''; SELECT @t += x + ';' FROM (VALUES ('b'), ('a')) v(x) ORDER BY x; SELECT @t", 'a;b;');
  is("DECLARE @x VARCHAR(3) = 'abcdef'; SELECT @x", 'abc');
  is("BEGIN TRY THROW 50001, 'No', 3; END TRY BEGIN CATCH SELECT ERROR_NUMBER(), ERROR_MESSAGE(), ERROR_STATE(), ERROR_SEVERITY(), ERROR_LINE() END CATCH", '50001,No,3,16,1');
  assert.deepEqual(runSql("RAISERROR('Hello %s, %d rows', 10, 1, 'Ann', 5); RAISERROR('Bad %05d', 16, 2, 42); PRINT 'on'"), { rows: [], errors: ['50000: Bad 00042'], texts: ['Hello Ann, 5 rows', 'on'] });
  is('SELECT x FROM (VALUES (1), (2)) t(x); SELECT @@ROWCOUNT', '2');
  // The name of a table is wrong: CATCH in the same batch does not get it.
  fails('BEGIN TRY SELECT * FROM Nothing END TRY BEGIN CATCH PRINT 1 END CATCH', 208);
  is("BEGIN TRY EXEC('SELECT * FROM Nothing') END TRY BEGIN CATCH SELECT ERROR_NUMBER() END CATCH", '208');
});

test('procedures, functions, views and cursors', () => {
  const add = `${PETS}
GO
CREATE PROCEDURE dbo.AddPet @Name NVARCHAR(10), @Price DECIMAL(8,2) = 5, @NewId INT OUTPUT AS
BEGIN
  SET NOCOUNT ON;
  IF @Price < 0 THROW 50001, 'A price is never negative.', 1;
  INSERT INTO Pet (Name, Price) VALUES (@Name, @Price);
  SET @NewId = SCOPE_IDENTITY();
  RETURN 7;
END
GO
DECLARE @id INT, @rc INT;
`;
  is(`${add} EXEC @rc = dbo.AddPet @Name = 'Kim', @NewId = @id OUTPUT; SELECT @id, @rc`, '20,7');
  is(`${add} BEGIN TRY EXEC AddPet 'Bad', -1, @id OUTPUT; END TRY BEGIN CATCH SELECT ERROR_NUMBER(), ERROR_PROCEDURE(), ERROR_LINE() END CATCH`, '50001,AddPet,4');
  // NOCOUNT of the procedure ends with it.
  assert.equal(runSql(`${add} EXEC AddPet 'Kim', 1, @id OUTPUT; SELECT 1`).texts.at(-1), '(1 row affected)');
  fails(`${add} EXEC AddPet`, 201);
  fails(`${add} EXEC AddPet 'a', 1, 2, 3`, 8144);
  is(`CREATE FUNCTION dbo.Fact (@n INT) RETURNS INT AS BEGIN IF @n < 2 RETURN 1; RETURN @n * dbo.Fact(@n - 1); END\nGO\nSELECT dbo.Fact(5)`, '120');
  is(`${PETS}\nGO\nCREATE FUNCTION dbo.PetsOf (@name NVARCHAR(20)) RETURNS TABLE AS RETURN (SELECT p.Name FROM Pet p JOIN Owner o ON o.Id = p.OwnerId WHERE o.Name = @name)\nGO\nSELECT o.Name, x.Name FROM Owner o OUTER APPLY dbo.PetsOf(o.Name) x`, 'Ann,Rex Ben,Mia');
  is(`${PETS}\nGO\nCREATE VIEW Cheap AS SELECT Name, Price FROM Pet WHERE Price < 10\nGO\nSELECT COUNT(*) FROM Cheap`, '2');
  fails('CREATE FUNCTION f () RETURNS INT AS BEGIN SELECT 1; RETURN 1; END', 444);
  fails('CREATE VIEW v AS SELECT 1', 8155);
  is(`${PETS} DECLARE c CURSOR FOR SELECT Name FROM Pet ORDER BY Name; DECLARE @n NVARCHAR(10), @all NVARCHAR(100) = '';
    OPEN c; FETCH NEXT FROM c INTO @n; WHILE @@FETCH_STATUS = 0 BEGIN SET @all += @n + ';'; FETCH NEXT FROM c INTO @n; END CLOSE c; DEALLOCATE c; SELECT @all`, 'Mia;Rex;');
  is("DECLARE @n INT; EXEC sp_executesql N'SELECT @out = COUNT(*) FROM (VALUES (1), (2), (3)) t(x) WHERE x > @min', N'@min INT, @out INT OUTPUT', @min = 1, @out = @n OUTPUT; SELECT @n", '2');
  is("CREATE TABLE #r (a INT, b INT); INSERT INTO #r EXEC('SELECT 1, 2; SELECT 3, 4'); SELECT * FROM #r", '1,2 3,4');
  fails('CREATE PROCEDURE p AS EXEC p\nGO\nEXEC p', 217);
});

test('grouping sets, PIVOT, TOP and recursion', () => {
  const sales = "(VALUES ('a', 2025, 1), ('a', 2026, 2), ('b', 2026, 4)) s(item, y, n)";
  is(`SELECT item, y, SUM(n), GROUPING(item) FROM ${sales} GROUP BY ROLLUP (item, y)`, 'a,2025,1,0 a,2026,2,0 b,2026,4,0 a,NULL,3,0 b,NULL,4,0 NULL,NULL,7,1');
  is(`SELECT * FROM ${sales} PIVOT (SUM(n) FOR y IN ([2025], [2026])) p`, 'a,1,2 b,NULL,4');
  is('SELECT item, what, v FROM (VALUES (1, 2, 3)) t(item, x, y) UNPIVOT (v FOR what IN (x, y)) u', '1,x,2 1,y,3');
  is('SELECT TOP 2 WITH TIES x FROM (VALUES (1), (2), (2), (3)) t(x) ORDER BY x', '1 2 2');
  is('SELECT TOP 50 PERCENT x FROM (VALUES (1), (2), (3)) t(x) ORDER BY x', '1 2');
  is('WITH n AS (SELECT 1 AS i UNION ALL SELECT i + 1 FROM n WHERE i < 5) SELECT SUM(i) FROM n', '15');
  fails('WITH n AS (SELECT 1 AS i UNION ALL SELECT i + 1 FROM n) SELECT SUM(i) FROM n', 530);
  is('WITH n AS (SELECT 1 AS i UNION ALL SELECT i + 1 FROM n WHERE i < 500) SELECT COUNT(*) FROM n OPTION (MAXRECURSION 0)', '500');
});

test('what the playground does not know stops with a message', () => {
  for (const sql of ['SELECT * FROM sys.tables', 'CREATE TRIGGER t ON x AFTER INSERT AS SELECT 1', 'SELECT CAST(1 AS XML)', 'SELECT 1 FOR JSON PATH', 'WAITFOR DELAY \'00:00:01\'', 'EXEC sp_help']) {
    assert.match(runSql(sql).errors[0] ?? 'nothing', /^0: Not supported yet/, sql);
  }
  // CATCH does not hide it.
  assert.match(runSql("BEGIN TRY EXEC sp_help END TRY BEGIN CATCH PRINT 'hidden' END CATCH").errors[0], /Not supported yet/);
  assert.match(runSql('SELECT COUNT(*) FROM GENERATE_SERIES(1, 9000) a CROSS JOIN GENERATE_SERIES(1, 9000) b').errors[0], /too much work/);
});

test('SQL works on the tables of the project', () => {
  const items: SqlItem[] = [];
  const run = (sql: string, data = practiceData()): ReturnType<typeof startScript> => {
    items.length = 0;
    const script = startScript(compile([]), sql, data, { show: (i) => items.push(i), now: () => Date.UTC(2026, 11, 24), random: () => 0.5, company: 'dat', user: 'Admin' });
    for (const _ of script.steps);
    return script;
  };
  const rows = (): (string | null)[][] => items.flatMap((i) => (i.k === 'grid' ? i.grid.rows : []));
  const first = run("INSERT INTO CustGroup (CustGroup, Name, DataAreaId) VALUES ('77', 'Schools', 'dat'); SELECT Name, RecVersion, PaymTermId FROM CustGroup WHERE CustGroup = '77'");
  assert.deepEqual(rows(), [['Schools', '1', '']]);
  const { changes } = first;
  assert.deepEqual(Object.keys(changes!.tables), ['custgroup']);
  assert.equal(changes!.sql, undefined);
  run("SELECT COUNT(*) FROM CustGroup WHERE CustGroup = '77'; CREATE TABLE Mine (a INT); INSERT INTO Mine VALUES (1)", { ...practiceData(), nextRecId: changes!.nextRecId, tables: { ...practiceData().tables, ...changes!.tables } });
  assert.deepEqual(rows(), [['1']]);
  // The unique index of the table holds here too.
  run("INSERT INTO CustGroup (CustGroup, DataAreaId) SELECT TOP 1 CustGroup, DataAreaId FROM CustGroup");
  assert.equal(items.find((i) => i.k === 'error')?.number, 2601);
  run('BEGIN TRAN; DELETE FROM CustGroup; ROLLBACK; SELECT COUNT(*) FROM CustGroup');
  assert.notDeepEqual(rows(), [['0']]);
  run('SELECT CustAccount FROM SalesTable WHERE SalesStatus = 1');
  assert.ok(rows().length > 0);
});

test('tables of a script stay in the project', () => {
  const host = { show: () => undefined, now: () => 0, random: () => 0, company: 'dat', user: 'Admin' };
  const first = startScript(compile([]), `${PETS}\nGO\nCREATE VIEW Names AS SELECT Name FROM Pet`, practiceData(), host);
  for (const _ of first.steps);
  const items: SqlItem[] = [];
  const second = startScript(compile([]), "INSERT INTO Pet (Name) VALUES ('Zoe'); SELECT * FROM Names; SELECT MAX(Id) FROM Pet", { ...practiceData(), sql: structuredClone(first.changes!.sql) }, { ...host, show: (i) => void items.push(i) });
  for (const _ of second.steps);
  assert.deepEqual(items.flatMap((i) => (i.k === 'grid' ? [i.grid.rows.flat()] : [])), [['Rex', 'Mia', 'Zoe'], ['20']]);
});

test('mistakes show while somebody types', () => {
  const check = (text: string): string[] => checkScript(compile([]), { id: 'x', name: 'x', text }, practiceData()).map((d) => `${d.line}:${d.col} ${d.message}`);
  assert.deepEqual(check('SELECT AccountNum\nFROM CustTabel'), ['2:6 Invalid object name \'CustTabel\'. Did you mean CustTable?']);
  assert.deepEqual(check('SELECT AcountNum FROM CustTable'), ["1:8 Invalid column name 'AcountNum'. Did you mean AccountNum?"]);
  assert.deepEqual(check('DECLARE @total INT;\nSET @totl = 1;'), ['2:1 Must declare the scalar variable "@totl". Did you mean @total?']);
  assert.deepEqual(check("IF OBJECT_ID('Pet') IS NOT NULL DROP TABLE Pet;\nCREATE TABLE Pet (Id INT);\nINSERT INTO Pet VALUES (1);\nSELECT Id FROM Pet;"), []);
  assert.deepEqual(check(`${PETS}\nSELECT Nme FROM Pet`), ["6:8 Invalid column name 'Nme'. Did you mean Name?"]);
  assert.equal(check('BREAK').length, 1);
});

// ---- on the page and inside of X++

const suggested = (text: string, sql?: SqlStore): string[] => {
  const at = text.indexOf('|');
  return suggestInScript(compile([]), text.replace('|', ''), at, { ...practiceData(), sql }).map((s) => s.label);
};

test('suggestions follow the tables of the statement', () => {
  assert.deepEqual(suggested('SELECT p.| FROM CustTable c JOIN PaymTerm p ON 1 = 1').slice(0, 2), ['PaymTermId', 'Description']);
  assert.ok(suggested('SELECT | FROM CustTable').includes('CreditMax'));
  assert.ok(!suggested('SELECT * FROM CustTable;\nSELECT | FROM PaymTerm').includes('CreditMax'));
  assert.ok(suggested('SELECT * FROM |').includes('CustTable'));
  assert.deepEqual(suggested("SELECT 'a | b'"), []);
  assert.deepEqual(suggested('-- FROM |'), []);
  assert.deepEqual(suggested('WITH x AS (SELECT AccountNum, CreditMax * 2 AS Twice FROM CustTable) SELECT x.| FROM x'), ['AccountNum', 'Twice']);
  assert.deepEqual(suggested('CREATE TABLE #t (a int, b int, PRIMARY KEY (a));\nSELECT #t.| FROM #t'), ['a', 'b']);
  assert.ok(suggested('DECLARE @total int;\nSET @|').includes('@total'));
});

const DESIGN = `CREATE TABLE Pet (Id int IDENTITY(5, 5) PRIMARY KEY, Name nvarchar(20) NOT NULL DEFAULT (N'none'), Twice AS Id * 2, Born datetime2(3), Price decimal(9, 2), CONSTRAINT Positive CHECK (Price > 0));
CREATE TABLE Visit (PetId int REFERENCES Pet (Id) ON DELETE CASCADE, Day date);
INSERT INTO Pet (Name, Born, Price) VALUES (N'Rex', '2024-02-29 12:30', 12.5), (DEFAULT, NULL, NULL);
INSERT INTO Visit VALUES (5, '2026-01-01');
GO
CREATE PROCEDURE CountPets AS SELECT COUNT(*) FROM Pet;`;

test('the tables of scripts come back from a .zip file as they were', () => {
  const host = { show: () => undefined, now: () => 0, random: () => 0, company: 'dat', user: 'Admin' };
  const run = startScript(compile([]), DESIGN, practiceData(), host);
  for (const _ of run.steps);
  const stored = { ...practiceData(), sql: run.changes!.sql! };
  const back = readRows(writeRows(stored))!;
  assert.deepEqual(back.sql!.tables.pet.rows, stored.sql.tables.pet.rows);
  const view = viewTable(compile([]), 'Pet', back, 10)!;
  assert.deepEqual(view.rows, [['5', 'Rex', '10', '2024-02-29 12:30:00.000', '12.50'], ['10', 'none', '20', null, null]]);
  const items: SqlItem[] = [];
  const next = startScript(compile([]), "INSERT INTO Pet (Price) VALUES (-1);\nDELETE FROM Pet WHERE Id = 5;\nSELECT * FROM Visit;\nEXEC CountPets;", back, { ...host, show: (i) => void items.push(i) });
  for (const _ of next.steps);
  assert.deepEqual(items.flatMap((i): unknown[] => (i.k === 'grid' ? [i.grid.rows] : i.k === 'error' ? [i.number] : [])), [547, [], [['1']]]);
  // A changed file must not reach the engine.
  const text = writeRows(stored);
  for (const [from, to] of [['"Price > 0"', '"Price >"'], ['"k":"date"', '"k":"dates"'], ['"Rex"', '7'], ['"columns":[0]', '"columns":[9]'], ['"no action"', '"none"'], ['"cascade"', '"other"']]) {
    if (!text.includes(from)) continue;
    assert.equal(readRows(text.replace(from, to)), undefined, from);
  }
});

const X_SQL = `Statement statement = new Connection().createStatement();
ResultSet r;
`;
const says = (code: string): string[] => {
  const { log, errors, failure } = run(X_SQL + code, {}, {}, [], { data: practiceData() });
  return [...errors, ...log, ...(failure ? [failure.message] : [])];
};

test('X++ reads rows with SQL, as in the example of the class ResultSet', () => {
  // https://learn.microsoft.com/en-us/previous-versions/dotnet/api/dynamics.ax.application.resultset
  assert.deepEqual(says(`str sql = "SELECT AccountNum, CreditMax, RecId, CreatedDateTime, Blocked FROM CustTable WHERE AccountNum = 'C0001'";
    SqlStatementExecutePermission perm = new SqlStatementExecutePermission(sql);
    perm.assert();
    r = statement.executeQuery(sql);
    while (r.next())
    {
        CustTable c = CustTable::find(r.getString(1));
        info(strFmt("%1 %2 %3 %4 %5", r.getString(1), r.getReal(2) == c.CreditMax, r.getInt64(3) == c.RecId, r.getDateTime(4) == c.CreatedDateTime, r.getInt(5)));
    }
    CodeAccessPermission::revertAssert();`), ['C0001 true true true 0']);
  assert.deepEqual(says(`r = statement.executeQuery("SELECT CAST(NULL AS int) AS a, CAST('2026-03-01' AS date) AS b, N'x' AS c");
    r.next(); info(strFmt("%1 %2 %3 %4", r.getInt(1), r.wasNull(1), r.getDate(2) == 1\\3\\2026, r.getMetaData().getColumnName(3)));`), ['0 true true c']);
  // https://learn.microsoft.com/en-us/previous-versions/dotnet/api/dynamics.ax.application.resultsetmetadata
  assert.deepEqual(says(`r = statement.executeQuery("SELECT CAST('6F9619FF-8B86-D011-B42D-00C04FC964FF' AS uniqueidentifier) AS Id, 1 AS One");
    r.next(); info(strFmt("%1 %2", r.getGuid(1) == str2Guid("{6F9619FF-8B86-D011-B42D-00C04FC964FF}"), r.getMetaData().getColumnCount()));
    r.close(); statement.close();`), ['true 2']);
});

test('parameters cannot change the SQL', () => {
  // https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/query-with-parameters
  assert.deepEqual(says(`Map p = SqlParams::create();
    p.insert('Name', "x'; DELETE FROM CustTable --"); p.add('max', 2.5); p.add('day', 2\\1\\2026); p.add('flag', true);
    r = statement.executeQueryWithParameters("SELECT @Name, @max * 2, @day, @flag", p); r.next();
    info(r.getString(1)); info(strFmt("%1 %2 %3", r.getReal(2), r.getDate(3) == 2\\1\\2026, r.getBoolean(4)));
    info(strFmt("%1", (select count(RecId) from CustTable).RecId));`), ["x'; DELETE FROM CustTable --", '5.00 true true', '10']);
});

test('SQL takes part in the transactions of X++', () => {
  // SQL changes the rows of both companies. X++ sees only its own ones.
  const change = `statement.executeUpdate("UPDATE CustTable SET CreditMax = 1 WHERE CustGroup = '10'")`;
  const sum = 'info(strFmt("%1", (select sum(CreditMax) from CustTable where CustTable.CustGroup == "10").CreditMax));';
  assert.deepEqual(says(`ttsbegin; info(strFmt("%1", ${change})); ${sum} ttsabort; ${sum} ttsbegin; ${change}; ttscommit; ${sum}`), ['6', '4.00', '9,000.00', '4.00']);
  assert.deepEqual(says(`ttsbegin; statement.executeUpdate("CREATE TABLE Own (a int)"); statement.executeUpdate("INSERT INTO Own VALUES (1), (2)"); ttscommit;
    ttsbegin; statement.executeUpdate("DELETE FROM Own"); ttsabort;
    r = statement.executeQuery("SELECT COUNT(*) FROM Own"); r.next(); info(strFmt("%1", r.getInt(1)));`), ['2']);
  assert.match(says('ttsbegin; statement.executeUpdate("BEGIN TRANSACTION"); ttscommit;')[0], /^Not supported yet: BEGIN TRANSACTION/);
});

test('wrong SQL is an error that catch gets', () => {
  assert.deepEqual(says(`try { statement.executeQuery("SELECT * FROM CustTabel"); } catch (Exception::Error) { info("caught"); }
    statement.executeQuery("SELEC 1");`), ['caught', "SQL error 2812: Could not find stored procedure 'SELEC'. Did you mean SELECT?"]);
  assert.match(says('r = statement.executeQuery("SELECT 1"); info(strFmt("%1", r.getInt(1)));')[0], /^Call next\(\)/);
  assert.match(says('r = statement.executeQuery("SELECT 1"); r.next(); info(strFmt("%1", r.getInt(2)));')[0], /no column 2/);
});
