import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SAMPLES } from '../src/samples.ts';
import { colourLine, SQL_GRAMMAR, XPP_GRAMMAR, type Grammar } from '../src/ui/grammar.ts';
import { afterBrace, afterNewLine, History, insertSnippet, movedLines, type Edit } from '../src/ui/typing.ts';

const kinds = (line: string, grammar: Grammar = XPP_GRAMMAR, state?: string): string => colourLine(grammar, line, state).pieces.filter((p) => p.kind).map((p) => `${p.kind}:${p.text}`).join(' ');

/** | is the cursor. What comes out has | at the start and at the end of the selection. */
function at(text: string, edit: (text: string, at: number) => Edit | undefined): string {
  const place = text.indexOf('|');
  const plain = text.replace('|', '');
  const e = edit(plain, place) ?? { start: place, end: place, text: '', from: place, to: place };
  const after = plain.slice(0, e.start) + e.text + plain.slice(e.end);
  return after.slice(0, e.from) + '|' + after.slice(e.from, e.to) + (e.to > e.from ? '|' : '') + after.slice(e.to);
}
const line = (text: string, isSql = false): string => at(text, (t, place) => afterNewLine(t, place, isSql));

test('the colours of X++', () => {
  assert.equal(kinds('static void main(Args _args) // go'), 'keyword:static keyword:void function:main comment:// go');
  assert.equal(kinds('INT x = 12 + max(0xFF, 1.5e3); str s = "a\\"b";'), 'type:INT number:12 function:max number:0xFF number:1.5e3 type:str string:"a\\"b"');
  assert.equal(kinds("NoYes::Yes #macro 'open"), "type:NoYes macro:#macro string:'open");
  assert.equal(kinds('int count; select count(RecId)'), 'type:int keyword:select keyword:count');
  assert.equal(kinds('d = 24\\12\\2026;'), 'number:24\\12\\2026');
});

test('a comment and an SQL text can go over several lines', () => {
  const first = colourLine(XPP_GRAMMAR, 'a = 1; /* here');
  assert.equal(first.state, 'comment');
  assert.equal(kinds('it ends */ while (true)', XPP_GRAMMAR, first.state), 'comment:it ends */ keyword:while keyword:true');
  const sql = colourLine(SQL_GRAMMAR, "SELECT N'it''s");
  assert.deepEqual([sql.state, kinds("over' AS [x y], LEFT(@a, 2) -- c", SQL_GRAMMAR, sql.state)], ['string', "string:over' keyword:AS function:LEFT macro:@a number:2 comment:-- c"]);
});

test('no letter gets lost in the colours', () => {
  const texts = SAMPLES.map(({ text }) => [XPP_GRAMMAR, text] as const);
  for (const [grammar, text] of [...texts, [SQL_GRAMMAR, "SELECT a FROM b -- c\n/* d\n*/ WHERE x = 'y\n''z'"] as const]) {
    let state = 'root';
    for (const l of [...text.split('\n'), 'ä § 😀 \t\\ ` ~ "', '@"x" @', "'"]) {
      const read = colourLine(grammar, l, state);
      assert.equal(read.pieces.map((p) => p.text).join(''), l);
      state = read.state;
    }
  }
});

test('a new line starts where the one before did', () => {
  assert.equal(line('    a = 1;\n|'), '    a = 1;\n    |');
  assert.equal(line('a = 1;\n|b = 2;'), 'a = 1;\n|b = 2;');
  assert.equal(line('    /// text\n|'), '    /// text\n    /// |');
  assert.equal(line('  SELECT a {\n|', true), '  SELECT a {\n  |');
});

test('behind a { the line moves to the right, and a missing } comes along', () => {
  assert.equal(line('  if (a) {\n|'), '  if (a) {\n      |\n  }');
  assert.equal(line('if (a)\n{ // go\n|\n}'), 'if (a)\n{ // go\n    |\n}');
  assert.equal(line('{\n|}'), '{\n    |\n}');
  assert.equal(line('info("{"); // }\n{\n|'), 'info("{"); // }\n{\n    |\n}');
});

test('a } moves below its {', () => {
  assert.equal(at('  while (a)\n  {\n      b();\n      }|', afterBrace), '  while (a)\n  {\n      b();\n  }|');
  assert.equal(at('{\n    {\n    }\n    }|', afterBrace), '{\n    {\n    }\n}|');
  assert.equal(at('a }|', afterBrace), 'a }|');
  assert.equal(at('    }|', afterBrace), '    }|');
});

test('a snippet comes in with its places', () => {
  const put = (text: string, snippet: string): string => at(text, (t, place) => insertSnippet(t, place, place, snippet));
  assert.equal(put('    |', 'for (int ${1:i} = 1; ${1:i} < ${2:10}; ${1:i}++)\n{\n    $0\n}'), '    for (int |i| = 1; i < 10; i++)\n    {\n        \n    }');
  assert.equal(put('|', 'ttsbegin;\n$0\nttscommit;'), 'ttsbegin;\n|\nttscommit;');
  assert.equal(put('a|b', 'x'), 'ax|b');
});

test('lines move with the text', () => {
  const move = (before: string, after: string, lines: number[]): number[] => lines.map(movedLines(before, after));
  assert.deepEqual(move('a\nb\nc', 'a\nx\nb\nc', [1, 2, 3]), [1, 3, 4]);
  assert.deepEqual(move('a\nb\nc', 'a\nc', [1, 2, 3]), [1, 1, 2]);
  assert.deepEqual(move('a\nb\nc', 'a\nB\nc', [1, 2, 3]), [1, 2, 3]);
  assert.deepEqual(move('a', 'x\na', [1]), [2]);
  assert.deepEqual(move('a\nb', '', [1, 2]), [1, 1]);
});

test('undo goes back in steps, and redo forward', () => {
  const history = new History('');
  const type = (text: string, time: number): void => history.add({ text, from: text.length, to: text.length }, true, time);
  type('a', 0);
  type('ab', 300);
  type('ab c', 2000);
  history.moved(0, 0);
  type('xab c', 2100);
  history.add({ text: 'formatted', from: 0, to: 0 }, false, 2200);
  type('formatted!', 2300);
  const back = Array.from({ length: 6 }, () => history.undo()?.text);
  assert.deepEqual(back, ['formatted', 'xab c', 'ab c', 'ab', '', undefined]);
  assert.deepEqual([history.redo()?.text, history.redo()?.text, history.canUndo, history.canRedo], ['ab', 'ab c', true, true]);
  type('new', 5000);
  assert.deepEqual([history.redo(), history.canRedo, history.undo()?.text], [undefined, false, 'ab c']);
});
