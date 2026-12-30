// SysExtensionAppClassFactory finds the class below a base class whose attribute fits. This file writes X++ code that lists the attributes of all classes.
// What is known: https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/extensibility/register-subclass-factory-methods,
// and public code that uses it (sminozhenko/OneMoreActionQueueFramework, arganollc/aotbrowser, NathanClouseAX/AAXWarehouseTools): the attribute
// implements SysExtensionIAttribute, and without a class that fits the result is null.

import type { Attribute } from '../ast.ts';
import type { FileUnit } from '../checker.ts';
import { systemAttribute } from '../classes.ts';
import type { DiagnosticBag, SourceFile } from '../source.ts';

const FACTORY = 'SysExtensionAppClassFactory';
export const EXTENSION_FILE = 'system:extensions';

export const EXTENSION_SOURCES: Record<string, string> = {
  SysExtensionIAttribute: `public interface SysExtensionIAttribute
{
    /** A text that is different for each value of the attribute. */
    public str parmCacheKey()
    {
    }

    /** With true, the factory gives the same object each time. */
    public boolean useSingleton()
    {
    }
}
`,
  [FACTORY]: `public class ${FACTORY}
{
    static Map playgroundKept = new Map(Types::String, Types::Class);

    /** Makes an object of the class below _baseClassName that has this attribute with these values, or gives null. */
    public static Object getClassFromSysAttribute(ClassName _baseClassName, SysExtensionIAttribute _attribute)
    {
        SysAttribute wanted = _attribute as SysAttribute;
        ClassId base = className2Id(_baseClassName);
        ClassId found;
        List list = new List(Types::Class);
        ListEnumerator all;
        str key;
        Object result;

        if (!base || !wanted)
        {
            PlaygroundTools::refuse('SysExtensionAppClassFactory without a class of the project or without an attribute');
        }
        PlaygroundExtensions::fill(list, wanted);
        all = list.getEnumerator();
        while (all.moveNext())
        {
            PlaygroundExtension one = all.current();
            boolean sameKey;

            if (!SysDictClass::isEqualOrSuperclass(one.playgroundClass, base))
            {
                continue;
            }
            sameKey = strCmp((one.playgroundAttribute as SysExtensionIAttribute).parmCacheKey(), _attribute.parmCacheKey()) == 0;
            if (sameKey != PlaygroundTools::sameValues(one.playgroundAttribute, wanted))
            {
                PlaygroundTools::refuse(strFmt('SysExtensionAppClassFactory with an attribute %1 whose parmCacheKey does not fit to its values', classId2Name(classIdGet(wanted))));
            }
            if (!sameKey)
            {
                continue;
            }
            if (found || one.playgroundClass == base)
            {
                PlaygroundTools::refuse(strFmt('SysExtensionAppClassFactory when %1', found ? strFmt('%1 and %2 have the same attribute', classId2Name(found), classId2Name(one.playgroundClass)) : 'the base class itself has the attribute'));
            }
            found = one.playgroundClass;
        }
        if (!found)
        {
            return null;
        }
        key = strFmt('%1|%2', base, _attribute.parmCacheKey());
        if (_attribute.useSingleton() && playgroundKept.exists(key))
        {
            return playgroundKept.lookup(key);
        }
        result = new DictClass(found).makeObject();
        if (_attribute.useSingleton())
        {
            playgroundKept.insert(key, result);
        }
        return result;
    }
}
`,
  PlaygroundExtension: `public class PlaygroundExtension
{
    public ClassId playgroundClass;
    public SysAttribute playgroundAttribute;

    public void new(ClassId _class, SysAttribute _attribute)
    {
        playgroundClass = _class;
        playgroundAttribute = _attribute;
    }
}
`,
};

/** The class PlaygroundExtensions, for a project that uses the factory. */
export function writeExtensions(units: FileUnit[]): { file: SourceFile; report(bag: DiagnosticBag): void } | undefined {
  if (!units.some((u) => new RegExp(`\\b${FACTORY}\\b`, 'i').test(u.bag.file.text))) return undefined;
  const classes = new Map(units.flatMap((u) => u.ast.classes.map((c): [string, string] => [c.name.toLowerCase(), c.name])));
  const list: { attribute: Attribute; bag: DiagnosticBag; line: string }[] = [];
  for (const { ast, bag, table } of units) {
    for (const cls of table ? [] : ast.classes) {
      for (const attribute of cls.attributes) {
        if (systemAttribute(attribute.name)) continue;
        const name = classes.get(attribute.name.toLowerCase()) ?? classes.get(`${attribute.name}attribute`.toLowerCase());
        if (!name) continue;
        const values = attribute.args.map((a) => bag.file.text.slice(a.start, a.end)).join(', ');
        list.push({
          attribute, bag,
          line: `        if (classIdGet(_wanted) == classNum(${name}))\n        {\n            _list.addEnd(new PlaygroundExtension(classNum(${cls.name}), new ${name}(${values})));\n        }\n`,
        });
      }
    }
  }
  return {
    file: {
      id: EXTENSION_FILE, name: 'extensions',
      text: `public class PlaygroundExtensions\n{\n    /** Puts all classes with an attribute like this one into the list. */\n    public static void fill(List _list, SysAttribute _wanted)\n    {\n${list.map((l) => l.line).join('')}    }\n}\n`,
    },
    report: (bag) => {
      for (const { message } of bag.items.slice(0, 1)) for (const l of list) l.bag.add('unsupported', `${FACTORY} cannot read this attribute: ${message}`, l.attribute.start, l.attribute.end);
    },
  };
}
