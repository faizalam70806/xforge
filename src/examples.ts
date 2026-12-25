// The examples, from easy to hard. A test runs each of them and compares what it says.

import { writeEnumFile } from './engine/enums.ts';
import { writeFormFile } from './engine/forms.ts';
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
  {
    title: 'Read rows with SQL',
    files: [{
      name: 'ReadRows',
      kind: 'sql',
      text: code`-- T-SQL works on the same rows as your X++ programs. Press Run: each SELECT shows its result below.

SELECT AccountNum, CustGroup, CreditMax
FROM CustTable
ORDER BY AccountNum;

-- WHERE keeps the rows that match. AS gives a column another name.
SELECT TOP (3) ItemId, SalesPrice AS Price
FROM SalesLine
WHERE SalesPrice > 10
ORDER BY SalesPrice DESC, ItemId;

-- A calculation, and a choice between two texts.
SELECT AccountNum,
       CreditMax / 12 AS PerMonth,
       CASE WHEN CreditMax >= 5000 THEN 'high' ELSE 'normal' END AS Credit
FROM CustTable
WHERE CustGroup = '10';
`,
    }],
  },
  {
    title: 'Join and group with SQL',
    files: [{
      name: 'JoinAndGroup',
      kind: 'sql',
      text: code`-- What did each customer order? A join puts the rows of two tables side by side.
SELECT s.CustAccount,
       COUNT(DISTINCT s.SalesId) AS Orders,
       SUM(l.LineAmount)         AS Amount
FROM SalesTable AS s
JOIN SalesLine AS l ON l.SalesId = s.SalesId AND l.DataAreaId = s.DataAreaId
GROUP BY s.CustAccount
HAVING SUM(l.LineAmount) > 0
ORDER BY Amount DESC;

-- LEFT JOIN also keeps customers without an order. Their columns are NULL then.
SELECT c.AccountNum, s.SalesId
FROM CustTable AS c
LEFT JOIN SalesTable AS s ON s.CustAccount = c.AccountNum AND s.DataAreaId = c.DataAreaId
WHERE s.SalesId IS NULL
ORDER BY c.AccountNum;

-- A window function numbers the rows inside of each group.
WITH Ranked AS
(
    SELECT CustGroup, AccountNum, CreditMax,
           ROW_NUMBER() OVER (PARTITION BY CustGroup ORDER BY CreditMax DESC, AccountNum) AS Place
    FROM CustTable
)
SELECT CustGroup, AccountNum, CreditMax
FROM Ranked
WHERE Place = 1
ORDER BY CustGroup;
`,
    }],
  },
  {
    title: 'Tables and procedures with SQL',
    files: [{
      name: 'OwnTables',
      kind: 'sql',
      text: code`-- A script can make its own tables. They stay, so this one first cleans up after its last run.
DROP TABLE IF EXISTS Loan;
DROP TABLE IF EXISTS Book;

CREATE TABLE Book
(
    BookId int IDENTITY(1, 1) PRIMARY KEY,
    Title  nvarchar(60) NOT NULL,
    Copies int NOT NULL CHECK (Copies >= 0)
);
CREATE TABLE Loan
(
    BookId   int NOT NULL REFERENCES Book (BookId),
    Reader   nvarchar(30) NOT NULL,
    LoanDate date NOT NULL
);

INSERT INTO Book (Title, Copies) VALUES (N'Learning to cook', 1), (N'Trees of Europe', 2);
GO

-- A procedure lends a book: both changes happen, or none of them.
CREATE OR ALTER PROCEDURE LendBook @BookId int, @Reader nvarchar(30)
AS
BEGIN
    SET NOCOUNT ON;
    BEGIN TRY
        BEGIN TRANSACTION;
        INSERT INTO Loan (BookId, Reader, LoanDate) VALUES (@BookId, @Reader, '2026-01-15');
        UPDATE Book SET Copies = Copies - 1 WHERE BookId = @BookId;
        COMMIT;
        PRINT CONCAT(@Reader, ' takes book ', @BookId);
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        PRINT CONCAT(@Reader, ' has to wait');
    END CATCH
END;
GO

EXEC LendBook @BookId = 1, @Reader = N'Mira';
EXEC LendBook @BookId = 1, @Reader = N'Jon';

SELECT b.Title, b.Copies, COUNT(l.Reader) AS Lent
FROM Book AS b
LEFT JOIN Loan AS l ON l.BookId = b.BookId
GROUP BY b.Title, b.Copies
ORDER BY b.Title;
`,
    }],
  },
  {
    title: 'SQL from X++',
    files: [{
      name: 'SqlFromXpp',
      text: code`/// A program can send SQL itself. In everyday code, select is the better choice: the compiler checks it.
class SqlFromXpp
{
    public static void main(Args _args)
    {
        Connection connection = new Connection();
        Statement statement = connection.createStatement();

        // A value never belongs into the text of the SQL. It travels in a map, and cannot change the statement.
        // select looks only at the rows of your company. SQL sees all of them, so it has to ask for DataAreaId.
        Map parameters = SqlParams::create();
        parameters.add('Group', '10');
        parameters.add('Company', curExt());

        ResultSet result = statement.executeQueryWithParameters(
            @"SELECT AccountNum, CreditMax
              FROM CustTable
              WHERE CustGroup = @Group AND DataAreaId = @Company
              ORDER BY AccountNum", parameters);

        while (result.next())
        {
            info(strFmt("%1 may owe %2", result.getString(1), result.getReal(2)));
        }

        // SQL takes part in the transaction of the program. ttsabort takes the change back.
        ttsbegin;
        int changed = statement.executeUpdateWithParameters(
            "UPDATE CustTable SET CreditMax = 0 WHERE CustGroup = @Group AND DataAreaId = @Company", parameters);
        info(strFmt("%1 rows changed", changed));
        ttsabort;

        CustTable custTable;
        select sum(CreditMax) from custTable
            where custTable.CustGroup == '10';
        info(strFmt("The limits are still there: %1 in total", custTable.CreditMax));

        statement.close();
    }
}
`,
    }],
  },
  {
    title: 'Receipt with .NET',
    files: [{
      name: 'ReceiptPrinter',
      text: code`// .NET is a large library that X++ can use as well. The names of its types start with System.

using System.Text;
using System.Text.RegularExpressions;

class ReceiptPrinter
{
    /// Builds a receipt out of lines such as "3 x Notebook a 2.50".
    public static str print(container _lines)
    {
        StringBuilder receipt = new StringBuilder();
        Regex pattern = new Regex(@"^(\d+) x (.+) a (\d+\.\d\d)$");
        real total;

        for (int i = 1; i <= conLen(_lines); i++)
        {
            str line = conPeek(_lines, i);
            Match match = pattern.Match(line);

            if (!match.Success)
            {
                warning(strFmt("This is not a line of a receipt: %1", line));
                continue;
            }

            // Position 0 is the whole match, then come the parts in ( ).
            GroupCollection parts = match.Groups;
            int number = str2Int(parts.get_Item(1).Value);
            str name = parts.get_Item(2).Value;
            real price = str2Num(parts.get_Item(3).Value);

            total += number * price;
            receipt.AppendLine(System.String::Format("{0,3} {1,-12}{2,8:0.00}", number, name, number * price));
        }

        receipt.Append(System.String::Format("    {0,-12}{1,8:0.00}", "Total", total));
        return receipt.ToString();
    }

    public static void main(Args _args)
    {
        info(ReceiptPrinter::print(["3 x Notebook a 2.50", "12 x Pencil a 0.80", "one eraser", "1 x Backpack a 39.90"]));
    }
}
`,
    }],
  },
  {
    title: 'Deadlines with .NET',
    files: [{
      name: 'DeadlineReport',
      text: code`// Lists, dates and exceptions of .NET. A type with < > always needs its full name.

class DeadlineReport
{
    public static void main(Args _args)
    {
        System.Collections.Generic.List<str> answers = new System.Collections.Generic.List<str>();
        answers.Add("2026-03-31");
        answers.Add("2026-12-24");
        answers.Add("next week");
        answers.Add("2028-02-29");

        System.DateTime start = new System.DateTime(2026, 3, 1);

        // Positions start at 0 in .NET, and at 1 in a container of X++.
        for (int i = 0; i < answers.Count; i++)
        {
            str text = answers.get_Item(i);

            try
            {
                System.DateTime day = System.DateTime::ParseExact(text, "yyyy-MM-dd", null);
                System.TimeSpan left = day.Subtract(start);
                info(strFmt("%1 is a %2, %3 days after the start.", day.ToString("d MMMM yyyy"), day.DayOfWeek.ToString(), left.Days));
            }
            catch (Exception::CLRError)
            {
                // The error of .NET lies inside of the one that X++ gets.
                System.Exception problem = CLRInterop::getLastException();
                warning(strFmt("%1: %2", text, problem.GetBaseException().Message));
            }
        }

        DeadlineReport::readSteps("Plan\nBuild\nTest");
    }

    /// using closes the reader at the end of the block, even after an error.
    private static void readSteps(str _text)
    {
        using (System.IO.StringReader reader = new System.IO.StringReader(_text))
        {
            str line = reader.ReadLine();

            while (line)
            {
                info(strFmt("Step: %1", line));
                line = reader.ReadLine();
            }
        }
    }
}
`,
    }],
  },
  {
    title: 'Texts in a label file',
    files: [
      {
        name: 'ParcelDesk',
        text: code`// The texts for people are in the label file Parcel, not in the code. So they can change,
// or get a second language, without a change in a class.

class ParcelDesk
{
    public static void main(Args _args)
    {
        // The names of the enum values are labels as well.
        for (int step = 0; step < enumCnt(ParcelState); step++)
        {
            ParcelState state = step;
            info(strFmt("@Parcel:Status", 1042, state));
        }

        // A label needs the whole text for itself. This one is an ordinary text.
        info("Look up @Parcel:Status");

        // literalStr gives the id, not the text.
        info(literalStr("@Parcel:Status"));

        // An id that the file does not have stays as it is. That shows what is missing.
        warning("@Parcel:Lost");
    }
}
`,
      },
      {
        name: 'Parcel',
        kind: 'label',
        text: `Delivered=at your door
OnTheWay=on the way
Packed=ready to go
Status=Parcel %1 is %2.
 ;%1 is the number of the parcel, %2 where it is
`,
      },
      {
        name: 'ParcelState',
        kind: 'enum',
        text: writeEnumFile({
          extensible: false,
          elements: [
            { name: 'Packed', label: '@Parcel:Packed', value: 0 },
            { name: 'OnTheWay', label: '@Parcel:OnTheWay', value: 1 },
            { name: 'Delivered', label: '@Parcel:Delivered', value: 2 },
          ],
        }),
      },
    ],
  },
  {
    title: 'Price list from a file',
    files: [
      {
        name: 'PriceImport',
        text: code`// Reads a text file of the project and writes another one.
// A program finds the files by their names. In F&O, a file has a full path or comes from an upload.

class PriceImport
{
    public static void main(Args _args)
    {
        TextIo prices = new TextIo("prices.csv", "r");

        if (!prices)
        {
            throw error("There is no file prices.csv in this project.");
        }

        // The sign between two fields of a line.
        prices.inFieldDelimiter(";");

        TextIo report = new TextIo("price-report.txt", "w");
        real total;
        int lines;

        // Each line comes as a container. At the end of the file, the container is empty.
        container line = prices.read();

        while (line)
        {
            str name = conPeek(line, 1);
            real price = str2Num(conPeek(line, 2));

            if (price <= 0)
            {
                warning(strFmt("%1 has no price.", name));
            }
            else
            {
                total += price;
                lines++;
                report.write(strFmt("%1 costs %2", name, num2Str(price, 0, 2, 1, 0)));
            }

            line = prices.read();
        }

        report.write(strFmt("%1 articles, %2 together", lines, num2Str(total, 0, 2, 1, 0)));

        // Only now the file is complete, and somebody else can read it.
        report.finalize();
        prices.finalize();

        info(System.IO.File::ReadAllText("price-report.txt"));
    }
}
`,
      },
      { name: 'prices.csv', kind: 'text', text: 'Notebook;2.50\nPencil;0.80\nEraser;\nBackpack;39.90\n' },
    ],
  },
  {
    title: 'Tables that extend a table',
    files: [
      {
        name: 'FleetReport',
        text: code`// A van and a bike are both vehicles. FleetVan and FleetBike extend the table FleetVehicle,
// so they have its fields and methods. A select from FleetVehicle finds all of them.

class FleetReport
{
    public static void main(Args _args)
    {
        FleetVehicle vehicle;
        FleetVan van;
        FleetBike bike;

        ttsbegin;
        van.PlateId = "VAN 12";
        van.DailyPrice = 80;
        van.LoadKg = 900;
        van.insert();

        bike.PlateId = "BIKE 7";
        bike.DailyPrice = 15;
        bike.HasBasket = NoYes::Yes;
        bike.insert();
        ttscommit;

        while select vehicle
            order by DailyPrice
        {
            // The method of the van or of the bike runs, not always the one of the vehicle.
            info(strFmt("%1: %2", vehicle.PlateId, vehicle.describe()));

            // The fields of a van need a variable of the table FleetVan.
            if (vehicle is FleetVan)
            {
                FleetVan found = vehicle as FleetVan;
                info(strFmt("It carries %1 boxes.", found.LoadKg div 30));
            }
        }

        select count(RecId) from vehicle;
        info(strFmt("%1 vehicles", vehicle.RecId));

        // This deletes the vans and bikes too.
        ttsbegin;
        delete_from vehicle;
        ttscommit;
    }
}
`,
      },
      {
        name: 'FleetVehicle',
        kind: 'table',
        text: writeTableFile(code`public class FleetVehicle extends common
{
    public str describe()
    {
        return strFmt("%1 per day", num2Str(this.DailyPrice, 0, 2, 1, 0));
    }
}
`, {
          label: 'Vehicles', type: 'Regular', company: true, created: false, modified: false, abstract: true,
          fields: [
            { name: 'InstanceRelationType', type: 'int64', label: 'Kind of vehicle', mandatory: false },
            { name: 'PlateId', type: 'str 10', label: 'Plate', mandatory: true },
            { name: 'DailyPrice', type: 'real', label: 'Price per day', mandatory: false },
          ],
          indexes: [{ name: 'PlateIdx', fields: ['PlateId'], unique: true }],
        }),
      },
      {
        name: 'FleetVan',
        kind: 'table',
        text: writeTableFile(code`public class FleetVan extends FleetVehicle
{
    public str describe()
    {
        return strFmt("%1, up to %2 kg", super(), this.LoadKg);
    }
}
`, {
          label: 'Vans', type: 'Regular', company: true, created: false, modified: false, extends: 'FleetVehicle',
          fields: [{ name: 'LoadKg', type: 'int', label: 'Load in kg', mandatory: false }], indexes: [],
        }),
      },
      {
        name: 'FleetBike',
        kind: 'table',
        text: writeTableFile(code`public class FleetBike extends FleetVehicle
{
    public str describe()
    {
        return super() + (this.HasBasket ? ", with a basket" : "");
    }
}
`, {
          label: 'Bikes', type: 'Regular', company: true, created: false, modified: false, extends: 'FleetVehicle',
          fields: [{ name: 'HasBasket', type: 'NoYes', label: 'Has a basket', mandatory: false }], indexes: [],
        }),
      },
    ],
  },
  {
    title: 'A view with totals',
    files: [
      {
        name: 'BestCustomers',
        text: code`// CustOrderTotals is a view. It has no rows of its own: each time you read it,
// it joins the customers, orders and lines, and adds up the amounts of each customer.

class BestCustomers
{
    public static void main(Args _args)
    {
        CustOrderTotals totals;

        // In a select, a view looks like any other table.
        while select totals
            order by Amount desc
            where totals.Amount > 1000
        {
            info(strFmt("%1 %2: %3 in %4 lines", totals.AccountNum, totals.CustomerName, totals.Amount, totals.Lines));
        }

        // A new line changes the totals at once.
        select firstonly totals
            order by Amount desc;
        str best = totals.AccountNum;
        real before = totals.Amount;

        SalesTable salesTable;
        select firstonly salesTable
            where salesTable.CustAccount == best;

        ttsbegin;
        SalesLine line;
        line.SalesId = salesTable.SalesId;
        line.LineAmount = 50;
        line.insert();

        select firstonly totals
            where totals.AccountNum == best;
        info(strFmt("%1 more for %2", totals.Amount - before, best));

        // This was only a try.
        ttsabort;
    }
}
`,
      },
      {
        name: 'CustOrderTotals',
        kind: 'table',
        text: writeTableFile(code`public class CustOrderTotals extends common
{
}
`, {
          label: 'Order totals of customers', type: 'Regular', company: true, created: false, modified: false, indexes: [],
          fields: [
            { name: 'AccountNum', type: '', label: '', mandatory: false, from: 'CustTable.AccountNum' },
            { name: 'CustomerName', type: '', label: 'Customer', mandatory: false, from: 'DirPartyTable.Name' },
            { name: 'Amount', type: '', label: 'All orders', mandatory: false, from: 'SalesLine.LineAmount', total: 'Sum' },
            { name: 'Lines', type: '', label: 'Lines', mandatory: false, from: 'SalesLine.RecId', total: 'Count' },
          ],
          view: {
            sources: [
              { table: 'CustTable', name: '', on: '' },
              { table: 'DirPartyTable', name: '', on: 'DirPartyTable.RecId == CustTable.Party' },
              { table: 'SalesTable', name: '', on: 'SalesTable.CustAccount == CustTable.AccountNum' },
              { table: 'SalesLine', name: '', on: 'SalesLine.SalesId == SalesTable.SalesId' },
            ],
            ranges: [],
          },
        }),
      },
    ],
  },
  {
    title: 'Prices with validity periods',
    files: [
      {
        name: 'TicketPrices',
        text: code`// A price counts only for a time. TicketPrice is a table with validity periods: each row is valid
// from its ValidFrom to its ValidTo, and the periods of the same ticket never overlap.

class TicketPrices
{
    public static void main(Args _args)
    {
        TicketPrice price;

        ttsbegin;
        price.TicketId = "DAY";
        price.Price = 4;
        price.ValidFrom = today() - 100;
        price.ValidTo = maxDate();
        price.insert();
        ttscommit;

        // The price changes today. This closes the row of the old price and adds one for the new price.
        ttsbegin;
        price.validTimeStateUpdateMode(ValidTimeStateUpdate::CreateNewTimePeriod);
        select forupdate price
            where price.TicketId == "DAY";
        price.Price = 4.5;
        price.update();
        ttscommit;

        // Without validTimeState, a select finds only what is valid today.
        select price
            where price.TicketId == "DAY";
        info(strFmt("Today: %1", price.Price));

        select validTimeState(today() - 7) price
            where price.TicketId == "DAY";
        info(strFmt("A week ago: %1", price.Price));

        // With two dates, it finds everything that is valid at some time between them.
        while select validTimeState(today() - 365, maxDate()) price
            order by ValidFrom
        {
            if (price.ValidTo == maxDate())
            {
                info(strFmt("%1 without an end", price.Price));
            }
            else
            {
                info(strFmt("%1 for %2 days", price.Price, price.ValidTo - price.ValidFrom + 1));
            }
        }

        // delete_from works with all rows, also with those that are not valid any more.
        ttsbegin;
        delete_from price;
        ttscommit;
    }
}
`,
      },
      {
        name: 'TicketPrice',
        kind: 'table',
        text: writeTableFile(code`public class TicketPrice extends common
{
}
`, {
          label: 'Ticket prices', type: 'Regular', company: true, created: false, modified: false, periods: { type: 'Date', index: 'TicketIdx', gaps: true },
          fields: [
            { name: 'TicketId', type: 'str 10', label: 'Ticket', mandatory: true },
            { name: 'Price', type: 'real', label: '', mandatory: false },
            { name: 'ValidFrom', type: 'date', label: 'Valid from', mandatory: true },
            { name: 'ValidTo', type: 'date', label: 'Valid to', mandatory: true },
          ],
          indexes: [{ name: 'TicketIdx', fields: ['TicketId', 'ValidFrom', 'ValidTo'], unique: true }],
        }),
      },
    ],
  },
  {
    title: 'A form with a grid and buttons',
    files: [
      {
        name: 'LendingDesk',
        kind: 'form',
        text: writeFormFile(code`/// A form for the books that somebody lends. Press Run to open it.
/// The design has the title, the fields and the buttons. The methods here say what they do.
[Form]
public class LendingDesk extends FormRun
{
    public void init()
    {
        LentBook book;

        select firstonly book;
        if (!book)
        {
            ttsbegin;
            this.add("B1", "The clock in the wall");
            this.add("B2", "Bread for beginners");
            this.add("B3", "Ninety rivers");
            ttscommit;
        }
        super();
    }

    private void add(str _id, str _title)
    {
        LentBook book;

        book.BookId = _id;
        book.Title = _title;
        book.insert();
    }

    public void showButtons()
    {
        LendButton.enabled(LentBook.Borrower == "");
        ReturnButton.enabled(LentBook.Borrower != "");
    }

    [DataSource]
    class LentBook
    {
        /// Runs each time when another row becomes the current one.
        public int active()
        {
            int ret = super();

            element.showButtons();
            return ret;
        }
    }

    [Control("Button")]
    class LendButton
    {
        public void clicked()
        {
            Dialog dialog = new Dialog(LentBook.Title);
            DialogField name = dialog.addField(extendedTypeStr(Name), "Who takes it?");

            super();
            dialog.run();
            if (dialog.closedOk() && name.value())
            {
                LentBook.Borrower = name.value();
                LentBook.DueBack = today() + 14;
                LentBook_ds.write();
                element.showButtons();
                info(strFmt("%1 has %2 for two weeks.", LentBook.Borrower, LentBook.BookId));
            }
        }
    }

    [Control("Button")]
    class ReturnButton
    {
        public void clicked()
        {
            super();
            info(strFmt("%1 brings back %2.", LentBook.Borrower, LentBook.BookId));
            LentBook.Borrower = "";
            LentBook.DueBack = dateNull();
            LentBook_ds.write();
            element.showButtons();
        }
    }
}
`, {
          caption: 'Lending desk', table: 'LentBook', edit: true, create: true, delete: true,
          fields: [{ name: 'BookId', label: '', edit: false }, { name: 'Title', label: '', edit: true }, { name: 'Borrower', label: '', edit: false }, { name: 'DueBack', label: '', edit: false }],
          buttons: [{ name: 'LendButton', text: 'Lend' }, { name: 'ReturnButton', text: 'Take back' }],
        }),
      },
      {
        name: 'LentBook',
        kind: 'table',
        text: writeTableFile(code`public class LentBook extends common
{
    /// The form calls this before it saves a row.
    public boolean validateWrite()
    {
        boolean ret = super();

        if (strLen(this.Title) < 3)
        {
            ret = checkFailed("The title needs at least three letters.");
        }
        return ret;
    }
}
`, {
          label: 'Books', type: 'Regular', company: true, created: false, modified: false,
          fields: [
            { name: 'BookId', type: 'str 10', label: 'Number', mandatory: true },
            { name: 'Title', type: 'str 60', label: '', mandatory: true },
            { name: 'Borrower', type: 'str 60', label: 'Lent to', mandatory: false },
            { name: 'DueBack', type: 'date', label: 'Due back', mandatory: false },
          ],
          indexes: [{ name: 'BookIdx', fields: ['BookId'], unique: true }],
        }),
      },
    ],
  },
];
