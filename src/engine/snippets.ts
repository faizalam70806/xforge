// Ready-made pieces of code. $1, $2 are the places to fill in, $0 is where the cursor ends.

export interface Snippet {
  label: string;
  /** What it is, in a few words. */
  detail: string;
  body: string;
  /** Where it fits: between statements, between the methods of a class, or outside of a class. */
  place: 'statement' | 'member' | 'file';
}

const s = (place: Snippet['place'], label: string, detail: string, body: string): Snippet => ({ place, label, detail, body });

export const SNIPPETS: Snippet[] = [
  s('statement', 'for', 'loop with a number', 'for (int ${1:i} = 1; ${1:i} <= ${2:10}; ${1:i}++)\n{\n    $0\n}'),
  s('statement', 'while', 'loop with a condition', 'while (${1:condition})\n{\n    $0\n}'),
  s('statement', 'do', 'loop that runs at least once', 'do\n{\n    $0\n}\nwhile (${1:condition});'),
  s('statement', 'if', 'condition', 'if (${1:condition})\n{\n    $0\n}'),
  s('statement', 'ifelse', 'condition with an else', 'if (${1:condition})\n{\n    $2\n}\nelse\n{\n    $0\n}'),
  s('statement', 'switch', 'one of several cases', 'switch (${1:value})\n{\n    case ${2:1}:\n        $0\n        break;\n    default:\n        break;\n}'),
  s('statement', 'try', 'catch an error', 'try\n{\n    $0\n}\ncatch (${1:Exception::Error})\n{\n    ${2:error("It did not work");}\n}'),
  s('statement', 'select', 'one row of a table', 'select firstonly ${1:custTable}\n    where ${1:custTable}.${2:AccountNum} == ${3:"C0001"};\n$0'),
  s('statement', 'while select', 'each row of a table', 'while select ${1:custTable}\n    where ${1:custTable}.${2:CustGroup} == ${3:"10"}\n{\n    $0\n}'),
  s('statement', 'ttsbegin', 'transaction', 'ttsbegin;\n$0\nttscommit;'),
  s('member', 'main', 'where Run starts', 'public static void main(Args _args)\n{\n    $0\n}'),
  s('member', 'method', 'method of an object', 'public ${1:void} ${2:run}()\n{\n    $0\n}'),
  s('member', 'static method', 'method of the class', 'public static ${1:void} ${2:run}()\n{\n    $0\n}'),
  s('member', 'new', 'constructor', 'public void new()\n{\n    $0\n}'),
  s('member', 'parm', 'read or set a variable', 'public ${1:str} parm${2:Name}(${1:str} _${3:name} = ${3:name})\n{\n    ${3:name} = _${3:name};\n    return ${3:name};\n}$0'),
  s('member', 'test method', 'test, in a class that extends SysTestCase', '[SysTestMethod]\npublic void test${1:Something}()\n{\n    this.assertEquals(${2:3}, ${3:1 + 2});$0\n}'),
  s('file', 'class', 'class that Run can start', 'class ${1:Hello}\n{\n    public static void main(Args _args)\n    {\n        $0\n    }\n}'),
  s('file', 'test class', 'class with tests', 'class ${1:Hello}Test extends SysTestCase\n{\n    [SysTestMethod]\n    public void test${2:Something}()\n    {\n        this.assertEquals(${3:3}, ${4:1 + 2});$0\n    }\n}'),
];
