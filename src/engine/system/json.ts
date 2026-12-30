// FormJsonSerializer, written in X++ for the playground. Where its behaviour comes from:
// - Dates as /Date(N)/ and that business events use this class: https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/business-events/business-events-dev-doc
// - Order of the members by their names, numbers, empty texts and null: a payload that the Japanese support team of Microsoft shows
//   (articles/FinOps-Platform/how-to-executingalert.md in jpdynamicserp/blog).
// - deserializeObject and deserializeCollection with DataCollection: public code (TrudAX/XppTools, MIT).
// No source shows real numbers, enums and dates without a time in the output, so these are refused.

export const JSON_SOURCES: Record<string, string> = {
  FormJsonSerializer: `public class FormJsonSerializer
{
    /** Gives the data members of a contract as JSON. */
    public static str serializeClass(Object _contract)
    {
        if (!_contract)
        {
            PlaygroundTools::refuse('FormJsonSerializer::serializeClass without an object');
        }
        return FormJsonSerializer::playgroundWrite(_contract);
    }

    /** Makes an object of a contract and fills it from JSON. Names that the contract does not have are left out. */
    public static Object deserializeObject(ClassId _classId, str _json)
    {
        return FormJsonSerializer::playgroundFill(_classId, PlaygroundTools::jsonRead(_json));
    }

    /** Makes a list from an array of JSON: deserializeCollection(classNum(List), json, Types::Class, classStr(OrderLine)) */
    public static Object deserializeCollection(ClassId _collection, str _json, Types _type, ClassName _elements = '')
    {
        if (_collection != classNum(List))
        {
            PlaygroundTools::refuse('FormJsonSerializer::deserializeCollection for something else than a List');
        }
        return FormJsonSerializer::playgroundList(_type == Types::Class ? 'Class' : _type == Types::String ? 'String' : _type == Types::Integer ? 'Integer' : _type == Types::Int64 ? 'Int64'
            : _type == Types::Real ? 'Real' : 'another one', _elements, PlaygroundTools::jsonRead(_json));
    }

    private static str playgroundWrite(Object _object)
    {
        container members;
        container member;
        str text;
        int i;

        if (!_object)
        {
            return 'null';
        }
        members = PlaygroundTools::jsonMembers(classIdGet(_object));
        for (i = 1; i <= conLen(members); i++)
        {
            member = conPeek(members, i);
            text += (i > 1 ? ',' : '') + PlaygroundTools::jsonText(conPeek(member, 2)) + ':';
            if (conPeek(member, 3) == 'List')
            {
                text += FormJsonSerializer::playgroundWriteList(new DictClass(classIdGet(_object)).callObject(conPeek(member, 1), _object), conPeek(member, 4));
            }
            else
            {
                text += FormJsonSerializer::playgroundValue(new DictClass(classIdGet(_object)).callObject(conPeek(member, 1), _object), conPeek(member, 3));
            }
        }
        return '{' + text + '}';
    }

    private static str playgroundWriteList(List _list, str _type)
    {
        ListEnumerator all;
        str text;

        if (!_list)
        {
            return 'null';
        }
        if (!_type)
        {
            PlaygroundTools::refuse('FormJsonSerializer for a List without [DataCollection(...)]');
        }
        all = _list.getEnumerator();
        while (all.moveNext())
        {
            text += (text ? ',' : '') + FormJsonSerializer::playgroundValue(all.current(), _type);
        }
        return '[' + text + ']';
    }

    private static str playgroundValue(anytype _value, str _type)
    {
        switch (_type)
        {
            case 'String':
                return PlaygroundTools::jsonText(_value);
            case 'Integer':
            case 'Int64':
                return int642Str(any2Int64(_value));
            case 'UtcDateTime':
                return '"/Date(' + int642Str(DateTimeUtil::getDifference(_value, DateTimeUtil::newDateTime(1\\1\\1970, 0)) * 1000) + ')/"';
            case 'Class':
                return FormJsonSerializer::playgroundWrite(_value);
        }
        PlaygroundTools::refuse('FormJsonSerializer::serializeClass for a value of the type ' + _type + ', because no source shows what it writes');
        return '';
    }

    private static Object playgroundFill(ClassId _classId, container _from)
    {
        container members = PlaygroundTools::jsonMembers(_classId);
        container member;
        container given;
        Object made;
        int i;
        int at;

        if (conPeek(_from, 1) != 'o')
        {
            throw error('FormJsonSerializer needs an object of JSON, such as {"Name":"Nora"}.');
        }
        made = new DictClass(_classId).makeObject();
        for (i = 1; i <= conLen(members); i++)
        {
            member = conPeek(members, i);
            given = conNull();
            for (at = 2; at < conLen(_from); at += 2)
            {
                if (conPeek(_from, at) == conPeek(member, 2))
                {
                    if (strCmp(conPeek(_from, at), conPeek(member, 2)))
                    {
                        PlaygroundTools::refuse('JSON with the name ' + conPeek(_from, at) + ' for the data member ' + conPeek(member, 2));
                    }
                    given = conPeek(_from, at + 1);
                }
            }
            if (!conLen(given) || conPeek(given, 1) == 'z')
            {
                continue;
            }
            if (conPeek(member, 3) == 'List')
            {
                new DictClass(_classId).callObject(conPeek(member, 1), made, FormJsonSerializer::playgroundList(conPeek(member, 4), conPeek(member, 5), given));
            }
            else if (conPeek(member, 3) == 'Class')
            {
                new DictClass(_classId).callObject(conPeek(member, 1), made, FormJsonSerializer::playgroundFill(className2Id(conPeek(member, 5)), given));
            }
            else
            {
                new DictClass(_classId).callObject(conPeek(member, 1), made, FormJsonSerializer::playgroundRead(conPeek(member, 3), given, conPeek(member, 2)));
            }
        }
        return made;
    }

    private static List playgroundList(str _type, str _className, container _from)
    {
        List list;
        int i;

        if (conPeek(_from, 1) != 'a')
        {
            throw error('FormJsonSerializer needs an array of JSON for a List, such as [1,2].');
        }
        switch (_type)
        {
            case 'Class':
                list = new List(Types::Class);
                break;
            case 'String':
                list = new List(Types::String);
                break;
            case 'Integer':
                list = new List(Types::Integer);
                break;
            case 'Int64':
                list = new List(Types::Int64);
                break;
            case 'Real':
                list = new List(Types::Real);
                break;
            default:
                PlaygroundTools::refuse('FormJsonSerializer for a List ' + (_type ? 'of the type ' + _type : 'without [DataCollection(...)]'));
        }
        for (i = 2; i <= conLen(_from); i++)
        {
            if (_type == 'Class')
            {
                list.addEnd(FormJsonSerializer::playgroundFill(className2Id(_className), conPeek(_from, i)));
            }
            else
            {
                list.addEnd(FormJsonSerializer::playgroundRead(_type, conPeek(_from, i), 'an element of a List'));
            }
        }
        return list;
    }

    private static anytype playgroundRead(str _type, container _from, str _name)
    {
        str kind = conPeek(_from, 1);
        str text = kind == 's' || kind == 'n' ? conPeek(_from, 2) : '';

        if (_type == 'String' && kind == 's')
        {
            return text;
        }
        if (kind == 'n' && !strFind(text, '.eE', 1, strLen(text)))
        {
            if (_type == 'Integer' && str2Int64(text) >= minInt() && str2Int64(text) <= maxInt())
            {
                return str2Int(text);
            }
            if (_type == 'Int64' && strLen(text) < 19)
            {
                return str2Int64(text);
            }
        }
        if (kind == 'n' && _type == 'Real' && !strFind(text, 'eE', 1, strLen(text)))
        {
            return str2Num(text);
        }
        if (_type == 'UtcDateTime' && kind == 's' && strLen(text) > 11 && subStr(text, 1, 6) == '/Date(' && subStr(text, strLen(text) - 4, 5) == '000)/')
        {
            return DateTimeUtil::addSeconds(DateTimeUtil::newDateTime(1\\1\\1970, 0), str2Int64(subStr(text, 7, strLen(text) - 11)));
        }
        PlaygroundTools::refuse('FormJsonSerializer for ' + (kind == 's' ? 'the text "' + text + '"' : kind == 'n' ? 'the number ' + text : kind == 'b' ? 'true or false' : 'an object or an array') + ' in ' + _name + ', which has the type ' + _type);
        return '';
    }
}
`,
};
