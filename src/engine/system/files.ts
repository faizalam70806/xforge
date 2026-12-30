// Classes of the system that are written in X++. All of this code was written for the playground: only the names of the classes
// and methods come from Dynamics 365. A file takes part when the project, or another one of these files, names its class.

import type { SourceFile } from '../source.ts';
import { EXTENSION_SOURCES } from './extensions.ts';
import { FORM_SOURCES } from './forms.ts';
import { JSON_SOURCES } from './json.ts';
import { NUMBER_SOURCES } from './numbers.ts';
import { SYSDA_SOURCES } from './sysda.ts';

const SOURCES: Record<string, string> = {
  // The report itself does not exist here. A program can fill the tables of the class and read them, as a test of such a class does.
  SRSReportDataProviderBase: `public abstract class SRSReportDataProviderBase
{
    Object playgroundContract;
    Query playgroundQuery;

    /** Fills the tables of the report. */
    public void processReport()
    {
    }

    /** Gives the contract with the parameters of the report, or sets it. */
    public Object parmDataContract(Object _dataContract = playgroundContract)
    {
        playgroundContract = _dataContract;
        return playgroundContract;
    }

    public Query parmQuery(Query _query = playgroundQuery)
    {
        playgroundQuery = _query;
        return playgroundQuery;
    }
}
`,
  RunBase: `public abstract class RunBase
{
    DialogRunbase playgroundDialog;

    protected void new()
    {
    }

    public abstract container pack()
    {
    }

    public abstract boolean unpack(container _packedClass)
    {
    }

    /** The number that stands first in the container of pack. */
    public static int getVersion(container _packed)
    {
        return conLen(_packed) ? any2Int(conPeek(_packed, 1)) : 0;
    }

    public str caption()
    {
        return PlaygroundTools::description(classIdGet(this));
    }

    protected Object dialog()
    {
        playgroundDialog = new DialogRunbase(this.caption(), this);
        return playgroundDialog;
    }

    protected void dialogPostRun(DialogRunbase _dialog)
    {
    }

    public boolean getFromDialog()
    {
        return true;
    }

    public boolean validate(Object _calledFrom = null)
    {
        return true;
    }

    public void initParmDefault()
    {
    }

    /** The playground does not remember the values of the last run, so each run is like the first one. */
    public void getLast()
    {
        this.initParmDefault();
    }

    public void saveLast()
    {
    }

    public boolean prompt()
    {
        this.getLast();
        DialogRunbase window = this.dialog();
        while (true)
        {
            window.run();
            if (!window.closedOk())
            {
                return false;
            }
            if (this.getFromDialog() && this.validate())
            {
                this.saveLast();
                return true;
            }
        }
        return false;
    }

    public void run()
    {
    }

    public void runOperation()
    {
        this.run();
    }

    public boolean canGoBatch()
    {
        return false;
    }

    public boolean inBatch()
    {
        return false;
    }

    public boolean isInBatch()
    {
        return false;
    }

    public QueryRun queryRun()
    {
        return null;
    }

    public boolean showQueryValues()
    {
        return false;
    }
}
`,
  RunBaseBatch: `public abstract class RunBaseBatch extends RunBase
{
    protected void new()
    {
        super();
    }

    public boolean canGoBatch()
    {
        return true;
    }

    protected boolean canGoBatchJournal()
    {
        return false;
    }

    public boolean runsImpersonated()
    {
        return false;
    }
}
`,
  SysOperationServiceBase: `public class SysOperationServiceBase
{
    protected boolean isExecutingInBatch()
    {
        return false;
    }
}
`,
  SysOperationValidatable: `public interface SysOperationValidatable
{
    public boolean validate()
    {
    }
}
`,
  SysOperationInitializable: `public interface SysOperationInitializable
{
    public void initialize()
    {
    }
}
`,
  SysOperationController: `public abstract class SysOperationController
{
}
`,
  SysOperationServiceController: `public class SysOperationServiceController extends SysOperationController
{
    str className;
    str methodName;
    str caption;
    boolean showDialog = true;
    SysOperationExecutionMode executionMode;
    Args args;
    Map contracts = new Map(Types::String, Types::Class);

    public void new(str _className = '', str _methodName = '', SysOperationExecutionMode _executionMode = SysOperationExecutionMode::Synchronous)
    {
        className = _className;
        methodName = _methodName;
        executionMode = _executionMode;
    }

    public str parmClassName(str _className = className)
    {
        className = _className;
        return className;
    }

    public str parmMethodName(str _methodName = methodName)
    {
        methodName = _methodName;
        return methodName;
    }

    public str parmDialogCaption(str _caption = caption)
    {
        caption = _caption;
        return caption;
    }

    public boolean parmShowDialog(boolean _showDialog = showDialog)
    {
        showDialog = _showDialog;
        return showDialog;
    }

    public SysOperationExecutionMode parmExecutionMode(SysOperationExecutionMode _executionMode = executionMode)
    {
        executionMode = _executionMode;
        return executionMode;
    }

    public Args parmArgs(Args _args = args)
    {
        args = _args;
        return args;
    }

    /** Args.parm() names the class and the method: MyService.run */
    public void initializeFromArgs(Args _args)
    {
        args = _args;
        if (_args && _args.parm())
        {
            int at = strScan(_args.parm(), '.', 1, strLen(_args.parm()));
            if (!at)
            {
                throw error('The parameter must be the name of a class and a method, such as MyService.run.');
            }
            className = subStr(_args.parm(), 1, at - 1);
            methodName = subStr(_args.parm(), at + 1, strLen(_args.parm()));
        }
    }

    protected str defaultCaption()
    {
        return className;
    }

    /** The contract of a parameter of the method. Without a name it is the first one. */
    public Object getDataContractObject(str _parameterName = '')
    {
        container parameters = PlaygroundTools::parameters(className, methodName);
        int i;
        for (i = 1; i <= conLen(parameters); i++)
        {
            container parameter = conPeek(parameters, i);
            str name = conPeek(parameter, 1);
            if (_parameterName == '' || _parameterName == name)
            {
                if (!contracts.exists(name))
                {
                    Object made = new DictClass(className2Id(conPeek(parameter, 2))).makeObject();
                    if (made is SysOperationInitializable)
                    {
                        SysOperationInitializable starts = made as SysOperationInitializable;
                        starts.initialize();
                    }
                    contracts.insert(name, made);
                }
                return contracts.lookup(name);
            }
        }
        return null;
    }

    public boolean prompt()
    {
        container parameters = PlaygroundTools::parameters(className, methodName);
        Dialog window = new Dialog(caption ? caption : this.defaultCaption());
        List fields = new List(Types::Class);
        List owners = new List(Types::Class);
        List members = new List(Types::String);
        int i, j;
        for (i = 1; i <= conLen(parameters); i++)
        {
            Object contract = this.getDataContractObject(conPeek(conPeek(parameters, i), 1));
            container list = PlaygroundTools::members(classIdGet(contract));
            for (j = 1; j <= conLen(list); j++)
            {
                container member = conPeek(list, j);
                DialogField field = window.addField(conPeek(member, 2), conPeek(member, 3), conPeek(member, 4));
                field.value(new DictClass(classIdGet(contract)).callObject(conPeek(member, 1), contract));
                fields.addEnd(field);
                owners.addEnd(contract);
                members.addEnd(conPeek(member, 1));
            }
        }
        while (true)
        {
            window.run();
            if (!window.closedOk())
            {
                return false;
            }
            ListEnumerator field = fields.getEnumerator();
            ListEnumerator owner = owners.getEnumerator();
            ListEnumerator name = members.getEnumerator();
            while (field.moveNext() && owner.moveNext() && name.moveNext())
            {
                DialogField answer = field.current();
                Object contract = owner.current();
                new DictClass(classIdGet(contract)).callObject(name.current(), contract, answer.value());
            }
            if (this.validate())
            {
                return true;
            }
        }
        return false;
    }

    protected boolean validate()
    {
        boolean ok = true;
        container parameters = PlaygroundTools::parameters(className, methodName);
        int i;
        for (i = 1; i <= conLen(parameters); i++)
        {
            Object contract = this.getDataContractObject(conPeek(conPeek(parameters, i), 1));
            if (contract is SysOperationValidatable)
            {
                SysOperationValidatable check = contract as SysOperationValidatable;
                ok = check.validate() && ok;
            }
        }
        return ok;
    }

    public void run()
    {
        container parameters = PlaygroundTools::parameters(className, methodName);
        DictClass type = new DictClass(className2Id(className));
        Object service = type.makeObject();
        switch (conLen(parameters))
        {
            case 0:
                type.callObject(methodName, service);
                break;
            case 1:
                type.callObject(methodName, service, this.contractAt(parameters, 1));
                break;
            case 2:
                type.callObject(methodName, service, this.contractAt(parameters, 1), this.contractAt(parameters, 2));
                break;
            case 3:
                type.callObject(methodName, service, this.contractAt(parameters, 1), this.contractAt(parameters, 2), this.contractAt(parameters, 3));
                break;
            default:
                throw error('A service method with more than three contracts does not work here.');
        }
    }

    private Object contractAt(container _parameters, int _at)
    {
        return this.getDataContractObject(conPeek(conPeek(_parameters, _at), 1));
    }

    public SysOperationStartResult startOperation()
    {
        if (showDialog)
        {
            if (!this.prompt())
            {
                return SysOperationStartResult::Canceled;
            }
        }
        else if (!this.validate())
        {
            return SysOperationStartResult::ValidationFailed;
        }
        this.run();
        return SysOperationStartResult::Started;
    }
}
`,
  SysInfologEnumerator: `public class SysInfologEnumerator
{
    container messages;
    int at;

    protected void new(container _infologData)
    {
        messages = _infologData;
        this.reset();
    }

    public static SysInfologEnumerator newData(container _infologData)
    {
        return new SysInfologEnumerator(_infologData);
    }

    public void reset()
    {
        // The first element is no message.
        at = 1;
    }

    public boolean moveNext()
    {
        if (at < conLen(messages))
        {
            at++;
            return true;
        }
        return false;
    }

    public str currentMessage()
    {
        return conPeek(conPeek(messages, at), 2);
    }

    public Exception currentException()
    {
        return conPeek(conPeek(messages, at), 1);
    }
}
`,
  SysInfologMessageStruct: `public class SysInfologMessageStruct
{
    container parts;

    public void new(str _message)
    {
        parts = PlaygroundTools::split(_message, '\\t');
    }

    public static SysInfologMessageStruct construct(str _message)
    {
        return new SysInfologMessageStruct(_message);
    }

    public int prefixDepth()
    {
        return conLen(parts) - 1;
    }

    public str preFixTextElement(int _element)
    {
        return conPeek(parts, _element);
    }

    public str message()
    {
        return conPeek(parts, conLen(parts));
    }
}
`,
  XppPrePostArgs: `public class XppPrePostArgs
{
    Map values = new Map(Types::String, Types::AnyType);
    container names;
    Object owner;
    Common record;
    anytype result;

    public void new(Object _owner = null)
    {
        owner = _owner;
    }

    public void playgroundRecord(Common _record)
    {
        record = _record;
    }

    public void playgroundAdd(str _name, anytype _value)
    {
        names += _name;
        values.insert(_name, _value);
    }

    public Object getThis()
    {
        return owner;
    }

    public Common playgroundThis()
    {
        return record;
    }

    public boolean existsArg(str _name)
    {
        return values.exists(_name);
    }

    public anytype getArg(str _name)
    {
        if (!values.exists(_name))
        {
            throw error(strFmt('The method has no parameter %1.', _name));
        }
        return values.lookup(_name);
    }

    public anytype getArgNum(int _number)
    {
        return this.getArg(conPeek(names, _number));
    }

    public void setArg(str _name, anytype _value)
    {
        this.getArg(_name);
        values.insert(_name, _value);
    }

    public void setArgNum(int _number, anytype _value)
    {
        this.setArg(conPeek(names, _number), _value);
    }

    public anytype getReturnValue()
    {
        return result;
    }

    public void setReturnValue(anytype _value)
    {
        result = _value;
    }
}
`,
  DataEventArgs: `public class DataEventArgs
{
}
`,
  ValidateEventArgs: `public class ValidateEventArgs extends DataEventArgs
{
    boolean result = true;

    public boolean parmValidateResult(boolean _result = result)
    {
        result = _result;
        return result;
    }
}
`,
  ValidateFieldEventArgs: `public class ValidateFieldEventArgs extends ValidateEventArgs
{
    FieldId fieldId;

    public FieldId parmFieldId(FieldId _fieldId = fieldId)
    {
        fieldId = _fieldId;
        return fieldId;
    }
}
`,
  ModifyFieldEventArgs: `public class ModifyFieldEventArgs extends DataEventArgs
{
    FieldId fieldId;

    public FieldId parmFieldId(FieldId _fieldId = fieldId)
    {
        fieldId = _fieldId;
        return fieldId;
    }
}
`,
  Error: `public class Error
{
    public static str wrongUseOfFunction(str _functionName)
    {
        return strFmt('Function %1 has been incorrectly called.', _functionName);
    }
}
`,
  Connection: `public class Connection
{
    public void new()
    {
    }

    /** Sends SQL to the database of the project. */
    public Statement createStatement()
    {
        return new Statement();
    }

    public void ttsbegin()
    {
        ttsbegin;
    }

    public void ttscommit()
    {
        ttscommit;
    }

    public void ttsabort()
    {
        ttsabort;
    }

    public int ttsLevel()
    {
        return appl.ttsLevel();
    }
}
`,
  CodeAccessPermission: `public class CodeAccessPermission
{
    protected void new()
    {
    }

    /** Dynamics 365 checks permissions here. The playground has nothing to protect. */
    public void assert()
    {
    }

    public void demand()
    {
    }

    public static void revertAssert()
    {
    }
}
`,
  FileIoPermission: `public class FileIoPermission extends CodeAccessPermission
{
    str fileName;
    str mode;

    public void new(str _fileName, str _mode)
    {
        super();
        fileName = _fileName;
        mode = _mode;
    }
}
`,
  SqlStatementExecutePermission: `public class SqlStatementExecutePermission extends CodeAccessPermission
{
    str sql;

    public void new(str _sql)
    {
        super();
        sql = _sql;
    }
}
`,
  SqlParams: `public class SqlParams
{
    protected void new()
    {
    }

    /** A map from the names in the SQL to their values. */
    public static Map create()
    {
        return new Map(Types::String, Types::AnyType);
    }
}
`,
  StackBase: `public class StackBase
{
    List items;

    public void new(Types _type)
    {
        items = new List(_type);
    }

    public void push(anytype _value)
    {
        items.addStart(_value);
    }

    public anytype pop()
    {
        if (!items.elements())
        {
            throw error('The stack is empty.');
        }
        ListIterator first = new ListIterator(items);
        anytype value = first.value();
        first.delete();
        return value;
    }

    public anytype peek()
    {
        if (!items.elements())
        {
            throw error('The stack is empty.');
        }
        return new ListIterator(items).value();
    }

    public int qty()
    {
        return items.elements();
    }
}
`,
  Stack: `public class Stack extends StackBase
{
    public void new()
    {
        super(Types::Container);
    }
}
`,
  Random: `public class Random
{
    int64 state;

    public void new(int _seed = 0)
    {
        state = _seed ? _seed : PlaygroundTools::seed();
    }

    /** A whole number from 0 to 32767. */
    public int nextInt()
    {
        state = (state * 1103515245 + 12345) & 2147483647;
        return any2Int((state >> 16) & 32767);
    }
}
`,
  RandomGenerate: `public class RandomGenerate
{
    Random random = new Random();

    protected void new()
    {
    }

    public static RandomGenerate construct()
    {
        return new RandomGenerate();
    }

    public void parmSeed(int _seed)
    {
        random = new Random(_seed);
    }

    /** A whole number between the two values. Both can come out. */
    public int randomInt(int _from = 0, int _to = maxInt())
    {
        if (_to < _from)
        {
            throw error('The first value must not be larger than the second one.');
        }
        int64 span = any2Int64(_to) - any2Int64(_from) + 1;
        int64 number = any2Int64(random.nextInt()) * 32768 + random.nextInt();
        return any2Int(any2Int64(_from) + number mod span);
    }
}
`,
};

Object.assign(SOURCES, FORM_SOURCES, SYSDA_SOURCES, NUMBER_SOURCES, EXTENSION_SOURCES, JSON_SOURCES);

const FILES = new Map(Object.entries(SOURCES).map(([name, text]) => [name.toLowerCase(), { id: `system:${name}`, name, text } as SourceFile]));

/** The names of these classes, for the editor and for the check that no class of a project has the same one. */
export const WRITTEN_CLASSES = new Map(Object.keys(SOURCES).map((name) => [name.toLowerCase(), name]));

export const isSystemFile = (id: string): boolean => id.startsWith('system:');

const WORD = /[A-Za-z_]\w*/g;

/** The files that a project needs: those whose class it names, and what these use themselves. */
export function systemFiles(texts: string[]): SourceFile[] {
  const found = new Set<SourceFile>();
  const read = (text: string): void => {
    for (const [word] of text.matchAll(WORD)) {
      const key = word.toLowerCase();
      // classFactory.formRunClass(args) gives a FormRun.
      const file = FILES.get(key === 'formrunclass' ? 'formrun' : key);
      if (!file || found.has(file)) continue;
      found.add(file);
      read(file.text);
    }
  };
  texts.forEach(read);
  return [...found];
}

export const ALL_SYSTEM_FILES = [...FILES.values()];
