// The SysDa classes: searches and set-based statements that a program puts together from objects.
// Their names and what they do: Microsoft's page "Access data by using the SysDa classes", and for the hints, the aggregate functions,
// the other expressions, crossCompany and validTimeState the code of github.com/milnet92/MXTXppInterpreter (MIT), which compiles in a real environment.
// The work is done in library/sysda.ts. What a class keeps for itself starts with "playground".

const expression = (name: string, kind: string): string => `public class ${name} extends SysDaQueryExpression
{
    public void new(SysDaQueryExpression _left, SysDaQueryExpression _right)
    {
        playgroundKind = '${kind}';
        playgroundLeft = _left;
        playgroundRight = _right;
    }
}
`;

/** Something with a list of fields and values, which add gives back, so that the next add can follow. */
const list = (name: string, methods: [name: string, kind: string, parameter?: 'value' | 'expression'][]): string => `public class ${name}
{
    public List playgroundParts = new List(Types::Container);
    public List playgroundTerms = new List(Types::Class);
${methods.map(([method, kind, more]) => `
    public ${name} ${method}(${more === 'value' ? 'anytype _value' : more ? 'str _fieldName, SysDaQueryExpression _expression' : 'str _fieldName'})
    {
        ${more === 'value' ? `playgroundParts.addEnd(['${kind}', _value]);` : `playgroundParts.addEnd(['${kind}', _fieldName]);`}
${more === 'expression' ? '        playgroundTerms.addEnd(_expression);\n' : ''}        return this;
    }
`).join('')}}
`;

const where = `
    public SysDaQueryExpression whereClause(SysDaQueryExpression _where = playgroundWhere)
    {
        playgroundWhere = _where;
        return playgroundWhere;
    }

    public void joinClause(SysDaJoinKind _kind, SysDaQueryObject _query)
    {
        if (playgroundJoined)
        {
            PlaygroundTools::refuse('a second joinClause for the same object. Join it to the query object of the first one');
        }
        playgroundJoinKind = _kind;
        playgroundJoined = _query;
    }

    public str toString()
    {
        PlaygroundTools::refuse('toString of a SysDa object, because no source describes its exact text');
        return '';
    }
`;

const period = (name: string, type: string, isRange: boolean): string => `public class ${name} extends SysDaValidTimeState
{
    public void new(${type} _from${isRange ? `, ${type} _to` : ''})
    {
        playgroundFrom = _from;
        playgroundTo = ${isRange ? '_to' : '_from'};
    }
}
`;

const statement = (name: string, method: string, object: string, also: string[] = []): string => `public class ${name}
{${[method, ...also].map((m) => `
    public void ${m}(${object} _object)
    {
        PlaygroundTools::sysDaChange('${method}', _object);
    }
`).join('')}}
`;

export const SYSDA_SOURCES: Record<string, string> = {
  SysDaQueryExpression: `public abstract class SysDaQueryExpression
{
    public str playgroundKind;
    public SysDaQueryExpression playgroundLeft;
    public SysDaQueryExpression playgroundRight;
    public Common playgroundTable;
    public anytype playgroundValue;
}
`,
  SysDaFieldExpression: `public class SysDaFieldExpression extends SysDaQueryExpression
{
    public void new(Common _table, str _fieldName)
    {
        playgroundKind = 'field';
        playgroundTable = _table;
        playgroundValue = _fieldName;
    }
}
`,
  SysDaValueExpression: `public class SysDaValueExpression extends SysDaQueryExpression
{
    public void new(anytype _value)
    {
        playgroundKind = 'value';
        playgroundValue = _value;
    }
}
`,
  SysDaNotExpression: `public class SysDaNotExpression extends SysDaQueryExpression
{
    public void new(SysDaQueryExpression _expression)
    {
        playgroundKind = 'not';
        playgroundLeft = _expression;
    }
}
`,
  ...Object.fromEntries(([
    ['And', '&&'], ['Or', '||'], ['Equals', '=='], ['NotEquals', '!='], ['LessThan', '<'], ['LessThanOrEquals', '<='], ['GreaterThan', '>'], ['GreaterThanOrEquals', '>='],
    ['Like', 'like'], ['In', 'in'], ['Plus', '+'], ['Minus', '-'], ['Multiply', '*'], ['Divide', '/'], ['Mod', 'mod'],
  ] as const).map(([name, kind]) => [`SysDa${name}Expression`, expression(`SysDa${name}Expression`, kind)])),
  SysDaSelection: list('SysDaSelection', [
    ['add', 'field'], ['addValue', 'value', 'value'], ['addCount', 'count'], ['addSum', 'sum'], ['addAvg', 'avg'], ['addMin', 'minof'], ['addMax', 'maxof'],
  ]),
  PlaygroundSysDaFields: list('PlaygroundSysDaFields', [['add', 'field']]),
  PlaygroundSysDaOrder: list('PlaygroundSysDaOrder', [['add', 'up'], ['addDescending', 'down']]),
  PlaygroundSysDaSettings: list('PlaygroundSysDaSettings', [['add', 'field', 'expression']]),
  SysDaQueryObject: `public class SysDaQueryObject
{
    public SysDaFirstOnlyHint firstOnlyHint;
    public boolean firstFastHint;
    public boolean forceLiteralsHint;
    public boolean forceNestedLoopHint;
    public boolean forcePlaceholdersHint;
    public boolean forceSelectOrderHint;
    public boolean reverseHint;
    public boolean forUpdateHint;
    public boolean generateOnlyHint;
    public boolean optimisticLockHint;
    public boolean pessimisticLockHint;
    public boolean repeatableReadHint;
    public boolean noFetchHint;
    public Common playgroundTable;
    public SysDaQueryExpression playgroundWhere;
    public SysDaJoinKind playgroundJoinKind;
    public SysDaQueryObject playgroundJoined;
    public SysDaSelection playgroundProjection = new SysDaSelection();
    public PlaygroundSysDaOrder playgroundOrder = new PlaygroundSysDaOrder();
    public PlaygroundSysDaFields playgroundGroup = new PlaygroundSysDaFields();

    public void new(Common _table)
    {
        playgroundTable = _table;
    }

    public Common table()
    {
        return playgroundTable;
    }

    public SysDaSelection projection()
    {
        return playgroundProjection;
    }

    public PlaygroundSysDaOrder orderByClause()
    {
        return playgroundOrder;
    }

    public PlaygroundSysDaFields groupByClause()
    {
        return playgroundGroup;
    }
${where}}
`,
  SysDaCrossCompany: `public abstract class SysDaCrossCompany
{
    public container playgroundCompanies;
}
`,
  SysDaCrossCompanyAll: `public class SysDaCrossCompanyAll extends SysDaCrossCompany
{
}
`,
  SysDaCrossCompanyContainer: `public class SysDaCrossCompanyContainer extends SysDaCrossCompany
{
    public void new(container _companies)
    {
        if (!conLen(_companies))
        {
            PlaygroundTools::refuse('SysDaCrossCompanyContainer with an empty container');
        }
        playgroundCompanies = _companies;
    }
}
`,
  SysDaValidTimeState: `public abstract class SysDaValidTimeState
{
    public anytype playgroundFrom;
    public anytype playgroundTo;
}
`,
  SysDaValidTimeStateAsOfDate: period('SysDaValidTimeStateAsOfDate', 'date', false),
  SysDaValidTimeStateAsOfDateTime: period('SysDaValidTimeStateAsOfDateTime', 'utcdatetime', false),
  SysDaValidTimeStateDateRange: period('SysDaValidTimeStateDateRange', 'date', true),
  SysDaValidTimeStateDateTimeRange: period('SysDaValidTimeStateDateTimeRange', 'utcdatetime', true),
  SysDaSearchObject: `public class SysDaSearchObject
{
    public SysDaQueryObject playgroundQuery;
    public SysDaCrossCompany playgroundCompany;
    public SysDaValidTimeState playgroundPeriod;
    public Object playgroundCursor;

    public void new(SysDaQueryObject _query)
    {
        playgroundQuery = _query;
    }

    public void crossCompany(SysDaCrossCompany _crossCompany)
    {
        playgroundCompany = _crossCompany;
    }

    public void validTimeState(SysDaValidTimeState _validTimeState)
    {
        playgroundPeriod = _validTimeState;
    }
}
`,
  // Conformance pH08 calls nextRecord, Microsoft's page findNext.
  SysDaSearchStatement: `public class SysDaSearchStatement
{
    SysDaSearchObject playgroundObject;

    public boolean findNext(SysDaSearchObject _searchObject)
    {
        if (playgroundObject && playgroundObject != _searchObject)
        {
            PlaygroundTools::refuse('one SysDaSearchStatement for two search objects');
        }
        if (!playgroundObject && _searchObject.playgroundCursor)
        {
            PlaygroundTools::refuse('a second SysDaSearchStatement for the same search object');
        }
        playgroundObject = _searchObject;
        return PlaygroundTools::sysDaNext(_searchObject);
    }

    public boolean nextRecord(SysDaSearchObject _searchObject)
    {
        return this.findNext(_searchObject);
    }
}
`,
  SysDaUpdateObject: `public class SysDaUpdateObject
{
    public Common playgroundTable;
    public SysDaQueryExpression playgroundWhere;
    public SysDaJoinKind playgroundJoinKind;
    public SysDaQueryObject playgroundJoined;
    public PlaygroundSysDaSettings playgroundSettings = new PlaygroundSysDaSettings();

    public void new(Common _table)
    {
        playgroundTable = _table;
    }

    public PlaygroundSysDaSettings settingClause()
    {
        return playgroundSettings;
    }
${where}}
`,
  SysDaInsertObject: `public class SysDaInsertObject
{
    public Common playgroundTable;
    public PlaygroundSysDaFields playgroundFields = new PlaygroundSysDaFields();
    public SysDaQueryObject playgroundQuery;

    public void new(Common _table)
    {
        playgroundTable = _table;
    }

    public PlaygroundSysDaFields fields()
    {
        return playgroundFields;
    }

    public SysDaQueryObject query(SysDaQueryObject _query = playgroundQuery)
    {
        playgroundQuery = _query;
        return playgroundQuery;
    }

    public str toString()
    {
        PlaygroundTools::refuse('toString of a SysDa object, because no source describes its exact text');
        return '';
    }
}
`,
  SysDaDeleteObject: `public class SysDaDeleteObject
{
    public SysDaQueryObject playgroundQuery;

    public void new(SysDaQueryObject _query)
    {
        playgroundQuery = _query;
    }
}
`,
  SysDaUpdateStatement: statement('SysDaUpdateStatement', 'update', 'SysDaUpdateObject'),
  SysDaInsertStatement: statement('SysDaInsertStatement', 'insert', 'SysDaInsertObject', ['executeQuery']),
  SysDaDeleteStatement: statement('SysDaDeleteStatement', 'delete', 'SysDaDeleteObject'),
  SysDaQueryObjectBuilder: `public class SysDaQueryObjectBuilder
{
    SysDaQueryObject playgroundFirst;
    SysDaQueryObject playgroundLast;

    protected void new()
    {
    }

    public static SysDaQueryObjectBuilder from(Common _table)
    {
        SysDaQueryObjectBuilder builder = new SysDaQueryObjectBuilder();
        builder.playgroundStart(_table);
        return builder;
    }

    public void playgroundStart(Common _table)
    {
        playgroundFirst = new SysDaQueryObject(_table);
        playgroundLast = playgroundFirst;
    }

    public SysDaQueryObjectBuilder firstOnly()
    {
        playgroundFirst.firstOnlyHint = SysDaFirstOnlyHint::FirstOnly1;
        return this;
    }

    public SysDaQueryObjectBuilder innerJoin(Common _table)
    {
        SysDaQueryObject joined = new SysDaQueryObject(_table);
        playgroundLast.joinClause(SysDaJoinKind::InnerJoin, joined);
        playgroundLast = joined;
        return this;
    }

    public PlaygroundSysDaWhere where(Common _table, str _fieldName)
    {
        return new PlaygroundSysDaWhere(this, new SysDaFieldExpression(_table, _fieldName));
    }

    /** All conditions must hold. With inner joins only, it makes no difference which table they stand at. */
    public SysDaQueryObjectBuilder wherever(SysDaQueryExpression _expression)
    {
        SysDaQueryExpression before = playgroundLast.whereClause();
        playgroundLast.whereClause(before ? new SysDaAndExpression(before, _expression) : _expression);
        return this;
    }

    public SysDaQueryObject toSysDaQueryObject()
    {
        return playgroundFirst;
    }
}
`,
  PlaygroundSysDaWhere: `public class PlaygroundSysDaWhere
{
    SysDaQueryObjectBuilder builder;
    SysDaFieldExpression field;

    public void new(SysDaQueryObjectBuilder _builder, SysDaFieldExpression _field)
    {
        builder = _builder;
        field = _field;
    }

    public SysDaQueryObjectBuilder isEqualTo(Common _table, str _fieldName)
    {
        return builder.wherever(new SysDaEqualsExpression(field, new SysDaFieldExpression(_table, _fieldName)));
    }

    public SysDaQueryObjectBuilder isEqualToLiteral(anytype _value)
    {
        return builder.wherever(new SysDaEqualsExpression(field, new SysDaValueExpression(_value)));
    }
}
`,
};
