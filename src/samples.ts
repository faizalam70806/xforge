// The first project a new visitor finds. A test runs each file.

import { writeEnumFile } from './engine/enums.ts';
import { writeFormFile } from './engine/forms.ts';
import { writeTableFile } from './engine/tables.ts';
import { isClassName, type ItemKind } from './store/workspace.ts';

export interface Sample {
  name: string;
  /** Without a kind it is a class file. */
  kind?: 'enum';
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
  {
    name: 'TrafficLight',
    kind: 'enum',
    text: writeEnumFile({
      extensible: false,
      elements: [
        { name: 'Red', label: 'Red', value: 0 },
        { name: 'Amber', label: 'Amber', value: 1 },
        { name: 'Green', label: 'Green', value: 2 },
      ],
    }),
  },
  {
    name: 'Crossing',
    text: `/// Uses the enum TrafficLight. Open it in the file list to see its values.
class Crossing
{
    private TrafficLight light;

    public static void main(Args _args)
    {
        Crossing crossing = new Crossing();

        crossing.tryToGo();
        crossing.change();
        crossing.tryToGo();
        crossing.change();
        crossing.tryToGo();
    }

    public void change()
    {
        switch (light)
        {
            case TrafficLight::Red:
                light = TrafficLight::Green;
                break;
            case TrafficLight::Green:
                light = TrafficLight::Amber;
                break;
            default:
                light = TrafficLight::Red;
                break;
        }
    }

    public void tryToGo()
    {
        try
        {
            if (light != TrafficLight::Green)
            {
                throw error(strFmt("Stop, the light is %1.", light));
            }

            info("Go!");
        }
        catch (Exception::Error)
        {
            info("Waiting for green");
        }
    }
}
`,
  },
];

/** What a new file starts with. */
export function newFileText(kind: ItemKind, name: string): string {
  if (kind === 'enum') return writeEnumFile({ extensible: false, elements: [{ name: 'None', label: '', value: 0 }] });
  if (kind === 'table') {
    const key = `${name}Id`;
    return writeTableFile(`public class ${name} extends common\n{\n}\n`, {
      label: '', type: 'Regular', company: true, created: false, modified: false,
      fields: [{ name: key, type: 'str 20', label: '', mandatory: true }, { name: 'Description', type: 'Description', label: '', mandatory: false }],
      indexes: [{ name: 'IdIdx', fields: [key], unique: true }],
    });
  }
  if (kind === 'form') return newFormText(name);
  if (kind === 'label') return 'Hello=Hello\n';
  if (kind === 'text') return '';
  if (kind === 'sql') return NEW_SCRIPT;
  return isClassName(name) ? newClassText(name) : NEW_STATEMENTS;
}

export const newViewText = (name: string): string => writeTableFile(`public class ${name} extends common\n{\n}\n`, {
  label: '', type: 'Regular', company: false, created: false, modified: false, indexes: [],
  fields: ['CustTable.AccountNum', 'CustTable.CustGroup', 'CustGroup.Name'].map((from) => ({ name: from === 'CustGroup.Name' ? 'GroupName' : from.split('.')[1], type: '', label: '', mandatory: false, from })),
  view: { sources: [{ table: 'CustTable', name: '', on: '' }, { table: 'CustGroup', name: '', on: 'CustGroup.CustGroup == CustTable.CustGroup' }], ranges: [] },
});

/** A new form shows a practice table, so Run opens something at once. */
const newFormText = (name: string): string => writeFormFile(`[Form]
public class ${name} extends FormRun
{
    [Control("Button")]
    class HelloButton
    {
        public void clicked()
        {
            super();
            info("Hello from ${name}");
        }
    }
}
`, {
  caption: name, table: 'CustGroup', edit: true, create: true, delete: true, buttons: [{ name: 'HelloButton', text: 'Say hello' }],
  fields: [{ name: 'CustGroup', label: '', edit: false }, { name: 'Name', label: '', edit: true }, { name: 'PaymTermId', label: '', edit: true }],
});

function newClassText(name: string): string {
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
const NEW_STATEMENTS = 'info("Hello");\n';

const NEW_SCRIPT = `SELECT TOP (10) AccountNum, CreditMax
FROM CustTable
ORDER BY AccountNum;
`;
