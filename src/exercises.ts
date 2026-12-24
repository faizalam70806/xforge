// The exercises, from easy to hard. A test solves each of them, and checks that nobody passes with the code it starts with.

import type { Checks } from './engine/judge.ts';

export interface Exercise {
  /** Part of the address of the file. It stays, because the answers are stored with it. */
  id: string;
  title: string;
  /** The name of the class, or of the program when it has no class. */
  name: string;
  /** `...` is code. An empty line starts a new paragraph. */
  task: string;
  /** A class that is there already. */
  given?: { name: string; text: string };
  starter: string;
  /** One after the other, from a small push to almost the answer. */
  hints: string[];
  solution: string;
  checks: Checks;
}

const code = String.raw;

/** A class with one static method that somebody fills in, and a main that calls it. */
const withMain = (name: string, method: string, body: string, main: string): string => code`class ${name}
{
    public static ${method}
    {
${body.replace(/^(?=.)/gm, '        ')}
    }

    public static void main(Args _args)
    {
        ${main}
    }
}
`;

export const EXERCISE_LIST: Exercise[] = [
  // ---- first steps
  {
    id: 'hello', title: 'Say hello', name: 'SayHello',
    task: 'Write `Hello, X++!` in the Infolog.\n\nThe function `info` does that. It takes a text, and a text stands in quotes.',
    starter: code`// Write your line below, then press Run.
`,
    hints: ['A statement ends with a semicolon.', 'It begins with `info("` and ends with `");`'],
    solution: code`info("Hello, X++!");
`,
    checks: { output: ['Hello, X++!'] },
  },
  {
    id: 'name-and-age', title: 'Name and age', name: 'NameAndAge',
    task: 'Two variables are there already. Use them to write this line:\n\n`Mira is 19 years old.`\n\n`strFmt` puts values into a text. `%1` is the first value, `%2` the second one.',
    starter: code`str name = "Mira";
int age  = 19;

`,
    hints: ['`strFmt("%1 has a cat.", name)` gives `Mira has a cat.`', 'Put the whole `strFmt(...)` between the brackets of `info`.'],
    solution: code`str name = "Mira";
int age  = 19;

info(strFmt("%1 is %2 years old.", name, age));
`,
    checks: { output: ['Mira is 19 years old.'], uses: [{ word: /\binfo\s*\([^;]*\bname\b[^;]*\bage\b/i, title: 'The line uses the variables name and age' }] },
  },
  {
    id: 'swap', title: 'Swap two values', name: 'SwapTwoValues',
    task: 'After your code, `first` must hold what was in `second`, and the other way round. Change nothing in the last line.\n\nThe Infolog then shows `8 and 3`.',
    starter: code`int first  = 3;
int second = 8;

// Swap them here.


info(strFmt("%1 and %2", first, second));
`,
    hints: ['After `first = second;` the old value of `first` is gone. Where could you keep it before?', 'A third variable helps: `int keep = first;`'],
    solution: code`int first  = 3;
int second = 8;

int keep = first;
first  = second;
second = keep;

info(strFmt("%1 and %2", first, second));
`,
    checks: { output: ['8 and 3'], uses: [{ word: /\bfirst\s*=\s*second\b|\bsecond\s*=\s*first\b/i, title: 'One variable gets the value of the other one' }] },
  },
  {
    id: 'minutes', title: 'Minutes to hours', name: 'MinutesToHours',
    task: 'A film takes 135 minutes. Write how long that is:\n\n`2 hours and 15 minutes`\n\n`div` divides whole numbers, and `mod` gives what is left over.',
    starter: code`int minutes = 135;

`,
    hints: ['`7 div 3` gives 2, and `7 mod 3` gives 1.', 'The hours are `minutes div 60`.'],
    solution: code`int minutes = 135;

info(strFmt("%1 hours and %2 minutes", minutes div 60, minutes mod 60));
`,
    checks: { output: ['2 hours and 15 minutes'], uses: [{ word: /\bdiv\b|\bmod\b/i, title: 'The code calculates with div or mod' }] },
  },
  // ---- decisions
  {
    id: 'even', title: 'Even or odd', name: 'EvenOrOdd',
    task: 'From here on, your code is a method. It gets a value, and `return` gives the answer back.\n\n`isEven` must give `true` for even numbers such as 4, and `false` for odd ones such as 7.',
    starter: withMain('EvenOrOdd', 'boolean isEven(int _number)', '// Change this line.\nreturn false;', 'info(EvenOrOdd::isEven(4) ? "4 is even" : "4 is odd");'),
    hints: ['An even number leaves nothing over when you divide it by 2.', '`==` compares two values and gives `true` or `false`.'],
    solution: withMain('EvenOrOdd', 'boolean isEven(int _number)', 'return _number mod 2 == 0;', 'info(EvenOrOdd::isEven(4) ? "4 is even" : "4 is odd");'),
    checks: { calls: [['EvenOrOdd::isEven(4)', 'true'], ['EvenOrOdd::isEven(7)', 'false'], ['EvenOrOdd::isEven(0)', 'true'], ['EvenOrOdd::isEven(-3)', 'false']] },
  },
  {
    id: 'ticket', title: 'The price of a ticket', name: 'TicketPrice',
    task: 'A swimming pool has these prices:\n\nBelow 6 years it is free. Below 18 a ticket costs 5. From 65 on it costs 6. Everybody else pays 10.\n\nLet `price` give the right price for an age.',
    starter: withMain('TicketPrice', 'int price(int _age)', 'return 10;', 'info(strFmt("A child of 7 pays %1", TicketPrice::price(7)));'),
    hints: ['Begin with the youngest: `if (_age < 6) { return 0; }`', 'After a `return` the method ends. So the next `if` only sees the ages that are left.', 'What about somebody who is exactly 18, or exactly 65?'],
    solution: withMain('TicketPrice', 'int price(int _age)', 'if (_age < 6)\n{\n    return 0;\n}\nif (_age < 18)\n{\n    return 5;\n}\nif (_age >= 65)\n{\n    return 6;\n}\nreturn 10;', 'info(strFmt("A child of 7 pays %1", TicketPrice::price(7)));'),
    checks: { calls: [['TicketPrice::price(3)', '0'], ['TicketPrice::price(6)', '5'], ['TicketPrice::price(17)', '5'], ['TicketPrice::price(18)', '10'], ['TicketPrice::price(64)', '10'], ['TicketPrice::price(65)', '6']] },
  },
  {
    id: 'weekend', title: 'Is it the weekend?', name: 'WeekendCheck',
    task: 'Let `isWeekend` tell whether a date is a Saturday or a Sunday.\n\n`dayOfWk` gives the number of the day: 1 is Monday and 7 is Sunday. In X++ a date is written like `24\\12\\2026`.',
    starter: withMain('WeekendCheck', 'boolean isWeekend(date _day)', 'return false;', String.raw`info(WeekendCheck::isWeekend(26\12\2026) ? "Time to rest" : "Time to work");`),
    hints: ['Saturday has the number 6.', '`>=` means greater than or equal.'],
    solution: withMain('WeekendCheck', 'boolean isWeekend(date _day)', 'return dayOfWk(_day) >= 6;', String.raw`info(WeekendCheck::isWeekend(26\12\2026) ? "Time to rest" : "Time to work");`),
    checks: { calls: [[String.raw`WeekendCheck::isWeekend(25\12\2026)`, 'false'], [String.raw`WeekendCheck::isWeekend(26\12\2026)`, 'true'], [String.raw`WeekendCheck::isWeekend(27\12\2026)`, 'true'], [String.raw`WeekendCheck::isWeekend(28\12\2026)`, 'false']] },
  },
  // ---- loops
  {
    id: 'countdown', title: 'Count down', name: 'CountDown',
    task: 'Count from 5 down to 1, one line for each number, and then write `Go!`.\n\nUse a loop, so that a countdown from 1000 would not be longer to write.',
    starter: code`int number;

`,
    hints: ['`for (number = 1; number <= 5; number++)` counts up. What has to change?', '`int2Str(number)` turns a number into a text for `info`.'],
    solution: code`int number;

for (number = 5; number >= 1; number--)
{
    info(int2Str(number));
}
info("Go!");
`,
    checks: { output: ['5', '4', '3', '2', '1', 'Go!'], uses: [{ word: /\b(for|while)\b/i, title: 'The code has a loop' }] },
  },
  {
    id: 'sum', title: 'Add up the numbers', name: 'AddUp',
    task: 'Let `upTo` add all numbers from 1 to `_last`. For 4 that is 1 + 2 + 3 + 4, so it gives 10.',
    starter: withMain('AddUp', 'int upTo(int _last)', 'int sum;\n\nreturn sum;', 'info(int2Str(AddUp::upTo(4)));'),
    hints: ['Go through the numbers with a loop and add each one to `sum`.', '`sum += number;` is short for `sum = sum + number;`'],
    solution: withMain('AddUp', 'int upTo(int _last)', 'int sum;\nint number;\n\nfor (number = 1; number <= _last; number++)\n{\n    sum += number;\n}\nreturn sum;', 'info(int2Str(AddUp::upTo(4)));'),
    checks: { calls: [['AddUp::upTo(4)', '10'], ['AddUp::upTo(1)', '1'], ['AddUp::upTo(0)', '0'], ['AddUp::upTo(100)', '5050']] },
  },
  {
    id: 'fizz', title: 'Fizz and Buzz', name: 'FizzBuzz',
    task: 'Count from 1 to 15, one line for each number. But write `Fizz` instead of a number that 3 divides, `Buzz` instead of one that 5 divides, and `FizzBuzz` when both do.',
    starter: code`int number;

for (number = 1; number <= 15; number++)
{
    info(int2Str(number));
}
`,
    hints: ['3 divides a number when `number mod 3 == 0`.', 'Which case do you have to look at first, so that 15 does not become only Fizz?'],
    solution: code`int number;

for (number = 1; number <= 15; number++)
{
    if (number mod 15 == 0)
    {
        info("FizzBuzz");
    }
    else if (number mod 3 == 0)
    {
        info("Fizz");
    }
    else if (number mod 5 == 0)
    {
        info("Buzz");
    }
    else
    {
        info(int2Str(number));
    }
}
`,
    checks: { output: ['1', '2', 'Fizz', '4', 'Buzz', 'Fizz', '7', '8', 'Fizz', 'Buzz', '11', 'Fizz', '13', '14', 'FizzBuzz'], uses: [{ word: /\b(for|while)\b/i, title: 'The code has a loop' }] },
  },
  // ---- texts
  {
    id: 'reverse', title: 'Turn a text around', name: 'TurnAround',
    task: 'Let `turn` give the letters of a text in the opposite order. `forge` becomes `egrof`.\n\n`strLen` counts the letters, and `subStr(_text, 2, 1)` gives one letter from place 2. The first place is 1, not 0.',
    starter: withMain('TurnAround', 'str turn(str _text)', 'str result;\n\nreturn result;', 'info(TurnAround::turn("forge"));'),
    hints: ['Begin at the last letter and go down to 1.', 'In each round: `result += subStr(_text, place, 1);`'],
    solution: withMain('TurnAround', 'str turn(str _text)', 'str result;\nint place;\n\nfor (place = strLen(_text); place >= 1; place--)\n{\n    result += subStr(_text, place, 1);\n}\nreturn result;', 'info(TurnAround::turn("forge"));'),
    checks: { calls: [['TurnAround::turn("forge")', '"egrof"'], ['TurnAround::turn("X")', '"X"'], ['TurnAround::turn("")', '""'], ['TurnAround::turn("Ada Lovelace")', '"ecalevoL adA"']] },
  },
  {
    id: 'letters', title: 'Count a letter', name: 'CountLetter',
    task: 'Let `count` tell how often a letter is in a text. In `Mississippi` there are four times an s.\n\nX++ compares texts without looking at upper and lower case: `"A" == "a"` is `true`.',
    starter: withMain('CountLetter', 'int count(str _text, str _letter)', 'int found;\n\nreturn found;', 'info(int2Str(CountLetter::count("Mississippi", "s")));'),
    hints: ['Look at each letter with `subStr`, and count the ones that are the same.', '`strLen(_text)` is the last place.'],
    solution: withMain('CountLetter', 'int count(str _text, str _letter)', 'int found;\nint place;\n\nfor (place = 1; place <= strLen(_text); place++)\n{\n    if (subStr(_text, place, 1) == _letter)\n    {\n        found++;\n    }\n}\nreturn found;', 'info(int2Str(CountLetter::count("Mississippi", "s")));'),
    checks: { calls: [['CountLetter::count("Mississippi", "s")', '4'], ['CountLetter::count("Anna", "a")', '2'], ['CountLetter::count("forge", "x")', '0'], ['CountLetter::count("", "x")', '0']] },
  },
  // ---- containers and collections
  {
    id: 'container', title: 'Add up a container', name: 'ContainerSum',
    task: 'A container holds several values in one variable: `[3, 4, 5]`. Let `total` add them.\n\n`conLen` counts the values, and `conPeek(_values, 1)` reads the first one.',
    starter: withMain('ContainerSum', 'int total(container _values)', 'int sum;\n\nreturn sum;', 'info(int2Str(ContainerSum::total([3, 4, 5])));'),
    hints: ['Go through the places from 1 to `conLen(_values)`.', '`sum += conPeek(_values, place);`'],
    solution: withMain('ContainerSum', 'int total(container _values)', 'int sum;\nint place;\n\nfor (place = 1; place <= conLen(_values); place++)\n{\n    sum += conPeek(_values, place);\n}\nreturn sum;', 'info(int2Str(ContainerSum::total([3, 4, 5])));'),
    checks: { calls: [['ContainerSum::total([3, 4, 5])', '12'], ['ContainerSum::total([7])', '7'], ['ContainerSum::total(conNull())', '0'], ['ContainerSum::total([10, -10, 1])', '1']] },
  },
  {
    id: 'longest', title: 'The longest word', name: 'LongestWord',
    task: 'Let `find` give the longest word of a container. When two words are equally long, the first one wins.',
    starter: withMain('LongestWord', 'str find(container _words)', 'str longest;\n\nreturn longest;', 'info(LongestWord::find(["tea", "coffee", "milk"]));'),
    hints: ['Keep the longest word that you have seen so far.', 'Compare with `strLen(word) > strLen(longest)`. Why not `>=`?'],
    solution: withMain('LongestWord', 'str find(container _words)', 'str longest;\nstr word;\nint place;\n\nfor (place = 1; place <= conLen(_words); place++)\n{\n    word = conPeek(_words, place);\n    if (strLen(word) > strLen(longest))\n    {\n        longest = word;\n    }\n}\nreturn longest;', 'info(LongestWord::find(["tea", "coffee", "milk"]));'),
    checks: { calls: [['LongestWord::find(["tea", "coffee", "milk"])', '"coffee"'], ['LongestWord::find(["red", "sun"])', '"red"'], ['LongestWord::find(["a", "bb", "ccc"])', '"ccc"'], ['LongestWord::find(conNull())', '""']] },
  },
  {
    id: 'list', title: 'A list as a text', name: 'ListAsText',
    task: 'A `List` can grow, and an enumerator walks through it. Let `join` put the names of a list into one text, with a comma and a blank between them: `Mira, Jon, Ada`',
    starter: withMain('ListAsText', 'str join(List _names)', 'str result;\nListEnumerator names = _names.getEnumerator();\n\nwhile (names.moveNext())\n{\n    // names.current() is the name of this round.\n}\nreturn result;', 'List friends = new List(Types::String);\n        friends.addEnd("Mira");\n        friends.addEnd("Jon");\n        info(ListAsText::join(friends));'),
    hints: ['Only the first name has no comma in front. How can you see that you are at the first one?', 'As long as `result` is empty, you are at the first name: `if (result) { result += ", "; }`'],
    solution: withMain('ListAsText', 'str join(List _names)', 'str result;\nListEnumerator names = _names.getEnumerator();\n\nwhile (names.moveNext())\n{\n    if (result)\n    {\n        result += ", ";\n    }\n    result += names.current();\n}\nreturn result;', 'List friends = new List(Types::String);\n        friends.addEnd("Mira");\n        friends.addEnd("Jon");\n        info(ListAsText::join(friends));'),
    checks: {
      programs: [['three names', 'Mira, Jon, Ada'], ['one name', 'Mira'], ['an empty list', '']].map(([what, wanted]) => ({
        title: `It works with ${what}`,
        code: code`List names = new List(Types::String);
${wanted.split(', ').filter(Boolean).map((n) => `names.addEnd("${n}");`).join('\n')}
str given = ListAsText::join(names);
if (strCmp(given, "${wanted}") != 0) problem(strFmt("It should give \"${wanted}\", but it gave \"%1\".", given));`,
      })),
    },
  },
  {
    id: 'map', title: 'Count the words', name: 'CountWords',
    task: 'A `Map` finds a value by its key. Let `count` give a map with each word of a container and how often it is there.\n\n`exists` tells whether a key is there, `lookup` reads its value, and `insert` writes it.',
    starter: withMain('CountWords', 'Map count(container _words)', 'Map result = new Map(Types::String, Types::Integer);\n\nreturn result;', 'Map drinks = CountWords::count(["tea", "milk", "tea"]);\n        info(drinks.toString());'),
    hints: ['A word that is not there yet gets the number 1. What happens with the others?', '`result.insert(word, result.lookup(word) + 1);`'],
    solution: withMain('CountWords', 'Map count(container _words)', 'Map result = new Map(Types::String, Types::Integer);\nstr word;\nint place;\n\nfor (place = 1; place <= conLen(_words); place++)\n{\n    word = conPeek(_words, place);\n    if (result.exists(word))\n    {\n        result.insert(word, result.lookup(word) + 1);\n    }\n    else\n    {\n        result.insert(word, 1);\n    }\n}\nreturn result;', 'Map drinks = CountWords::count(["tea", "milk", "tea"]);\n        info(drinks.toString());'),
    checks: {
      programs: [
        { title: 'Each word is there once', code: 'Map m = CountWords::count(["tea", "milk", "tea"]);\nif (m.elements() != 2) problem(strFmt("The map has %1 words, but it should have 2.", m.elements()));' },
        { title: 'tea is there 3 times', code: 'Map m = CountWords::count(["tea", "milk", "tea", "tea"]);\nif (!m.exists("tea")) problem("The map does not know the word tea.");\nelse if (m.lookup("tea") != 3) problem(strFmt("It counted %1.", m.lookup("tea")));' },
      ],
    },
  },
  // ---- classes
  {
    id: 'counter', title: 'A class that counts', name: 'Counter',
    task: 'An object remembers things in the variables of its class. Give `Counter` a variable, so that `add` counts one more each time and `value` tells the number.\n\nTwo counters must not disturb each other.',
    starter: code`class Counter
{
    public void add()
    {
    }

    public int value()
    {
        return 0;
    }

    public static void main(Args _args)
    {
        Counter visitors = new Counter();

        visitors.add();
        visitors.add();
        info(int2Str(visitors.value()));
    }
}
`,
    hints: ['The variable stands in the class, above the methods, not inside of one.', 'Without `static`, each object has a variable of its own.'],
    solution: code`class Counter
{
    private int number;

    public void add()
    {
        number++;
    }

    public int value()
    {
        return number;
    }

    public static void main(Args _args)
    {
        Counter visitors = new Counter();

        visitors.add();
        visitors.add();
        info(int2Str(visitors.value()));
    }
}
`,
    checks: {
      programs: [
        { title: 'A new counter begins with 0', code: 'Counter c = new Counter();\nif (c.value() != 0) problem(strFmt("It begins with %1.", c.value()));' },
        { title: 'After three times add it says 3', code: 'Counter c = new Counter();\nc.add();\nc.add();\nc.add();\nif (c.value() != 3) problem(strFmt("It says %1.", c.value()));' },
        { title: 'Two counters count on their own', code: 'Counter a = new Counter();\nCounter b = new Counter();\na.add();\nb.add();\nb.add();\nif (a.value() != 1 || b.value() != 2) problem(strFmt("The first one should say 1 and the second one 2, but they say %1 and %2.", a.value(), b.value()));' },
      ],
    },
  },
  {
    id: 'parm', title: 'A parm method', name: 'Guest',
    task: 'In X++ one method often reads and writes a variable. It is called a parm method, and you find it all over F&O.\n\n`guest.parmName("Mira")` stores the name, and `guest.parmName()` without a value only gives it back. Write `parmName`.',
    starter: code`class Guest
{
    private str name;

    public str parmName(str _name)
    {
        return "";
    }

    public static void main(Args _args)
    {
        Guest guest = new Guest();

        guest.parmName("Mira");
        info(guest.parmName("Mira"));
    }
}
`,
    hints: ['A parameter can have a value for the case that nobody gives one: `str _name = name`', 'So without a value, `_name` already holds the old name. Then `name = _name;` changes nothing.'],
    solution: code`class Guest
{
    private str name;

    public str parmName(str _name = name)
    {
        name = _name;
        return name;
    }

    public static void main(Args _args)
    {
        Guest guest = new Guest();

        guest.parmName("Mira");
        info(guest.parmName());
    }
}
`,
    checks: {
      programs: [
        { title: 'It keeps a name', code: 'Guest g = new Guest();\ng.parmName("Mira");\nif (g.parmName() != "Mira") problem(strFmt("After parmName(\\"Mira\\"), parmName() gives \\"%1\\".", g.parmName()));' },
        { title: 'Reading does not change it', code: 'Guest g = new Guest();\ng.parmName("Jon");\ng.parmName();\nif (g.parmName() != "Jon") problem("The name is gone after parmName() without a value.");' },
        { title: 'It gives the new name back', code: 'Guest g = new Guest();\nif (g.parmName("Ada") != "Ada") problem(strFmt("parmName(\\"Ada\\") gives \\"%1\\".", g.parmName("Ada")));' },
      ],
    },
  },
  {
    id: 'piggy', title: 'A piggy bank that says no', name: 'PiggyBank',
    task: 'Nobody can take more out of the bank than there is. Let `take` end with an error in that case: `throw error("...")` with a text of your own.\n\nThe amount in the bank must then stay as it was.',
    starter: code`class PiggyBank
{
    private int amount;

    public void put(int _coins)
    {
        amount += _coins;
    }

    public void take(int _coins)
    {
        amount -= _coins;
    }

    public int inside()
    {
        return amount;
    }

    public static void main(Args _args)
    {
        PiggyBank bank = new PiggyBank();

        bank.put(10);
        bank.take(4);
        info(strFmt("%1 coins are left", bank.inside()));
    }
}
`,
    hints: ['Look at the amount before you change it.', '`throw` leaves the method at once, so the lines below it do not run.'],
    solution: code`class PiggyBank
{
    private int amount;

    public void put(int _coins)
    {
        amount += _coins;
    }

    public void take(int _coins)
    {
        if (_coins > amount)
        {
            throw error(strFmt("There are only %1 coins.", amount));
        }
        amount -= _coins;
    }

    public int inside()
    {
        return amount;
    }

    public static void main(Args _args)
    {
        PiggyBank bank = new PiggyBank();

        bank.put(10);
        bank.take(4);
        info(strFmt("%1 coins are left", bank.inside()));
    }
}
`,
    checks: {
      programs: [
        { title: 'It gives the coins that are there', code: 'PiggyBank b = new PiggyBank();\nb.put(10);\nb.take(4);\nb.take(6);\nif (b.inside() != 0) problem(strFmt("After 10 in and 4 and 6 out, %1 are left.", b.inside()));' },
        {
          title: 'It refuses more than there is',
          code: 'PiggyBank b = new PiggyBank();\nboolean refused;\nb.put(5);\ntry\n{\n    b.take(6);\n}\ncatch (Exception::Error)\n{\n    refused = true;\n}\nif (!refused) problem("With 5 coins inside, take(6) did not end with an error.");\nelse if (b.inside() != 5) problem(strFmt("After the refusal there are %1 coins, not 5.", b.inside()));',
        },
      ],
    },
  },
  {
    id: 'dog', title: 'Another animal', name: 'Dog',
    task: 'The class `Animal` is there already, and it leaves one question open: which sound? A class that extends it has to answer.\n\nWrite `Dog`, so that its method `speak` gives `It says Woof`.',
    given: {
      name: 'Animal',
      text: code`abstract class Animal
{
    abstract public str sound()
    {
    }

    public str speak()
    {
        return "It says " + this.sound();
    }
}
`,
    },
    starter: code`class Dog
{

    public static void main(Args _args)
    {
        // Take the // away when your class is ready.
        // Animal pet = new Dog();
        // info(pet.speak());
    }
}
`,
    hints: ['`class Dog extends Animal` gives Dog all methods of Animal.', 'Then write the missing method: `public str sound()`. You do not have to write `speak` again.'],
    solution: code`class Dog extends Animal
{
    public str sound()
    {
        return "Woof";
    }

    public static void main(Args _args)
    {
        Animal pet = new Dog();
        info(pet.speak());
    }
}
`,
    checks: {
      programs: [{ title: 'speak gives It says Woof', code: 'Animal a = new Dog();\nif (strCmp(a.speak(), "It says Woof") != 0) problem(strFmt("It gave \\"%1\\".", a.speak()));' }],
      uses: [{ word: /\bextends\s+Animal\b/i, title: 'Dog extends Animal' }],
    },
  },
  // ---- tables
  {
    id: 'select', title: 'Customers of a group', name: 'CustomersOfGroup',
    task: 'The table `CustTable` holds the customers. Write the `AccountNum` of each customer whose `CustGroup` is `30`, one line for each.\n\nThe tab Data shows the rows of the tables.',
    starter: code`CustTable customer;

while select customer
{
    info(customer.AccountNum);
}
`,
    hints: ['A `where` behind the name of the variable chooses the rows.', '`while select customer where customer.CustGroup == "30"`'],
    solution: code`CustTable customer;

while select customer
    where customer.CustGroup == "30"
{
    info(customer.AccountNum);
}
`,
    checks: { output: ['C0006', 'C0007'], uses: [{ word: /\bwhere\b/i, title: 'A where chooses the rows' }] },
  },
  {
    id: 'count-rows', title: 'Count the customers', name: 'CountCustomers',
    task: 'Let `inGroup` tell how many customers a group has. The database can count much faster than a loop: `select count(RecId) from customer` puts the number into `customer.RecId`.',
    starter: withMain('CountCustomers', 'int64 inGroup(CustGroupId _group)', 'CustTable customer;\n\nreturn 0;', 'info(int642Str(CountCustomers::inGroup("10")));'),
    hints: ['The `where` comes at the end of the `select`.', 'After the `select`: `return customer.RecId;`'],
    solution: withMain('CountCustomers', 'int64 inGroup(CustGroupId _group)', 'CustTable customer;\n\nselect count(RecId) from customer\n    where customer.CustGroup == _group;\n\nreturn customer.RecId;', 'info(int642Str(CountCustomers::inGroup("10")));'),
    checks: { calls: [['CountCustomers::inGroup("10")', '4'], ['CountCustomers::inGroup("20")', '3'], ['CountCustomers::inGroup("40")', '0']], uses: [{ word: /\bcount\s*\(/i, title: 'The database counts, with count' }] },
  },
  {
    id: 'order-value', title: 'The value of an order', name: 'OrderValue',
    task: 'An order in `SalesTable` has lines in `SalesLine`. Let `total` add the `LineAmount` of all lines of an order.\n\n`SO-1001` has two lines with 840 and 91, so it gives 931.',
    starter: withMain('OrderValue', 'real total(SalesId _order)', 'SalesLine line;\n\nreturn 0;', 'info(strFmt("%1", OrderValue::total("SO-1001")));'),
    hints: ['`sum` works like `count`, but it takes the field that you want to add.', '`select sum(LineAmount) from line where line.SalesId == _order;`'],
    solution: withMain('OrderValue', 'real total(SalesId _order)', 'SalesLine line;\n\nselect sum(LineAmount) from line\n    where line.SalesId == _order;\n\nreturn line.LineAmount;', 'info(strFmt("%1", OrderValue::total("SO-1001")));'),
    checks: { calls: [['OrderValue::total("SO-1001")', '931.00'], ['OrderValue::total("SO-1005")', '500.00'], ['OrderValue::total("SO-9999")', '0.00']] },
  },
  {
    id: 'join', title: 'Orders with a name', name: 'OrdersWithName',
    task: 'Write a line for each order of 2026 that is still open, which means that its `SalesStatus` is `SalesStatus::Backorder`. Each line has the number of the order and the currency of the customer, sorted by the order: `SO-1004 USD`\n\nThe order knows only the account, in `CustAccount`. The `Currency` stands in `CustTable`, so join the two tables.',
    starter: code`SalesTable order;
CustTable  customer;

while select order
    order by order.SalesId
{
    info(order.SalesId);
}
`,
    hints: ['A `join` comes after the `where` of the first table, and has a `where` of its own.', '`join customer where customer.AccountNum == order.CustAccount`'],
    solution: code`SalesTable order;
CustTable  customer;

while select order
    order by order.SalesId
    where order.SalesStatus == SalesStatus::Backorder
    join customer
        where customer.AccountNum == order.CustAccount
{
    info(strFmt("%1 %2", order.SalesId, customer.Currency));
}
`,
    checks: { output: ['SO-1004 USD', 'SO-1005 EUR', 'SO-1006 EUR', 'SO-1008 EUR'], uses: [{ word: /\bjoin\b/i, title: 'The code joins the tables' }] },
  },
  {
    id: 'insert', title: 'A new customer group', name: 'NewGroup',
    task: 'Let `create` add a row to `CustGroup` with an id and a name.\n\nChanges of tables belong into a transaction: `ttsbegin;` opens it, and `ttscommit;` keeps what has changed.',
    starter: withMain('NewGroup', 'void create(CustGroupId _id, Name _name)', 'CustGroup custGroup;\n', 'NewGroup::create("50", "Schools");\n        info(CustGroup::find("50").Name);'),
    hints: ['Fill the fields first: `custGroup.CustGroup = _id;`', 'Then `custGroup.insert();` writes the row. It belongs between `ttsbegin` and `ttscommit`.'],
    solution: withMain('NewGroup', 'void create(CustGroupId _id, Name _name)', 'CustGroup custGroup;\n\nttsbegin;\ncustGroup.CustGroup = _id;\ncustGroup.Name = _name;\ncustGroup.insert();\nttscommit;', 'NewGroup::create("50", "Schools");\n        info(CustGroup::find("50").Name);'),
    checks: {
      programs: [
        { title: 'The new row is there', code: 'CustGroup g;\nNewGroup::create("50", "Schools");\nselect firstonly g where g.CustGroup == "50";\nif (!g) problem("There is no row with the id 50.");\nelse if (g.Name != "Schools") problem(strFmt("Its name is \\"%1\\".", g.Name));' },
        { title: 'The other rows are still there', code: 'CustGroup g;\nNewGroup::create("60", "Clubs");\nselect count(RecId) from g;\nif (g.RecId != 5) problem(strFmt("There are %1 groups now, but it should be 5.", g.RecId));' },
        { title: 'The transaction is closed', code: 'NewGroup::create("70", "Clubs");\nif (appl.ttsLevel() != 0) problem("A ttsbegin has no ttscommit.");' },
      ],
      uses: [{ word: /\bttsbegin\b[\s\S]*\bttscommit\b/i, title: 'A transaction is around it' }],
    },
  },
  {
    id: 'update', title: 'More credit', name: 'MoreCredit',
    task: 'Let `raise` add an amount to the `CreditMax` of every customer in a group. The others stay as they are.\n\nA row that you want to change needs `forupdate` in the `select`, and `update()` writes it.',
    starter: withMain('MoreCredit', 'void raise(CustGroupId _group, AmountMST _more)', 'CustTable customer;\n', 'MoreCredit::raise("30", 100);\n        info(strFmt("%1", CustTable::find("C0006").CreditMax));'),
    hints: ['`while select forupdate customer where ...` goes through the rows, between `ttsbegin` and `ttscommit`.', 'In the loop: `customer.CreditMax += _more;` and then `customer.update();`', 'It also works in one statement: `update_recordset customer setting CreditMax = customer.CreditMax + _more where ...`'],
    solution: withMain('MoreCredit', 'void raise(CustGroupId _group, AmountMST _more)', 'CustTable customer;\n\nttsbegin;\nwhile select forupdate customer\n    where customer.CustGroup == _group\n{\n    customer.CreditMax += _more;\n    customer.update();\n}\nttscommit;', 'MoreCredit::raise("30", 100);\n        info(strFmt("%1", CustTable::find("C0006").CreditMax));'),
    checks: {
      programs: [
        { title: 'Both customers of group 30 have 100 more', code: 'MoreCredit::raise("30", 100);\nif (CustTable::find("C0006").CreditMax != 900) problem(strFmt("C0006 had 800 and now has %1.", CustTable::find("C0006").CreditMax));\nelse if (CustTable::find("C0007").CreditMax != 9600) problem(strFmt("C0007 had 9500 and now has %1.", CustTable::find("C0007").CreditMax));' },
        { title: 'The other customers stay as they are', code: 'MoreCredit::raise("30", 100);\nif (CustTable::find("C0001").CreditMax != 5000) problem(strFmt("C0001 had 5000 and now has %1.", CustTable::find("C0001").CreditMax));' },
      ],
    },
  },
];
