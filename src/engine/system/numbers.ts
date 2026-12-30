// UserConnection and NumberSeq, written in X++ for the playground. Where their behaviour comes from:
// - UserConnection: https://learn.microsoft.com/en-us/dotnet/api/dynamics.ax.application.userconnection ("a separate transaction scope").
// - NumberSeq: its methods from https://learn.microsoft.com/en-us/previous-versions/dynamics/ax-2012/application-classes/gg744366(v=ax.60),
//   formats and continuous sequences from https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/fin-ops/organization-administration/number-sequence-overview.
// A number leaves its sequence outside of the program's transaction, so a rollback does not bring it back.

const REFUSE = (what: string): string => `PlaygroundTools::refuse(${what});`;

export const NUMBER_SOURCES: Record<string, string> = {
  UserConnection: `public class UserConnection extends Connection
{
    str playgroundLink;

    public void new()
    {
        super();
        playgroundLink = PlaygroundTools::linkOpen();
    }

    /** SQL statements run in the main connection of the playground. That is the same thing while no transaction is open. */
    public Statement createStatement()
    {
        if (appl.ttsLevel() || this.ttsLevel())
        {
            ${REFUSE("'SQL statements of a UserConnection while a transaction is open'")}
        }
        return super();
    }

    public void ttsbegin()
    {
        PlaygroundTools::linkChange(playgroundLink, 'begin');
    }

    public void ttscommit()
    {
        PlaygroundTools::linkChange(playgroundLink, 'commit');
    }

    public void ttsabort()
    {
        PlaygroundTools::linkChange(playgroundLink, 'abort');
    }

    public int ttsLevel()
    {
        return PlaygroundTools::linkLevel(playgroundLink);
    }

    public void finalize()
    {
        if (this.ttsLevel())
        {
            ${REFUSE("'finalize of a UserConnection whose transaction is still open'")}
        }
        PlaygroundTools::linkClose(playgroundLink);
    }
}
`,
  NumberSeq: `public class NumberSeq
{
    /** The transaction that took a number of a continuous sequence, by the RecId of its row in NumberSequenceList. */
    static Map playgroundTaken = new Map(Types::Int64, Types::Int64);

    NumberSequenceCode code;
    str formatted;
    boolean isContinuous;
    boolean isDecided;
    RecId listed;

    protected void new()
    {
    }

    /** The next number of a sequence. With _makeDecisionLater the program has to say used() or abort() for it. */
    public static NumberSeq newGetNumFromCode(NumberSequenceCode _numberSequenceCode, Object _scope = null, boolean _makeDecisionLater = false)
    {
        NumberSequenceTable sequence;

        if (_scope)
        {
            ${REFUSE("'NumberSeq with a scope'")}
        }
        select firstonly RecId from sequence
            where sequence.NumberSequence == _numberSequenceCode;
        if (!sequence)
        {
            ${REFUSE("strFmt('what Dynamics 365 does without a number sequence with the code \"%1\"', _numberSequenceCode)")}
        }
        return NumberSeq::newGetNumFromId(sequence.RecId, _makeDecisionLater);
    }

    public static NumberSeq newGetNum(NumberSequenceReference _numberSequenceReference, boolean _makeDecisionLater = false)
    {
        if (!_numberSequenceReference)
        {
            ${REFUSE("'what Dynamics 365 does with an empty NumberSequenceReference'")}
        }
        return NumberSeq::newGetNumFromId(_numberSequenceReference.NumberSequenceId, _makeDecisionLater);
    }

    public static NumberSeq newGetNumFromId(RefRecId _numberSequenceId, boolean _makeDecisionLater = false)
    {
        NumberSeq numberSeq = new NumberSeq();
        UserConnection connection = new UserConnection();

        try
        {
            connection.ttsbegin();
            numberSeq.playgroundTake(_numberSequenceId, connection);
            connection.ttscommit();
        }
        finally
        {
            if (connection.ttsLevel())
            {
                connection.ttsabort();
            }
            connection.finalize();
        }
        if (!_makeDecisionLater)
        {
            numberSeq.used();
        }
        return numberSeq;
    }

    /** The number in the format of its sequence. */
    public Num num()
    {
        return formatted;
    }

    public NumberSequenceCode parmNumberSequenceCode()
    {
        return code;
    }

    /** The record that got the number is there. For a continuous sequence this is part of the transaction. */
    public void used()
    {
        NumberSequenceList list;

        if (isContinuous && !isDecided)
        {
            delete_from list
                where list.RecId == listed;
        }
        isDecided = true;
    }

    /** Nobody needs the number. A continuous sequence gives it out again, any other one leaves a gap. */
    public void abort()
    {
        NumberSequenceList list;
        UserConnection connection;

        if (!isContinuous)
        {
            return;
        }
        connection = new UserConnection();
        try
        {
            connection.ttsbegin();
            list.setConnection(connection);
            select forupdate list
                where list.RecId == listed;
            if (!list || list.Status == 0)
            {
                ${REFUSE("'abort for a number of a continuous sequence after used() or abort()'")}
            }
            list.Status = 0;
            list.update();
            connection.ttscommit();
        }
        finally
        {
            if (connection.ttsLevel())
            {
                connection.ttsabort();
            }
            connection.finalize();
        }
        isDecided = true;
    }

    void playgroundTake(RefRecId _numberSequenceId, UserConnection _connection)
    {
        NumberSequenceTable sequence;
        NumberSequenceList list;
        int number;

        sequence.setConnection(_connection);
        list.setConnection(_connection);
        select forupdate sequence
            where sequence.RecId == _numberSequenceId;
        if (!sequence)
        {
            ${REFUSE("'what Dynamics 365 does with a number sequence that does not exist, or that the open transaction has made'")}
        }
        if (sequence.Blocked || sequence.Manual)
        {
            ${REFUSE("strFmt('what Dynamics 365 does with the number sequence %1, which is blocked or manual', sequence.NumberSequence)")}
        }
        code = sequence.NumberSequence;
        isContinuous = sequence.Continuous;
        if (isContinuous)
        {
            if (!appl.ttsLevel())
            {
                ${REFUSE("strFmt('a number of the continuous sequence %1 outside of ttsbegin and ttscommit', code)")}
            }
            while select list
                where list.NumberSequenceId == sequence.RecId
                    && list.Status == 1
            {
                if (playgroundTaken.exists(list.RecId) && playgroundTaken.lookup(list.RecId) != PlaygroundTools::transaction())
                {
                    ${REFUSE("strFmt('the next number of the continuous sequence %1 after a transaction that took a number and neither used nor aborted it. Dynamics 365 gives such a number out again later, but no source says when. Call abort() for the number', code)")}
                }
            }
            // The numbers that an earlier run left behind are free too.
            while select forupdate list
                order by NextRec
                where list.NumberSequenceId == sequence.RecId
            {
                if (list.Status == 0 || !playgroundTaken.exists(list.RecId))
                {
                    number = list.NextRec;
                    list.Status = 1;
                    list.update();
                    break;
                }
            }
        }
        if (!number)
        {
            number = sequence.NextRec;
            if (number > sequence.Highest)
            {
                ${REFUSE("strFmt('what Dynamics 365 does after the highest number of the sequence %1', code)")}
            }
            sequence.NextRec = number + 1;
            sequence.update();
            if (isContinuous)
            {
                list.clear();
                list.NumberSequenceId = sequence.RecId;
                list.NextRec = number;
                list.Status = 1;
                list.insert();
            }
        }
        if (isContinuous)
        {
            listed = list.RecId;
            playgroundTaken.insert(listed, PlaygroundTools::transaction());
        }
        formatted = NumberSeq::playgroundFormat(number, sequence.Format);
    }

    /** #####_2017 gives 00001_2017. */
    static str playgroundFormat(int _number, str _format)
    {
        int from = strScan(_format, '#', 1, strLen(_format));
        int length;
        str digits = int2Str(_number);

        while (from && subStr(_format, from + length, 1) == '#')
        {
            length++;
        }
        if (!from || strScan(_format, '&', 1, strLen(_format)) || strScan(_format, '#', from + length, strLen(_format)))
        {
            ${REFUSE("strFmt('the format \"%1\" of a number sequence. It needs one group of #, without &', _format)")}
        }
        if (strLen(digits) > length)
        {
            ${REFUSE("strFmt('the number %1 in the format \"%2\", which has fewer places', _number, _format)")}
        }
        return subStr(_format, 1, from - 1) + strRep('0', length - strLen(digits)) + digits + subStr(_format, from + length, strLen(_format));
    }
}
`,
};
