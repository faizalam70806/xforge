// The classes behind a form, in X++. As in files.ts, all of this code was written for the playground. What each method does comes from
// "Methods on a Form Data Source" and "Event Method Sequences when a Form is Opened" of Microsoft. PROGRESS.md lists what they leave open.

export const FORM_SOURCES: Record<string, string> = {
  // Handlers for the events of a form get the form under this name.
  xFormRun: `public abstract class xFormRun
{
    public abstract Args args()
    {
    }

    public abstract str name()
    {
    }

    public abstract FormDesign design()
    {
    }

    public abstract FormDataSource dataSource(anytype _nameOrNumber = 1)
    {
    }

    public abstract void close()
    {
    }

    public abstract boolean closed()
    {
    }
}
`,
  FormEventArgs: `public class FormEventArgs
{
}
`,
  FormDataSourceEventArgs: `public class FormDataSourceEventArgs
{
}
`,
  FormControlEventArgs: `public class FormControlEventArgs
{
}
`,
  FormRun: `public class FormRun extends xFormRun
{
    Args playgroundArgs;
    FormDataSource playgroundSource;
    FormDesign playgroundDesign;
    public str playgroundCaption;
    /** The last thing that somebody did in the form has not worked. */
    public boolean playgroundIsRefused;
    int playgroundId;
    boolean playgroundIsClosed;
    boolean playgroundIsOk;

    /** What classFactory.formRunClass(args) and new FormRun(args) do. */
    public static FormRun playgroundOpen(Args _args)
    {
        FormRun form = PlaygroundTools::makeForm(_args.name());
        form.playgroundArgs = _args;
        return form;
    }

    /** What Run does with a form file. */
    public static void playgroundStart(str _name)
    {
        Args given = new Args(_name);
        given.name(_name);
        FormRun form = FormRun::playgroundOpen(given);
        form.init();
        form.run();
        form.wait();
    }

    public void init()
    {
        playgroundDesign = new FormDesign();
        playgroundDesign.playgroundForm = this;
        PlaygroundTools::joinForm(this);
        if (playgroundSource)
        {
            playgroundSource.init();
        }
    }

    public void run()
    {
        if (playgroundSource)
        {
            playgroundSource.executeQuery();
        }
    }

    /** Shows the form until somebody closes it. */
    public void wait(boolean _modal = false)
    {
        while (!playgroundIsClosed)
        {
            container event = PlaygroundTools::formEvent(this);
            playgroundIsRefused = false;
            try
            {
                this.playgroundHandle(event);
            }
            catch
            {
                playgroundIsRefused = true;
                PlaygroundTools::formError();
            }
        }
    }

    public void playgroundHandle(container _event)
    {
        str what = conPeek(_event, 1);
        if (what == 'close')
        {
            this.playgroundLeaveForm();
        }
        else if (what != 'click')
        {
            playgroundSource.playgroundHandle(_event);
        }
        else if (!playgroundSource || playgroundSource.playgroundLeave())
        {
            FormButtonControl button = PlaygroundTools::formButton(this, conPeek(_event, 2));
            button.clicked();
        }
    }

    void playgroundLeaveForm()
    {
        if (!this.canClose())
        {
            return;
        }
        if (playgroundSource && !playgroundSource.playgroundLeave()
            && Box::yesNo('The changes of this row are not saved. Close the form without them?', DialogButton::No) != DialogButton::Yes)
        {
            return;
        }
        this.close();
    }

    public boolean canClose()
    {
        return true;
    }

    public void close()
    {
        playgroundIsClosed = true;
    }

    public void closeOk()
    {
        playgroundIsOk = true;
        this.close();
    }

    public void closeCancel()
    {
        playgroundIsOk = false;
        this.close();
    }

    /** Tells whether closeOk has closed the form. */
    public boolean closedOk()
    {
        return playgroundIsOk;
    }

    public boolean closed()
    {
        return playgroundIsClosed;
    }

    public Args args()
    {
        return playgroundArgs;
    }

    public str name()
    {
        return classId2Name(classIdGet(this));
    }

    public FormDesign design()
    {
        return playgroundDesign;
    }

    /** Gives the data source with this number or name. A form here has at most one. */
    public FormDataSource dataSource(anytype _nameOrNumber = 1)
    {
        if (playgroundSource && (typeOf(_nameOrNumber) == Types::String ? _nameOrNumber == playgroundSource.name() : _nameOrNumber == 1))
        {
            return playgroundSource;
        }
        return null;
    }
}
`,
  FormDesign: `public class FormDesign
{
    public FormRun playgroundForm;

    /** Gives the title of the form, or sets it. */
    public str caption(str _caption = playgroundForm.playgroundCaption)
    {
        playgroundForm.playgroundCaption = _caption;
        return playgroundForm.playgroundCaption;
    }

    /** Gives the button with this name, or null. */
    public FormControl controlName(str _name)
    {
        return PlaygroundTools::formButton(playgroundForm, _name);
    }
}
`,
  FormControl: `public class FormControl
{
    FormRun playgroundForm;
    str playgroundName;
    boolean playgroundIsOff;
    boolean playgroundIsHidden;

    public str name()
    {
        return playgroundName;
    }

    public FormRun formRun()
    {
        return playgroundForm;
    }

    /** With false, nobody can press the button. */
    public boolean enabled(boolean _enabled = !playgroundIsOff)
    {
        playgroundIsOff = !_enabled;
        return !playgroundIsOff;
    }

    /** With false, the form does not show the button. */
    public boolean visible(boolean _visible = !playgroundIsHidden)
    {
        playgroundIsHidden = !_visible;
        return !playgroundIsHidden;
    }
}
`,
  FormButtonControl: `public class FormButtonControl extends FormControl
{
    str playgroundText;

    /** Runs when somebody presses the button. */
    public void clicked()
    {
    }

    /** Gives the text of the button, or sets it. */
    public str text(str _text = playgroundText)
    {
        playgroundText = _text;
        return playgroundText;
    }
}
`,
  FormDataObject: `public class FormDataObject
{
    boolean playgroundIsLocked;
    boolean playgroundIsHidden;

    /** With false, nobody can change this field. */
    public boolean allowEdit(boolean _allow = !playgroundIsLocked)
    {
        playgroundIsLocked = !_allow;
        return !playgroundIsLocked;
    }

    /** With false, the grid does not show this field. */
    public boolean visible(boolean _visible = !playgroundIsHidden)
    {
        playgroundIsHidden = !_visible;
        return !playgroundIsHidden;
    }
}
`,
  FormDataSource: `public class FormDataSource
{
    FormRun playgroundForm;
    str playgroundName;
    Common playgroundCursor;
    Common playgroundBefore;
    Query playgroundQuery;
    QueryRun playgroundQueryRun;
    Array playgroundRows;
    Map playgroundFields;
    int playgroundCount;
    int playgroundPosition;
    boolean playgroundIsNew;
    boolean playgroundHasMore;
    /** How many rows were written or deleted, so that the events Written and Deleted only come when it happened. */
    int playgroundDone;
    boolean playgroundCanEdit;
    boolean playgroundCanCreate;
    boolean playgroundCanDelete;

    // ---- what a program can use and replace

    /** Makes the query of the data source. */
    public void init()
    {
        playgroundRows = new Array(Types::Record);
        playgroundQuery = new Query();
        playgroundQuery.addDataSource(playgroundCursor.TableId, playgroundName);
    }

    /** Runs the query and shows the rows that it finds. */
    public void executeQuery()
    {
        this.playgroundNeedsSaved('executeQuery');
        playgroundQueryRun = new QueryRun(playgroundQuery);
        this.playgroundRead();
        this.playgroundMove(min(1, playgroundCount));
    }

    /** Runs the same query again. With true, the form stays at its row. */
    public void research(boolean _retainPosition = false)
    {
        this.playgroundNeedsSaved('research');
        int64 recId = playgroundCursor.RecId;
        playgroundQueryRun = new QueryRun(playgroundQueryRun ? playgroundQueryRun.query() : playgroundQuery);
        this.playgroundRead();
        int position = min(1, playgroundCount);
        for (int i = 1; _retainPosition && i <= playgroundCount; i++)
        {
            Common row = playgroundRows.value(i);
            if (row.RecId == recId)
            {
                position = i;
                break;
            }
        }
        this.playgroundMove(position);
    }

    /** Shows the values that the record has now. */
    public void refresh()
    {
    }

    /** Reads the row again, because a program has changed it in the table. */
    public void reread()
    {
        if (playgroundPosition && !playgroundIsNew && PlaygroundTools::readRecord(playgroundCursor))
        {
            this.playgroundKeep();
        }
    }

    /** Runs when another row becomes the current one. */
    public int active()
    {
        return 1;
    }

    /** Makes a new row. The table gets it when somebody leaves the row or saves it. */
    public void create(boolean _append = false)
    {
        if (!this.playgroundLeave())
        {
            throw Exception::Error;
        }
        int place = _append ? playgroundCount + 1 : max(playgroundPosition, 1);
        for (int i = playgroundCount; i >= place; i--)
        {
            playgroundRows.value(i + 1, playgroundRows.value(i));
        }
        playgroundCount++;
        PlaygroundTools::clearRow(playgroundCursor);
        playgroundRows.value(place, playgroundCursor);
        playgroundPosition = place;
        playgroundIsNew = true;
        this.initValue();
        PlaygroundTools::showRecord(playgroundBefore, playgroundCursor);
        this.active();
    }

    /** Gives a new row its start values. */
    public void initValue()
    {
        playgroundCursor.initValue();
    }

    public boolean validateWrite()
    {
        return playgroundCursor.validateWrite();
    }

    /** Checks the row and puts it into the table. */
    public void write()
    {
        if (!playgroundPosition || !this.validateWrite())
        {
            return;
        }
        ttsbegin;
        if (playgroundIsNew)
        {
            playgroundCursor.insert();
        }
        else
        {
            PlaygroundTools::openRecord(playgroundCursor);
            playgroundCursor.update();
        }
        ttscommit;
        playgroundDone++;
        playgroundIsNew = false;
        this.playgroundKeep();
    }

    /** Asks before a row goes. */
    public boolean validateDelete()
    {
        return playgroundCursor.validateDelete() && Box::yesNo('Delete this row?', DialogButton::No) == DialogButton::Yes;
    }

    public void delete()
    {
        if (!playgroundPosition)
        {
            return;
        }
        if (!playgroundIsNew)
        {
            if (!this.validateDelete())
            {
                return;
            }
            ttsbegin;
            PlaygroundTools::openRecord(playgroundCursor);
            playgroundCursor.delete();
            ttscommit;
            playgroundDone++;
        }
        this.playgroundDrop();
    }

    /** Goes to the first row. */
    public void first()
    {
        this.playgroundGo(min(1, playgroundCount));
    }

    /** Goes to the last row that the form has read. */
    public void last()
    {
        this.playgroundGo(playgroundCount);
    }

    /** Gives the record of the current row. */
    public Common cursor()
    {
        return PlaygroundTools::cursorOf(this);
    }

    public str name()
    {
        return playgroundName;
    }

    public int table()
    {
        return playgroundCursor.TableId;
    }

    public FormRun formRun()
    {
        return playgroundForm;
    }

    /** Gives the query that executeQuery runs, or sets it. */
    public Query query(Query _query = playgroundQuery)
    {
        playgroundQuery = _query;
        return playgroundQuery;
    }

    public QueryRun queryRun()
    {
        return playgroundQueryRun;
    }

    /** Gives the data source of the query, such as for addRange. */
    public QueryBuildDataSource queryBuildDataSource()
    {
        return playgroundQuery.dataSourceNo(1);
    }

    public QueryBuildDataSource queryRunQueryBuildDataSource()
    {
        return playgroundQueryRun.query().dataSourceNo(1);
    }

    /** Gives a field: CustTable_ds.object(fieldNum(CustTable, CustGroup)).allowEdit(false) */
    public FormDataObject object(int _fieldId, int _arrayIndex = 1)
    {
        if (!playgroundFields)
        {
            playgroundFields = new Map(Types::Integer, Types::Class);
        }
        if (!playgroundFields.exists(_fieldId))
        {
            playgroundFields.insert(_fieldId, new FormDataObject());
        }
        return playgroundFields.lookup(_fieldId);
    }

    /** With false, nobody can change the rows. */
    public boolean allowEdit(boolean _allow = playgroundCanEdit)
    {
        playgroundCanEdit = _allow;
        return playgroundCanEdit;
    }

    /** With false, nobody can add rows. */
    public boolean allowCreate(boolean _allow = playgroundCanCreate)
    {
        playgroundCanCreate = _allow;
        return playgroundCanCreate;
    }

    /** With false, nobody can delete rows. */
    public boolean allowDelete(boolean _allow = playgroundCanDelete)
    {
        playgroundCanDelete = _allow;
        return playgroundCanDelete;
    }

    // ---- what the form does with the events of the page

    public void playgroundHandle(container _event)
    {
        str what = conPeek(_event, 1);
        switch (what)
        {
            case 'row':
                this.playgroundGo(conPeek(_event, 2));
                break;
            case 'edit':
                this.playgroundEdit(conPeek(_event, 2), conPeek(_event, 3));
                break;
            case 'new':
                if (this.playgroundLeave())
                {
                    this.create();
                }
                break;
            case 'save':
                if (this.playgroundIsChanged())
                {
                    this.write();
                }
                break;
            case 'undo':
                if (playgroundIsNew)
                {
                    this.playgroundDrop();
                }
                else
                {
                    PlaygroundTools::showRecord(playgroundCursor, playgroundBefore);
                }
                break;
            case 'delete':
                this.delete();
                break;
        }
    }

    /** Somebody has typed a value into the current row. */
    void playgroundEdit(int _fieldId, str _text)
    {
        if (!playgroundPosition)
        {
            return;
        }
        anytype before = PlaygroundTools::typeValue(playgroundCursor, _fieldId, _text);
        if (playgroundCursor.validateField(_fieldId))
        {
            playgroundCursor.modifiedField(_fieldId);
        }
        else
        {
            PlaygroundTools::putValue(playgroundCursor, _fieldId, before);
            playgroundForm.playgroundIsRefused = true;
        }
    }

    public int playgroundChanges()
    {
        return playgroundDone;
    }

    boolean playgroundIsChanged()
    {
        return playgroundPosition && PlaygroundTools::differs(playgroundCursor, playgroundBefore);
    }

    /** Saves the row before the form goes somewhere else. A new row that nobody has touched just goes. */
    public boolean playgroundLeave()
    {
        if (this.playgroundIsChanged())
        {
            this.write();
            if (playgroundIsNew || this.playgroundIsChanged())
            {
                playgroundForm.playgroundIsRefused = true;
                return false;
            }
            return true;
        }
        if (playgroundIsNew)
        {
            this.playgroundTakeOut();
        }
        return true;
    }

    void playgroundNeedsSaved(str _method)
    {
        if (playgroundIsNew || this.playgroundIsChanged())
        {
            PlaygroundTools::notYet(strFmt('%1 of a data source while its row has changes that are not saved. Call write first', _method));
        }
    }

    void playgroundGo(int _position)
    {
        int count = playgroundCount;
        int before = playgroundPosition;
        if (_position == playgroundPosition || !this.playgroundLeave())
        {
            return;
        }
        // An empty new row is gone now.
        this.playgroundMove(playgroundCount < count && _position > before ? _position - 1 : _position);
    }

    void playgroundMove(int _position)
    {
        playgroundPosition = _position;
        playgroundIsNew = false;
        if (playgroundPosition)
        {
            PlaygroundTools::showRecord(playgroundCursor, playgroundRows.value(playgroundPosition));
        }
        else
        {
            PlaygroundTools::clearRow(playgroundCursor);
        }
        PlaygroundTools::showRecord(playgroundBefore, playgroundCursor);
        this.active();
    }

    /** The row is as in the table now. */
    void playgroundKeep()
    {
        PlaygroundTools::showRecord(playgroundCursor, playgroundCursor);
        PlaygroundTools::showRecord(playgroundBefore, playgroundCursor);
        playgroundRows.value(playgroundPosition, playgroundCursor);
    }

    void playgroundTakeOut()
    {
        for (int i = playgroundPosition; i < playgroundCount; i++)
        {
            playgroundRows.value(i, playgroundRows.value(i + 1));
        }
        playgroundCount--;
        playgroundIsNew = false;
        playgroundPosition = min(playgroundPosition, playgroundCount);
    }

    void playgroundDrop()
    {
        this.playgroundTakeOut();
        this.playgroundMove(playgroundPosition);
    }

    void playgroundRead()
    {
        playgroundRows = new Array(Types::Record);
        playgroundCount = 0;
        playgroundHasMore = false;
        while (playgroundQueryRun.next())
        {
            if (playgroundCount == PlaygroundTools::mostRows())
            {
                playgroundHasMore = true;
                break;
            }
            playgroundCount++;
            playgroundRows.value(playgroundCount, playgroundQueryRun.getNo(1));
        }
    }
}
`,
};
