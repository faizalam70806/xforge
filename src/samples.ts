// The first project a new visitor finds. A test runs each file.

export interface Sample {
  name: string;
  text: string;
}

export const FIRST_PROJECT = 'My first project';

export const SAMPLES: Sample[] = [
  {
    name: 'HelloWorld',
    text: `// Press Run, F5 or Ctrl+Enter. The result appears in the Infolog below.

str  city  = "Berlin";
int  boxes = 12;
real price = 4.75;

info("Hello, X++!");
info(strFmt("%1 boxes go to %2.", boxes, city));
info(strFmt("They cost %1 in total.", boxes * price));
`,
  },
  {
    name: 'Countdown',
    text: `/// A class runs from its method main.
class Countdown
{
    public static void main(Args _args)
    {
        int seconds;

        for (seconds = 5; seconds > 0; seconds--)
        {
            info(Countdown::sentence(seconds));
        }

        warning("Lift-off!");
    }

    private static str sentence(int _seconds)
    {
        if (_seconds == 1)
        {
            return "1 second left";
        }

        return strFmt("%1 seconds left", _seconds);
    }
}
`,
  },
  {
    name: 'PrimeNumbers',
    text: `// Which numbers up to 50 can only be divided by 1 and by themselves?

int number;
int divisor;
int found;
str list;

for (number = 2; number <= 50; number++)
{
    boolean isPrime = true;

    for (divisor = 2; divisor * divisor <= number; divisor++)
    {
        if (number mod divisor == 0)
        {
            isPrime = false;
            break;
        }
    }

    if (isPrime)
    {
        found++;
        list += strFmt(" %1", number);
    }
}

info(strFmt("%1 prime numbers:%2", found, list));
`,
  },
];

/** The code of a new class file. */
export function newClassText(name: string): string {
  return `class ${name}
{
    public static void main(Args _args)
    {
        info("Hello from ${name}");
    }
}
`;
}

/** A file whose name cannot be the name of a class holds statements. */
export const NEW_STATEMENTS = 'info("Hello");\n';
