// The examples, from easy to hard. A test runs each of them and compares what it says.

import { writeEnumFile } from './engine/enums.ts';
import { writeTableFile } from './engine/tables.ts';
import type { FileKind } from './store/workspace.ts';

export interface ExampleFile {
  name: string;
  /** Without a kind it is a class file. */
  kind?: FileKind;
  text: string;
}

export interface Example {
  title: string;
  /** The first file starts the program. */
  files: ExampleFile[];
}

const code = String.raw;

export const EXAMPLE_LIST: Example[] = [
  {
    title: 'Greeting',
    files: [{
      name: 'Greeting',
      text: code`/// Variables, text and the Infolog.
/// A program starts in the method main of the class.
class Greeting
{
    public static void main(Args _args)
    {
        str name = "Mira";
        int cups = 3;

        info("Good morning!");

        // strFmt puts values into a text: %1 is the first one, %2 the second one.
        info(strFmt("%1 drinks %2 cups of tea.", name, cups));

        // + joins two texts. int2Str turns a number into a text first.
        info(name + " has " + int2Str(cups - 1) + " cups left.");

        warning("The pot is almost empty.");
    }
}
`,
    }],
  },
  {
    title: 'Price calculator',
    files: [{
      name: 'PriceCalculator',
      text: code`/// Whole numbers, decimal numbers and rounding.
class PriceCalculator
{
    public static void main(Args _args)
    {
        // A const never changes.
        const real TaxPercent = 19;

        int  pieces = 7;
        real price  = 12.95;
        real net    = pieces * price;
        real tax    = decRound(net * TaxPercent / 100, 2);

        info(strFmt("Net   %1", net));
        info(strFmt("Tax   %1", tax));
        info(strFmt("Gross %1", net + tax));

        // div divides whole numbers, and mod gives what is left over.
        info(strFmt("%1 pieces fill %2 boxes of 3, and %3 stays over.", pieces, pieces div 3, pieces mod 3));

        // / always gives a decimal number.
        info(strFmt("7 / 2 is %1, but 7 div 2 is %2.", 7 / 2, 7 div 2));
    }
}
`,
    }],
  },
  {
    title: 'Season finder',
    files: [{
      name: 'SeasonFinder',
      text: code`/// Decisions with if and switch, and calculating with dates.
class SeasonFinder
{
    public static void main(Args _args)
    {
        SeasonFinder::describe(1\4\2026);
        SeasonFinder::describe(24\12\2026);

        date start = 1\3\2026;
        date finish = 1\4\2026;

        // Two dates give the number of days between them.
        info(strFmt("March has %1 days.", finish - start));
    }

    private static void describe(date _day)
    {
        str season;

        switch (mthOfYr(_day))
        {
            case 12, 1, 2:
                season = "winter";
                break;
            case 3, 4, 5:
                season = "spring";
                break;
            case 6, 7, 8:
                season = "summer";
                break;
            default:
                season = "autumn";
                break;
        }

        // The first day of the week is Monday, so 6 and 7 are the weekend.
        if (dayOfWk(_day) > 5)
        {
            info(strFmt("A %1 weekend.", season));
        }
        else
        {
            info(strFmt("%1 in %2.", dayName(dayOfWk(_day)), season));
        }
    }
}
`,
    }],
  },
  {
    title: 'Thermometer',
    files: [{
      name: 'Thermometer',
      text: code`/// Arrays and loops. The first element of an array is number 1.
class Thermometer
{
    public static void main(Args _args)
    {
        real celsius[5];
        real total;
        real warmest;
        int  day;

        celsius[1] = 18.5;
        celsius[2] = 21;
        celsius[3] = 24.5;
        celsius[4] = 19;
        celsius[5] = 22;

        for (day = 1; day <= dimOf(celsius); day++)
        {
            total += celsius[day];
            warmest = max(warmest, celsius[day]);

            if (celsius[day] < 20)
            {
                // continue goes on with the next day.
                continue;
            }

            info(strFmt("Day %1 was warm: %2", day, celsius[day]));
        }

        info(strFmt("Average %1, warmest %2", total / dimOf(celsius), warmest));
    }
}
`,
    }],
  },
  {
    title: 'Password check',
    files: [{
      name: 'PasswordCheck',
      text: code`/// Looking into a text, one character after the other.
class PasswordCheck
{
    public static void main(Args _args)
    {
        PasswordCheck::check("tea");
        PasswordCheck::check("teatimeteatime");
        PasswordCheck::check("Tea4two-please");
    }

    private static void check(str _password)
    {
        int position = 1;
        int digits;

        while (position <= strLen(_password))
        {
            // subStr takes a part out of a text: from where, and how many characters.
            if (strFind("0123456789", subStr(_password, position, 1), 1, 10))
            {
                digits++;
            }
            position++;
        }

        if (strLen(_password) < 8)
        {
            warning(strFmt("%1 is too short.", _password));
        }
        else if (digits == 0)
        {
            warning(strFmt("%1 needs a digit.", _password));
        }
        else
        {
            info(strFmt("%1 is fine.", _password));
        }
    }
}
`,
    }],
  },
  {
    title: 'Shopping basket',
    files: [{
      name: 'ShoppingBasket',
      text: code`/// A container holds values of different types in one variable.
class ShoppingBasket
{
    public static void main(Args _args)
    {
        // Each product is a container itself: name, pieces, price.
        container basket = [["Bread", 1, 3.20], ["Apple", 6, 0.45]];
        container product;
        str  name;
        int  pieces;
        real price;
        real total;
        int  i;

        // += adds elements at the end.
        basket += [["Cheese", 2, 4.10]];

        for (i = 1; i <= conLen(basket); i++)
        {
            product = conPeek(basket, i);

            // This line fills three variables at once.
            [name, pieces, price] = product;

            total += pieces * price;
            info(strFmt("%1 x %2", pieces, name));
        }

        info(strFmt("Total %1", total));

        // A changed copy. The basket itself stays as it is.
        container withoutBread = conDel(basket, 1, 1);
        info(strFmt("%1 products, without bread %2", conLen(basket), conLen(withoutBread)));
    }
}
`,
    }],
  },
  {
    title: 'Careful division',
    files: [{
      name: 'CarefulDivision',
      text: code`/// Errors: throw, catch, retry and finally.
class CarefulDivision
{
    public static void main(Args _args)
    {
        int attempts;
        int parts = 0;

        try
        {
            attempts++;
            info(strFmt("Attempt %1", attempts));

            if (parts == 0)
            {
                // error writes the message, and throw ends the try block.
                throw error("Nobody can share a cake among 0 people.");
            }

            info(strFmt("Everybody gets %1 of the cake.", 1 / parts));
        }
        catch (Exception::Error)
        {
            if (attempts < 2)
            {
                parts = 4;

                // retry starts the try block again, and takes back its messages.
                retry;
            }
        }

        try
        {
            info("The kitchen is open.");
        }
        finally
        {
            // This runs in any case, with or without an error.
            info("The kitchen closes.");
        }
    }
}
`,
    }],
  },
  {
    title: 'Ask for input',
    files: [{
      name: 'AskForInput',
      text: code`/// A program can open a small window and wait for an answer.
class AskForInput
{
    public static void main(Args _args)
    {
        Dialog      dialog = new Dialog("Tea order");
        DialogField guestField = dialog.addField(extendedTypeStr(Name), "Name of the guest");
        DialogField cupsField  = dialog.addField(extendedTypeStr(Qty), "Cups");

        cupsField.value(2);

        // run waits until somebody closes the window.
        dialog.run();

        if (!dialog.closedOk())
        {
            info("No order.");
            return;
        }

        str  guest = guestField.value();
        real cups  = cupsField.value();

        if (Box::yesNo(strFmt("Bring %1 cups to %2?", cups, guest), DialogButton::Yes) == DialogButton::Yes)
        {
            info(strFmt("%1 cups are on the way to %2.", cups, guest));
        }
        else
        {
            info("Maybe later.");
        }
    }
}
`,
    }],
  },
  {
    title: 'Shapes',
    files: [
      {
        name: 'ShapesDemo',
        text: code`/// Inheritance: Circle and Rectangle are both a Shape.
class ShapesDemo
{
    public static void main(Args _args)
    {
        List shapes = new List(Types::Class);
        real total;

        shapes.addEnd(new Rectangle(4, 2.5));
        shapes.addEnd(new Circle(1));
        shapes.addEnd(new Rectangle(3, 3));

        ListEnumerator each = shapes.getEnumerator();
        while (each.moveNext())
        {
            // The variable is a Shape, but each object uses its own method area.
            Shape shape = each.current();
            info(shape.describe());
            total += shape.area();
        }

        info(strFmt("Together: %1", total));
    }
}
`,
      },
      {
        name: 'Shape',
        text: code`/// Nobody can make a plain Shape with new, because it is abstract.
abstract class Shape
{
    /// Every class that extends Shape must say how large it is.
    public abstract real area()
    {
    }

    protected str name()
    {
        return "Shape";
    }

    public str describe()
    {
        return strFmt("%1 with an area of %2", this.name(), this.area());
    }
}
`,
      },
      {
        name: 'Circle',
        text: code`class Circle extends Shape
{
    private real radius;

    public void new(real _radius)
    {
        radius = _radius;
    }

    public real area()
    {
        return 3.14159 * radius * radius;
    }

    protected str name()
    {
        return "Circle";
    }
}
`,
      },
      {
        name: 'Rectangle',
        text: code`class Rectangle extends Shape
{
    private real width;
    private real height;

    public void new(real _width, real _height)
    {
        width = _width;
        height = _height;
    }

    public real area()
    {
        return width * height;
    }

    protected str name()
    {
        // super calls the same method of the base class.
        return width == height ? "Square" : "Rectangle, a kind of " + super();
    }
}
`,
      },
    ],
  },
  {
    title: 'Bank account',
    files: [{
      name: 'BankAccount',
      text: code`/// An object that guards its own data. Only its methods can change the balance.
class BankAccount
{
    private str  owner;
    private real balance;

    /// A parm method gives a value, and sets it when it gets one.
    public str parmOwner(str _owner = owner)
    {
        owner = _owner;
        return owner;
    }

    public real balance()
    {
        return balance;
    }

    public void deposit(real _amount)
    {
        if (_amount <= 0)
        {
            throw error("A deposit must be more than 0.");
        }
        balance += _amount;
    }

    public boolean withdraw(real _amount)
    {
        if (_amount > balance)
        {
            // checkFailed writes a warning and gives false.
            return checkFailed(strFmt("%1 has only %2.", owner, balance));
        }
        balance -= _amount;
        return true;
    }

    public static BankAccount construct(str _owner)
    {
        BankAccount account = new BankAccount();
        account.parmOwner(_owner);
        return account;
    }

    public static void main(Args _args)
    {
        BankAccount account = BankAccount::construct("Mira");

        account.deposit(100);
        account.withdraw(30);

        if (!account.withdraw(500))
        {
            info("The second withdrawal was refused.");
        }

        try
        {
            account.deposit(-5);
        }
        catch (Exception::Error)
        {
            info(strFmt("%1 still has %2.", account.parmOwner(), account.balance()));
        }
    }
}
`,
    }],
  },
  {
    title: 'Messengers',
    files: [
      {
        name: 'MessengerDemo',
        text: code`/// An interface says what a class can do, not how. The caller needs to know no more than that.
class MessengerDemo
{
    public static void main(Args _args)
    {
        MessengerDemo::tell(new PostMessenger(), "The tea has arrived.");
        MessengerDemo::tell(new PhoneMessenger(), "The tea has arrived.");
    }

    private static void tell(IMessenger _messenger, str _text)
    {
        info(_messenger.send(_text));

        // is asks for the class of an object, and as uses the object as that class.
        if (_messenger is PhoneMessenger)
        {
            PhoneMessenger phone = _messenger as PhoneMessenger;
            info(strFmt("The call took %1 seconds.", phone.seconds()));
        }
    }
}
`,
      },
      { name: 'IMessenger', text: code`interface IMessenger
{
    str send(str _text)
    {
    }
}
` },
      {
        name: 'PostMessenger',
        text: code`class PostMessenger implements IMessenger
{
    public str send(str _text)
    {
        return "Letter: " + _text;
    }
}
`,
      },
      {
        name: 'PhoneMessenger',
        text: code`class PhoneMessenger implements IMessenger
{
    private int length;

    public str send(str _text)
    {
        length = strLen(_text);
        return "Call: " + strUpr(_text);
    }

    public int seconds()
    {
        return length div 4;
    }
}
`,
      },
    ],
  },
  {
    title: 'Word count',
    files: [{
      name: 'WordCount',
      text: code`/// Map, Set and List: three ways to keep many values.
class WordCount
{
    public static void main(Args _args)
    {
        str  text = "the cat sees the dog and the dog sees the bird";
        Map  counts = new Map(Types::String, Types::Integer);
        Set  once = new Set(Types::String);
        List words = new List(Types::String);
        str  word;
        int  times;
        int  i;

        // str2Con cuts a text into a container with its parts.
        container parts = str2Con(text, " ");
        for (i = 1; i <= conLen(parts); i++)
        {
            words.addEnd(conPeek(parts, i));
        }

        ListEnumerator eachWord = words.getEnumerator();
        while (eachWord.moveNext())
        {
            word = eachWord.current();
            times = 0;
            if (counts.exists(word))
            {
                times = counts.lookup(word);
            }
            counts.insert(word, times + 1);
        }

        // A map keeps its keys in order.
        MapEnumerator each = counts.getEnumerator();
        while (each.moveNext())
        {
            if (each.currentValue() == 1)
            {
                once.add(each.currentKey());
            }
            else
            {
                info(strFmt("%1: %2", each.currentKey(), each.currentValue()));
            }
        }

        info(strFmt("%1 words appear only once.", once.elements()));
        info(strFmt("Is bird one of them? %1", once.in("bird")));
    }
}
`,
    }],
  },
  {
    title: 'Order events',
    files: [
      {
        name: 'OrderEventsDemo',
        text: code`/// Delegates: a class announces that something happened, and others listen.
class OrderEventsDemo
{
    private int packed;

    public static void main(Args _args)
    {
        TeaOrder order = new TeaOrder();
        OrderEventsDemo warehouse = new OrderEventsDemo();

        // += adds a listener. A static method needs ::, a method of an object needs its variable.
        order.placed += eventhandler(OrderEventsDemo::writeLetter);
        order.placed += eventhandler(warehouse.pack);
        order.place("green tea", 2);

        // -= takes it away again.
        order.placed -= eventhandler(OrderEventsDemo::writeLetter);
        order.place("black tea", 5);

        info(strFmt("Packed: %1", warehouse.packedPieces()));
    }

    public static void writeLetter(str _product, int _pieces)
    {
        info(strFmt("Dear guest, %1 x %2 is on its way.", _pieces, _product));
    }

    public void pack(str _product, int _pieces)
    {
        packed += _pieces;
    }

    public int packedPieces()
    {
        return packed;
    }
}
`,
      },
      {
        name: 'TeaOrder',
        text: code`class TeaOrder
{
    /// A delegate has parameters, but no code of its own.
    delegate void placed(str _product, int _pieces)
    {
    }

    public void place(str _product, int _pieces)
    {
        info(strFmt("Order: %1", _product));
        this.placed(_product, _pieces);
    }
}
`,
      },
    ],
  },
  {
    title: 'Shipping price',
    files: [
      {
        name: 'ShippingPriceDemo',
        text: code`/// Chain of Command: change what a class does without touching its code.
/// This is how you extend the standard application in F&O.
class ShippingPriceDemo
{
    public static void main(Args _args)
    {
        ShippingPrice price = new ShippingPrice();

        info(strFmt("2 kg: %1", price.calculate(2)));
        info(strFmt("40 kg: %1", price.calculate(40)));

        // An extension can add new methods too.
        info(price.explain());
    }
}
`,
      },
      {
        name: 'ShippingPrice',
        text: code`/// The standard code. Imagine that you cannot change it.
class ShippingPrice
{
    public real calculate(real _weight)
    {
        return 4 + _weight * 0.5;
    }
}
`,
      },
      {
        name: 'ShippingPrice_Extension',
        text: code`[ExtensionOf(classStr(ShippingPrice))]
final class ShippingPrice_Extension
{
    public real calculate(real _weight)
    {
        // next calls the standard code. It must always run.
        real standard = next calculate(_weight);

        // Heavy parcels cost 10 more.
        return _weight > 30 ? standard + 10 : standard;
    }

    public str explain()
    {
        return strFmt("An empty parcel costs %1.", this.calculate(0));
    }
}
`,
      },
    ],
  },
  {
    title: 'Customer list',
    files: [{
      name: 'CustomerList',
      text: code`/// Reading tables with select. The rows are in the panel Data below.
class CustomerList
{
    public static void main(Args _args)
    {
        CustTable custTable;
        int       count;

        // while select reads one record after the other.
        while select custTable
            order by custTable.CreditMax desc
            where custTable.CreditMax >= 5000
               && custTable.Blocked == CustVendorBlocked::No
        {
            count++;
            info(strFmt("%1 %2: %3", custTable.AccountNum, custTable.name(), custTable.CreditMax));
        }
        info(strFmt("%1 customers", count));

        // firstonly stops at the first record.
        select firstonly custTable
            where custTable.CustGroup == '30';
        info(strFmt("First online customer: %1", custTable.name()));

        // A record that was not found is empty, and an empty record is false.
        custTable = CustTable::find('C9999');
        if (!custTable)
        {
            info("There is no customer C9999.");
        }

        // Aggregates put their result into the field.
        select count(RecId) from custTable;
        info(strFmt("All customers: %1", custTable.RecId));
    }
}
`,
    }],
  },
  {
    title: 'Order totals',
    files: [{
      name: 'OrderTotals',
      text: code`/// Joins and groups.
class OrderTotals
{
    public static void main(Args _args)
    {
        CustTable  custTable;
        SalesTable salesTable;
        SalesLine  salesLine;

        info("Open orders");
        while select SalesId, CustAccount from salesTable
            group by salesTable.SalesId, salesTable.CustAccount
            where salesTable.SalesStatus == SalesStatus::Backorder
            join sum(LineAmount) from salesLine
                where salesLine.SalesId == salesTable.SalesId
        {
            info(strFmt("%1 for %2: %3", salesTable.SalesId, salesTable.CustAccount, salesLine.LineAmount));
        }

        // exists join only asks whether there is a match.
        info("Customers with a canceled order");
        while select AccountNum from custTable
            exists join salesTable
                where salesTable.CustAccount == custTable.AccountNum
                   && salesTable.SalesStatus == SalesStatus::Canceled
        {
            info(custTable.AccountNum);
        }

        info("Large customers without an order");
        while select custTable
            where custTable.CustGroup == '20'
            notexists join salesTable
                where salesTable.CustAccount == custTable.AccountNum
        {
            info(custTable.AccountNum);
        }
    }
}
`,
    }],
  },
  {
    title: 'Library loans',
    files: [
      {
        name: 'LibraryDemo',
        text: code`/// A table of your own, with methods and an enum. Look at LibraryBook and BookState too.
class LibraryDemo
{
    public static void main(Args _args)
    {
        LibraryBook book;

        // Every change of a row happens between ttsbegin and ttscommit.
        ttsbegin;
        LibraryBook::add('B1', "Tea around the world");
        LibraryBook::add('B2', "A garden in winter");
        LibraryBook::add('B3', "Birds of the north");
        ttscommit;

        LibraryBook::find('B2').lend("Mira");
        LibraryBook::find('B2').lend("Jon");

        while select book
        {
            info(strFmt("%1 %2: %3 %4", book.BookId, book.Title, book.State, book.Reader));
        }

        // Clean up, so that the example can run again.
        ttsbegin;
        delete_from book;
        ttscommit;
    }
}
`,
      },
      {
        name: 'LibraryBook',
        kind: 'table',
        text: writeTableFile(code`public class LibraryBook extends common
{
    public static LibraryBook find(str _bookId, boolean _forUpdate = false)
    {
        LibraryBook book;

        book.selectForUpdate(_forUpdate);
        select firstonly book
            where book.BookId == _bookId;
        return book;
    }

    public static void add(str _bookId, str _title)
    {
        LibraryBook book;

        book.BookId = _bookId;
        book.Title = _title;

        // validateWrite looks whether all mandatory fields have a value.
        if (book.validateWrite())
        {
            book.insert();
        }
    }

    public void lend(str _reader)
    {
        LibraryBook book;

        if (this.State == BookState::Lent)
        {
            warning(strFmt("%1 has this book already.", this.Reader));
            return;
        }

        ttsbegin;
        // Only a record that was read for update can be changed.
        book = LibraryBook::find(this.BookId, true);
        book.State = BookState::Lent;
        book.Reader = _reader;
        book.update();
        ttscommit;
    }
}
`, {
          label: 'Books of the library', type: 'Regular', company: true, created: false, modified: false,
          fields: [
            { name: 'BookId', type: 'str 10', label: 'Book', mandatory: true },
            { name: 'Title', type: 'str 60', label: 'Title', mandatory: true },
            { name: 'State', type: 'BookState', label: 'State', mandatory: false },
            { name: 'Reader', type: 'Name', label: 'Reader', mandatory: false },
          ],
          indexes: [{ name: 'BookIdx', fields: ['BookId'], unique: true }],
        }),
      },
      {
        name: 'BookState',
        kind: 'enum',
        text: writeEnumFile({ extensible: false, elements: [{ name: 'OnShelf', label: 'On the shelf', value: 0 }, { name: 'Lent', label: 'Lent to', value: 1 }] }),
      },
    ],
  },
  {
    title: 'Customer search',
    files: [{
      name: 'CustomerSearch',
      text: code`/// Query: a search that the program puts together while it runs.
class CustomerSearch
{
    public static void main(Args _args)
    {
        CustomerSearch::search('10', '');
        CustomerSearch::search('', '1000..6000');
    }

    private static void search(str _group, str _credit)
    {
        Query                query = new Query();
        QueryBuildDataSource customers = query.addDataSource(tableNum(CustTable));

        // Each filled value becomes a condition.
        if (_group)
        {
            customers.addRange(fieldNum(CustTable, CustGroup)).value(queryValue(_group));
        }
        if (_credit)
        {
            // a..b means from a to b.
            customers.addRange(fieldNum(CustTable, CreditMax)).value(_credit);
        }
        customers.addSortField(fieldNum(CustTable, AccountNum), SortOrder::Descending);

        info(strFmt("Group '%1', credit '%2'", _group, _credit));

        QueryRun queryRun = new QueryRun(query);
        while (queryRun.next())
        {
            CustTable custTable = queryRun.get(tableNum(CustTable));
            info(strFmt("%1 %2", custTable.AccountNum, custTable.name()));
        }
    }
}
`,
    }],
  },
  {
    title: 'All or nothing',
    files: [{
      name: 'AllOrNothing',
      text: code`/// Transactions: either every change stays, or none.
class AllOrNothing
{
    public static void main(Args _args)
    {
        AllOrNothing::countGroups("At the start");

        // ttsabort takes everything back since ttsbegin.
        ttsbegin;
        AllOrNothing::addGroup('X1', "First");
        AllOrNothing::countGroups("Inside");
        ttsabort;
        AllOrNothing::countGroups("After ttsabort");

        // An exception does the same.
        try
        {
            ttsbegin;
            AllOrNothing::addGroup('X2', "Second");
            throw error("Something went wrong.");
        }
        catch (Exception::Error)
        {
            AllOrNothing::countGroups("After the error");
        }

        // The index of CustGroup is unique, so there cannot be a second group 10.
        try
        {
            ttsbegin;
            AllOrNothing::addGroup('10', "Shops again");
            ttscommit;
        }
        catch (Exception::DuplicateKeyException)
        {
            info("Group 10 exists already.");
        }

        // One statement can change many rows.
        CustTable custTable;
        ttsbegin;
        update_recordset custTable
            setting CreditMax = custTable.CreditMax * 2
            where custTable.CustGroup == '30';
        info(strFmt("Changed customers: %1", custTable.RowCount()));
        ttsabort;
    }

    private static void addGroup(CustGroupId _id, str _name)
    {
        CustGroup custGroup;

        custGroup.CustGroup = _id;
        custGroup.Name = _name;
        custGroup.insert();
    }

    private static void countGroups(str _when)
    {
        CustGroup custGroup;

        select count(RecId) from custGroup;
        info(strFmt("%1: %2 groups", _when, custGroup.RecId));
    }
}
`,
    }],
  },
  {
    title: 'Unit tests',
    files: [
      {
        name: 'TeaPriceTest',
        text: code`/// Run this class: every method whose name starts with test is a test of its own.
class TeaPriceTest extends SysTestCase
{
    private TeaPrice price;

    /// Runs before each test.
    public void setUp()
    {
        super();
        price = new TeaPrice();
    }

    public void testOneCup()
    {
        this.assertEquals(2.5, price.total(1), "One cup has no discount.");
    }

    public void testTenCupsAreCheaper()
    {
        this.assertEquals(22.5, price.total(10));
        this.assertTrue(price.total(10) < 10 * price.total(1));
    }

    public void testZeroCupsAreRefused()
    {
        boolean refused;

        try
        {
            price.total(0);
        }
        catch (Exception::Error)
        {
            refused = true;
        }

        this.assertTrue(refused, "Zero cups must be refused.");
    }
}
`,
      },
      {
        name: 'TeaPrice',
        text: code`/// The class that the tests look at.
class TeaPrice
{
    public real total(int _cups)
    {
        if (_cups <= 0)
        {
            throw error("Order at least one cup.");
        }

        real price = _cups * 2.5;

        // From 10 cups on, everything is 10 percent cheaper.
        return _cups >= 10 ? price * 0.9 : price;
    }
}
`,
      },
    ],
  },
];
